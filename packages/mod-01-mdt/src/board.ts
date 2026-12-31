/**
 * MDT board (MDT-FR-03). The rule recommends a track. A registered clinician decides: agrees in one step,
 * or chooses another track and says why. Assessments, recommendations and decisions are only ever added.
 */
import { randomUUID } from "node:crypto";
import type { EhrAdapter } from "@vtx/contracts";
import { appendAudit, requirePermission, type Db, type Queryable, type StaffUser } from "@vtx/governance";
import { applyLocks, askUrgent, getCase, insertCase, pool, POOL, resultsFor, signature, sleepMember, subject, toCase, type MdtCase } from "./mdt-list.js";
import { assess, CHECK_CODES, promptUrgent, type Assessment, type CheckCode, type Result, type Results } from "./readiness.js";
import { lockQueues, needNote, signedInMember } from "./tasks.js";
import { iso, refuse } from "./team.js";
import { answersProblem, RULE_RESULTS, SLEEP_RULE_ID, toInput, type AdviceResult, type Answers, type Track } from "./tracks.js";

export interface Advice extends AdviceResult { adviceId: string; atUtc: string }
export interface SavedAssessment { assessmentId: string; answers: Answers; recordedBy: string; recordedAtUtc: string }
export interface Decision {
  decisionId: string; version: number;
  /** Null: brought back to the next meeting. */
  track: Track | null; agreed: boolean; rationale: string | null;
  recommended: { adviceId: string; track: Track | null; label: string; source: AdviceResult["source"] } | null;
  decidedBy: { name: string; registration: string }; decidedAtUtc: string;
}
export interface CaseSummary { advice: Advice | null; assessed: boolean; decision: Decision | null; urgentPrompt: string | null }
export interface CaseDetail extends CaseSummary {
  case: MdtCase; readiness: Assessment; history: Partial<Record<CheckCode, Result[]>>; atLock: Results | null; changedSince: CheckCode[];
  assessment: SavedAssessment | null; decisions: Decision[]; urgentReviewOpen: boolean;
  /** The recommendation is no longer the one the decision was made against. */
  adviceChanged: boolean; canDecide: string | null;
}
export interface DecisionInput { adviceId: string | null; track: Track | null; rationale: string; basedOnVersion: number }

/** Runs the sleep rule. The API supplies it, so this package never touches the rule engine. */
export interface Recommender {
  /** Changes when a different version goes live, so recommendations are asked for again. */
  ruleKey(): Promise<string>;
  evaluate(c: { orgId: string; patientRef: string; episodeRef: string; input: Record<string, unknown>; requestedBy: { userId: string; registration: string } }): Promise<AdviceResult>;
}

type Row = Record<string, any>;
const toDecision = (r: Row): Decision => ({
  decisionId: r.decision_id, version: r.version, track: r.track, agreed: r.agreed, rationale: r.rationale, recommended: r.recommended,
  decidedBy: { name: r.decided_by.name, registration: r.decided_by.registration }, decidedAtUtc: iso(r.decided_at)!,
});

async function latestAssessment(q: Queryable, orgId: string, episodeRef: string): Promise<SavedAssessment | null> {
  const [r] = await q.query<Row>("SELECT * FROM mdt_assessments WHERE org_id=$1 AND episode_ref=$2 ORDER BY seq DESC LIMIT 1", [orgId, episodeRef]);
  return r ? { assessmentId: r.assessment_id, answers: r.answers, recordedBy: r.recorded_by.name, recordedAtUtc: iso(r.recorded_at)! } : null;
}
/** Exactly which records a recommendation was made from. */
const inputKey = (a: SavedAssessment, results: Results) => [a.assessmentId, ...RULE_RESULTS.map((c) => results[c]?.resultId ?? "-")].join("|");

/** The recommendation for the records as they are now, or null. An older one is never shown as current. */
async function currentAdvice(q: Queryable, caseId: string, a: SavedAssessment | null, results: Results): Promise<Advice | null> {
  if (!a) return null;
  const [r] = await q.query<Row>("SELECT * FROM mdt_advice WHERE case_id=$1 AND input_key=$2 ORDER BY seq DESC LIMIT 1", [caseId, inputKey(a, results)]);
  return r ? { ...(r.advice as AdviceResult), adviceId: r.advice_id, atUtc: iso(r.at_utc)! } : null;
}

export async function summarise(q: Queryable, c: { orgId: string; caseId: string; episodeRef: string }): Promise<CaseSummary> {
  const results = await resultsFor(q, c.orgId, c.episodeRef);
  const a = await latestAssessment(q, c.orgId, c.episodeRef);
  const advice = await currentAdvice(q, c.caseId, a, results);
  const [d] = await q.query<Row>("SELECT * FROM mdt_decisions WHERE case_id=$1 ORDER BY version DESC LIMIT 1", [c.caseId]);
  const fromRule = advice?.kind === "TRACK_URGENT" ? `Do not wait for the meeting. The ${advice.source === "DRAFT" ? "draft " : ""}rule says ${advice.label}: ${advice.action}` : null;
  return { advice, assessed: !!a, decision: d ? toDecision(d) : null, urgentPrompt: promptUrgent(results) ?? fromRule };
}

/** Asks the rule again for every open or recently listed case whose records, or whose live rule, have changed. */
export async function refreshAdvice(db: Db, rec: Recommender, actor: StaffUser, orgId: string): Promise<void> {
  requirePermission(actor, "task:work");
  const ruleKey = await rec.ruleKey();
  const cases = (await db.query<Row>(
    `SELECT * FROM mdt_cases WHERE (${POOL}) OR (org_id=$1 AND listed_lock IN (SELECT lock_at FROM mdt_lists WHERE org_id=$1 ORDER BY lock_at DESC LIMIT 4))`, [orgId])).map(toCase);
  for (const c of cases) {
    const a = await latestAssessment(db, orgId, c.episodeRef);
    if (!a) continue;
    const results = await resultsFor(db, orgId, c.episodeRef);
    const key = inputKey(a, results);
    if ((await db.query("SELECT 1 FROM mdt_advice WHERE case_id=$1 AND input_key=$2 AND rule_key=$3", [c.caseId, key, ruleKey])).length) continue;
    // One failure must not hide the whole list. The case shows no recommendation, and it is tried again next time.
    const advice = await rec.evaluate({ orgId, patientRef: c.patientRef, episodeRef: c.episodeRef, input: toInput(a.answers, results), requestedBy: { userId: actor.userId, registration: actor.registration } })
      .catch((e: Error) => { console.error("Sleep rule not run:", c.caseId, e.message); return null; });
    if (advice) await db.query("INSERT INTO mdt_advice (advice_id, case_id, input_key, rule_key, advice, at_utc) VALUES ($1,$2,$3,$4,$5::text::jsonb,$6) ON CONFLICT DO NOTHING",
      [`adv-${randomUUID()}`, c.caseId, key, ruleKey, JSON.stringify(advice), new Date().toISOString()]);
  }
}

export async function recordAssessment(q: Queryable, ehr: EhrAdapter, actor: StaffUser, orgId: string, caseId: string, answers: Answers, now: Date): Promise<void> {
  await lockQueues(q, orgId);
  await sleepMember(q, actor, orgId, now);
  await applyLocks(q, orgId, now);
  const c = await getCase(q, orgId, caseId);
  const problem = answersProblem(answers);
  if (problem) throw refuse(400, "ANSWERS_INVALID", problem);
  const { compositionUid } = await ehr.commitComposition({ tenantId: orgId, patientId: c.patientRef, templateId: "vtx_mdt_assessment.v0", actorProvenance: "CLINICIAN", content: { episodeRef: c.episodeRef, answers } });
  const assessmentId = `asm-${randomUUID()}`;
  await q.query("INSERT INTO mdt_assessments (assessment_id, org_id, patient_ref, episode_ref, answers, recorded_by, recorded_at, composition_uid) VALUES ($1,$2,$3,$4,$5::text::jsonb,$6::text::jsonb,$7,$8)",
    [assessmentId, orgId, c.patientRef, c.episodeRef, JSON.stringify(answers), signature(actor), now.toISOString(), compositionUid]);
  await appendAudit(q, { type: "MDT_ASSESSMENT_RECORDED", orgId, actor, subject: subject(c), detail: { assessmentId, notKnown: Object.keys(answers).filter((k) => answers[k] === null), compositionUid } });
}

/** Null when this person may record the MDT's decision. The accountable clinician is on the GMC or NMC register (FRD section 2). */
async function decideProblem(q: Queryable, actor: StaffUser, orgId: string, now: Date): Promise<string | null> {
  try { await sleepMember(q, actor, orgId, now); } catch (e) { return (e as Error).message; }
  const m = await signedInMember(q, actor, orgId);
  return m.registration && ["GMC", "NMC"].includes(m.registration.regulator) ? null : "A clinician on the GMC or NMC register records the decision.";
}

export async function decide(q: Queryable, ehr: EhrAdapter, actor: StaffUser, orgId: string, caseId: string, input: DecisionInput, now: Date): Promise<Decision> {
  await lockQueues(q, orgId);
  requirePermission(actor, "task:work");
  const problem = await decideProblem(q, actor, orgId, now);
  if (problem) throw refuse(403, "NOT_ACCOUNTABLE_CLINICIAN", problem);
  await applyLocks(q, orgId, now);
  const c = await getCase(q, orgId, caseId);
  if (!c.listedLockUtc) throw refuse(409, "NOT_LISTED", "This case is not on a locked list, so the MDT cannot decide it yet. If it cannot wait, ask for an urgent review.");
  const { advice, decision: before } = await summarise(q, c);
  if ((before?.version ?? 0) !== input.basedOnVersion) throw refuse(409, "DECISION_CHANGED", "Someone has recorded a decision since you opened this case. Check it, then try again.");
  if ((advice?.adviceId ?? null) !== input.adviceId) throw refuse(409, "ADVICE_CHANGED", "The results or the recommendation have changed since you opened this case. Check them, then try again.");
  if (before && before.track === null) throw refuse(409, "BROUGHT_BACK", "This case was brought back to a later meeting. Decide it there.");
  const agreed = input.track !== null && input.track === (advice?.track ?? null);
  const rationale = input.rationale.trim() || null;
  if (!agreed || before) needNote(input.rationale, before ? "Say why the decision is changing." : input.track === null ? "Say why this is coming back to the next meeting." : advice?.track ? "Say why the MDT is not following the recommendation." : "There is no recommended track. Say why the MDT chose this one.");
  const recommended = advice && { adviceId: advice.adviceId, track: advice.track, label: advice.label, source: advice.source };
  const version = input.basedOnVersion + 1;
  const { compositionUid } = await ehr.commitComposition({
    tenantId: orgId, patientId: c.patientRef, templateId: "vtx_mdt_decision.v0", actorProvenance: "CLINICIAN",
    content: { episodeRef: c.episodeRef, version, track: input.track, agreed, rationale, recommendation: advice, results: await resultsFor(q, orgId, c.episodeRef), decidedBy: { name: actor.name, registration: actor.registration }, decidedAtUtc: now.toISOString() },
  });
  const decisionId = `mdd-${randomUUID()}`;
  const [r] = await q.query<Row>(
    "INSERT INTO mdt_decisions (decision_id, case_id, version, track, agreed, rationale, recommended, decided_by, decided_at, composition_uid) VALUES ($1,$2,$3,$4,$5,$6,$7::text::jsonb,$8::text::jsonb,$9,$10) RETURNING *",
    [decisionId, caseId, version, input.track, agreed, rationale, JSON.stringify(recommended), signature(actor), now.toISOString(), compositionUid]);
  const urgentNotFollowed = advice?.kind === "TRACK_URGENT" && input.track !== 1;
  await appendAudit(q, {
    type: "MDT_DECISION_RECORDED", priority: urgentNotFollowed ? "HIGH" : "NORMAL", orgId, actor, subject: subject(c),
    detail: { decisionId, version, track: input.track, agreed, recommendedTrack: advice?.track ?? null, source: advice?.source ?? null, ruleId: advice?.ruleId ?? null, semanticVersion: advice?.semanticVersion ?? null, jdmGraphSha256: advice?.jdmGraphSha256 ?? null, urgentNotFollowed, compositionUid },
  });
  // Urgent work gets an owner and a time straight away. Handovers for the other tracks are session 5.
  if (input.track === 1) await askUrgent(q, actor, c, "Act on the MDT decision: Track 1, urgent", now);
  if (input.track === null && !(await pool(q, orgId)).some((x) => x.episodeRef === c.episodeRef)) await insertCase(q, actor, orgId, c, now);
  return toDecision(r!);
}

export const readCase = (db: Db, actor: StaffUser, orgId: string, caseId: string, now: Date): Promise<CaseDetail> => db.tx(async (q) => {
  requirePermission(actor, "task:work");
  await lockQueues(q, orgId);
  await applyLocks(q, orgId, now);
  const c = await getCase(q, orgId, caseId);
  const summary = await summarise(q, c);
  const results = await resultsFor(q, orgId, c.episodeRef);
  const history: CaseDetail["history"] = {};
  await resultsFor(q, orgId, c.episodeRef, undefined, (r) => (history[r.code] ??= []).unshift(r));
  const [entry] = c.listedLockUtc ? await q.query<Row>("SELECT results FROM mdt_list_entries WHERE case_id=$1 AND outcome='LISTED'", [caseId]) : [];
  const atLock = (entry?.results ?? null) as Results | null;
  const decisions = (await q.query<Row>("SELECT * FROM mdt_decisions WHERE case_id=$1 ORDER BY version DESC", [caseId])).map(toDecision);
  const urgent = await q.query("SELECT 1 FROM mdt_tasks WHERE case_id=$1 AND role='SLEEP_PHYSICIAN' AND status NOT IN ('DONE','CANCELLED')", [caseId]);
  return {
    ...summary, case: c, readiness: assess(results), history, atLock,
    changedSince: atLock ? CHECK_CODES.filter((k) => results[k]?.resultId !== atLock[k]?.resultId) : [],
    assessment: await latestAssessment(q, orgId, c.episodeRef), decisions, urgentReviewOpen: urgent.length > 0,
    adviceChanged: !!summary.decision && (summary.decision.recommended?.adviceId ?? null) !== (summary.advice?.adviceId ?? null),
    canDecide: await decideProblem(q, actor, orgId, now),
  };
});
