/**
 * The MDT list. At 12:00 UK time every Tuesday the list is fixed: complete cases are listed, the rest are held
 * with the reason. Nobody can override it. A held case stays in the pool and is tried again the next Tuesday.
 */
import { randomUUID } from "node:crypto";
import type { EhrAdapter } from "@vtx/contracts";
import { appendAudit, requirePermission, type Db, type Queryable, type StaffUser } from "@vtx/governance";
import { summarise, type CaseSummary } from "./board.js";
import { assess, CHECKS, HOLD_ROLES, nextLock, QUALITY, ukDate, type Assessment, type CheckCode, type Quality, type Result, type Results } from "./readiness.js";
import { roleInfo } from "./roles.js";
import { registrationState } from "./routing.js";
import { close, insertTask, lockQueues, needNote, signedInMember, toTask, type Task } from "./tasks.js";
import { iso, refuse } from "./team.js";

const SYSTEM = { system: "VTX MDT readiness lock" };
const HOUR = 3_600_000;

export interface MdtCase {
  caseId: string; orgId: string; patientRef: string; episodeRef: string; question: string;
  addedBy: { name: string }; addedAtUtc: string; listedLockUtc: string | null; withdrawnAtUtc: string | null;
}
export interface OpenCase extends MdtCase, Assessment, CaseSummary { urgentReviewOpen: boolean; timesHeld: number }
export interface ListEntry extends CaseSummary {
  caseId: string; patientRef: string; episodeRef: string; question: string; outcome: "LISTED" | "HELD"; missing: CheckCode[]; results: Results;
  /** Results recorded after the lock. The list itself never changes. */
  changedSince: CheckCode[]; addedAtUtc: string; urgentReviewOpen: boolean;
}
export interface LockedList { lockAtUtc: string; lockedAtUtc: string; entries: ListEntry[] }
export interface MdtList { nextLockUtc: string; cases: OpenCase[]; lists: LockedList[] }
export interface CaseInput { patientRef: string; episodeRef: string; question: string }
export interface ResultInput { code: CheckCode; value: number | null; quality: Quality; takenOn: string; correction: boolean }

type Row = Record<string, any>;
export const toCase = (r: Row): MdtCase => ({
  caseId: r.case_id, orgId: r.org_id, patientRef: r.patient_ref, episodeRef: r.episode_ref, question: r.question, addedBy: { name: r.added_by.name },
  addedAtUtc: iso(r.added_at)!, listedLockUtc: iso(r.listed_lock), withdrawnAtUtc: iso(r.withdrawn_at),
});
export const signature = (a: StaffUser) => JSON.stringify({ userId: a.userId, name: a.name, registration: a.registration });
export const subject = (c: MdtCase) => ({ caseId: c.caseId, patientRef: c.patientRef, episodeRef: c.episodeRef });
export const POOL = "org_id=$1 AND withdrawn_at IS NULL AND listed_lock IS NULL";
export const pool = async (q: Queryable, orgId: string) => (await q.query<Row>(`SELECT * FROM mdt_cases WHERE ${POOL} ORDER BY added_at, case_id`, [orgId])).map(toCase);

/** The newest entry for each check, as it stood just before `before` when given. `each` sees every entry, oldest first. */
export async function resultsFor(q: Queryable, orgId: string, episodeRef: string, before?: Date, each?: (r: Result) => void): Promise<Results> {
  const rows = await q.query<Row>("SELECT * FROM mdt_results WHERE org_id=$1 AND episode_ref=$2 AND ($3::timestamptz IS NULL OR recorded_at < $3::timestamptz) ORDER BY seq", [orgId, episodeRef, before?.toISOString() ?? null]);
  const out: Results = {};
  for (const r of rows) {
    const code = r.code as CheckCode;
    const entry: Result = { resultId: r.result_id, code, value: r.value, quality: r.quality, takenOn: r.taken_on, recordedAtUtc: iso(r.recorded_at)!, recordedBy: r.recorded_by.name };
    out[code] = entry;
    each?.(entry);
  }
  return out;
}

/** Fixes every list whose time has passed, oldest first, so a server that was off at 12:00 catches up. Needs the queue lock. */
export async function applyLocks(q: Queryable, orgId: string, now: Date): Promise<void> {
  let waiting = await pool(q, orgId);
  if (!waiting.length) return;
  const [last] = await q.query<Row>("SELECT max(lock_at) AS at FROM mdt_lists WHERE org_id=$1", [orgId]);
  const from = Math.max(new Date(waiting[0]!.addedAtUtc).getTime(), last?.at ? new Date(last.at).getTime() : 0);
  let locked = false;
  for (let lock = nextLock(new Date(from)); lock <= now; lock = nextLock(lock)) {
    const due = waiting.filter((c) => new Date(c.addedAtUtc) < lock);
    if (!due.length) continue;
    const at = lock.toISOString();
    await q.query("INSERT INTO mdt_lists (org_id, lock_at, locked_at) VALUES ($1,$2,$3)", [orgId, at, now.toISOString()]);
    const outcome: Record<string, CheckCode[]> = {};
    for (const c of due) {
      const results = await resultsFor(q, orgId, c.episodeRef, lock);
      const { ready, missing } = assess(results);
      outcome[c.caseId] = missing;
      await q.query(
        "INSERT INTO mdt_list_entries (org_id, lock_at, case_id, patient_ref, episode_ref, question, outcome, missing, results) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::text::jsonb,$9::text::jsonb)",
        [orgId, at, c.caseId, c.patientRef, c.episodeRef, c.question, ready ? "LISTED" : "HELD", JSON.stringify(missing), JSON.stringify(results)]);
      if (ready) await q.query("UPDATE mdt_cases SET listed_lock=$2 WHERE case_id=$1", [c.caseId, at]);
    }
    const held = due.filter((c) => outcome[c.caseId]!.length).map((c) => ({ caseId: c.caseId, missing: outcome[c.caseId] }));
    await appendAudit(q, { type: "MDT_LIST_LOCKED", orgId, actor: SYSTEM, subject: { lockAtUtc: at }, detail: { listed: due.filter((c) => !outcome[c.caseId]!.length).map((c) => c.caseId), held } });
    waiting = waiting.filter((c) => outcome[c.caseId]?.length !== 0);
    locked = true;
  }
  if (locked) for (const c of waiting) await syncHold(q, c, now); // held work is now due before the next Tuesday
}

const openTasks = async (q: Queryable, caseId: string): Promise<Task[]> =>
  (await q.query<Row>("SELECT * FROM mdt_tasks WHERE case_id=$1 AND status NOT IN ('DONE','CANCELLED')", [caseId])).map(toTask);

/** One hold task per department while its results are missing. It closes itself when they are complete. */
async function syncHold(q: Queryable, c: MdtCase, now: Date, closed?: string): Promise<void> {
  const { missing } = assess(await resultsFor(q, c.orgId, c.episodeRef));
  const tasks = await openTasks(q, c.caseId);
  const dueAt = nextLock(now).toISOString();
  for (const role of HOLD_ROLES) {
    const need = closed ? [] : missing.filter((m) => CHECKS[m].hold === role);
    const task = tasks.find((t) => t.role === role);
    const title = `Hold for ${roleInfo(role).label.toLowerCase()}: ${need.map((m) => CHECKS[m].label).join(", ")} needed before the MDT`;
    if (need.length && !task) await insertTask(q, SYSTEM, c.orgId, { patientRef: c.patientRef, episodeRef: c.episodeRef, title, role, pathway: "sleep", priority: "ROUTINE", dueAt }, now, { caseId: c.caseId });
    else if (need.length && task && (task.title !== title || task.dueAtUtc !== dueAt)) await q.query("UPDATE mdt_tasks SET title=$2, due_at=$3 WHERE task_id=$1", [task.taskId, title, dueAt]);
    else if (!need.length && task) await close(q, SYSTEM, task, !closed && task.status === "ACCEPTED" ? "DONE" : "CANCELLED", closed ?? "Every result needed from this department is recorded.", now);
  }
}

/** Anyone on the sleep pathway whose register check is clear. Being off duty does not stop someone recording a result. */
export async function sleepMember(q: Queryable, actor: StaffUser, orgId: string, now: Date): Promise<void> {
  const m = await signedInMember(q, actor, orgId);
  if (!m.active || !m.pathways.includes("sleep")) throw refuse(403, "WRONG_PATHWAY", "Only the sleep pathway team can change the MDT list.");
  if (!["CLEAR", "NOT_NEEDED"].includes(registrationState(m, now))) throw refuse(403, "REGISTRATION_NOT_CLEAR", "Your register check is missing, out of date or not clear. Ask the MDT coordinator.");
}

export async function getCase(q: Queryable, orgId: string, caseId: string): Promise<MdtCase> {
  const [r] = await q.query<Row>("SELECT * FROM mdt_cases WHERE org_id=$1 AND case_id=$2", [orgId, caseId]);
  if (!r) throw refuse(404, "NOT_FOUND", "That case does not exist.");
  const c = toCase(r);
  if (c.withdrawnAtUtc) throw refuse(409, "CASE_WITHDRAWN", "This case has been withdrawn.");
  return c;
}

export async function addCase(q: Queryable, actor: StaffUser, orgId: string, input: CaseInput, now: Date): Promise<MdtCase> {
  await lockQueues(q, orgId);
  await sleepMember(q, actor, orgId, now);
  await applyLocks(q, orgId, now);
  const [patientRef, episodeRef, question] = [input.patientRef, input.episodeRef, input.question].map((s) => s.trim()) as [string, string, string];
  if (!patientRef || !episodeRef || !question) throw refuse(400, "DETAILS_NEEDED", "Enter the patient, the episode and the question for the MDT.");
  const earlier = (await q.query<Row>("SELECT * FROM mdt_cases WHERE org_id=$1 AND episode_ref=$2", [orgId, episodeRef])).map(toCase);
  if (earlier.some((c) => c.patientRef !== patientRef)) throw refuse(409, "WRONG_PATIENT", "That episode belongs to a different patient.");
  if (earlier.some((c) => !c.listedLockUtc && !c.withdrawnAtUtc)) throw refuse(409, "ALREADY_WAITING", "This episode is already waiting for an MDT.");
  return insertCase(q, actor, orgId, { patientRef, episodeRef, question }, now);
}

/** The caller holds the queue lock and has checked that the episode is not already waiting. */
export async function insertCase(q: Queryable, actor: StaffUser, orgId: string, { patientRef, episodeRef, question }: CaseInput, now: Date): Promise<MdtCase> {
  const caseId = `cas-${randomUUID()}`;
  const [r] = await q.query<Row>("INSERT INTO mdt_cases (case_id, org_id, patient_ref, episode_ref, question, added_by, added_at) VALUES ($1,$2,$3,$4,$5,$6::text::jsonb,$7) RETURNING *",
    [caseId, orgId, patientRef, episodeRef, question, signature(actor), now.toISOString()]);
  const c = toCase(r!);
  await appendAudit(q, { type: "MDT_CASE_ADDED", orgId, actor, subject: subject(c), detail: { forLockUtc: nextLock(now).toISOString() } });
  await syncHold(q, c, now);
  return c;
}

export async function recordResult(q: Queryable, ehr: EhrAdapter, actor: StaffUser, orgId: string, caseId: string, input: ResultInput, now: Date): Promise<Result> {
  await lockQueues(q, orgId);
  await sleepMember(q, actor, orgId, now);
  await applyLocks(q, orgId, now);
  const c = await getCase(q, orgId, caseId);
  const info = CHECKS[input.code];
  const { value, quality, takenOn } = input;
  if (quality === "USABLE" && value === null) throw refuse(400, "VALUE_NEEDED", `Enter the ${info.label} value, or say why the result is not usable.`);
  if (value !== null && !(value >= info.min && value <= info.max)) throw refuse(400, "NOT_POSSIBLE", `${info.label} must be between ${info.min} and ${info.max} ${info.unit}. Check the value and the unit.`);
  const day = new Date(`${takenOn}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== takenOn || takenOn > ukDate(now) || takenOn < "2000-01-01") throw refuse(400, "BAD_DATE", "Enter the date the test was done. It cannot be in the future.");
  const onFile = (await resultsFor(q, orgId, c.episodeRef))[input.code];
  if (onFile && takenOn < onFile.takenOn && !input.correction) throw refuse(409, "OLDER_RESULT", `A newer ${info.label} (${onFile.takenOn}) is already recorded. To replace it, say that this is a correction.`);
  const { compositionUid } = await ehr.commitComposition({ tenantId: orgId, patientId: c.patientRef, templateId: "vtx_mdt_result.v0", actorProvenance: "CLINICIAN", content: { episodeRef: c.episodeRef, ...input, unit: info.unit, qualityLabel: QUALITY[quality] } });
  const resultId = `res-${randomUUID()}`;
  await q.query(
    "INSERT INTO mdt_results (result_id, org_id, patient_ref, episode_ref, code, value, quality, taken_on, correction, recorded_by, recorded_at, composition_uid) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::text::jsonb,$11,$12)",
    [resultId, orgId, c.patientRef, c.episodeRef, input.code, value, quality, takenOn, input.correction, signature(actor), now.toISOString(), compositionUid]);
  await appendAudit(q, { type: "MDT_RESULT_RECORDED", orgId, actor, subject: subject(c), detail: { resultId, code: input.code, quality, correction: input.correction, replaces: onFile?.resultId ?? null, compositionUid } });
  for (const open of await pool(q, orgId)) if (open.episodeRef === c.episodeRef) await syncHold(q, open, now);
  return (await resultsFor(q, orgId, c.episodeRef))[input.code]!;
}

export async function withdrawCase(q: Queryable, actor: StaffUser, orgId: string, caseId: string, reason: string, now: Date): Promise<void> {
  requirePermission(actor, "task:coordinate");
  await lockQueues(q, orgId);
  await applyLocks(q, orgId, now);
  const c = await getCase(q, orgId, caseId);
  if (c.listedLockUtc) throw refuse(409, "ALREADY_LISTED", "The list is locked, so this case stays on it.");
  const why = needNote(reason, "Say why this case is being withdrawn.");
  await q.query("UPDATE mdt_cases SET withdrawn_at=$2, withdrawn_by=$3::text::jsonb, withdraw_reason=$4 WHERE case_id=$1", [caseId, now.toISOString(), signature(actor), why]);
  await appendAudit(q, { type: "MDT_CASE_WITHDRAWN", orgId, actor, subject: subject(c), detail: {} });
  await syncHold(q, c, now, "The case was withdrawn from the MDT."); // an urgent review stays open
}

/** A hold must never delay an unwell patient, so this works at any time and does not wait for results. */
export async function askUrgentReview(q: Queryable, actor: StaffUser, orgId: string, caseId: string, reason: string, now: Date): Promise<Task> {
  await lockQueues(q, orgId);
  requirePermission(actor, "task:work");
  await applyLocks(q, orgId, now);
  const c = await getCase(q, orgId, caseId);
  const why = needNote(reason, "Say why this cannot wait.");
  if ((await openTasks(q, caseId)).some((t) => t.role === "SLEEP_PHYSICIAN")) throw refuse(409, "ALREADY_ASKED", "An urgent review is already open for this case.");
  return (await askUrgent(q, actor, c, `Urgent review before the MDT: ${why}`, now))!;
}

/** Null when an urgent review is already open for this case. */
export async function askUrgent(q: Queryable, actor: StaffUser, c: MdtCase, title: string, now: Date): Promise<Task | null> {
  if ((await openTasks(q, c.caseId)).some((t) => t.role === "SLEEP_PHYSICIAN")) return null;
  return insertTask(q, actor, c.orgId, { patientRef: c.patientRef, episodeRef: c.episodeRef, title: title.slice(0, 300), role: "SLEEP_PHYSICIAN", pathway: "sleep", priority: "URGENT", dueAt: new Date(now.getTime() + 4 * HOUR).toISOString() }, now, { caseId: c.caseId });
}

/** The pool for the next Tuesday and the last four locked lists. */
export const readMdtList = (db: Db, actor: StaffUser, orgId: string, now: Date): Promise<MdtList> => db.tx(async (q) => {
  requirePermission(actor, "task:work");
  await lockQueues(q, orgId);
  await applyLocks(q, orgId, now); // never shows a list as open after 12:00 because the timer is late
  const urgent = new Set((await q.query<Row>("SELECT case_id FROM mdt_tasks WHERE org_id=$1 AND case_id IS NOT NULL AND role='SLEEP_PHYSICIAN' AND status NOT IN ('DONE','CANCELLED')", [orgId])).map((r) => r.case_id));
  const held = new Map((await q.query<Row>("SELECT case_id, count(*) AS n FROM mdt_list_entries WHERE org_id=$1 AND outcome='HELD' GROUP BY case_id", [orgId])).map((r) => [r.case_id, Number(r.n)]));
  const cases: OpenCase[] = [];
  for (const c of await pool(q, orgId)) {
    const results = await resultsFor(q, orgId, c.episodeRef);
    cases.push({ ...c, ...assess(results), ...(await summarise(q, c)), urgentReviewOpen: urgent.has(c.caseId), timesHeld: held.get(c.caseId) ?? 0 });
  }
  const lists: LockedList[] = [];
  for (const l of await q.query<Row>("SELECT * FROM mdt_lists WHERE org_id=$1 ORDER BY lock_at DESC LIMIT 4", [orgId])) {
    const entries: ListEntry[] = [];
    for (const e of await q.query<Row>("SELECT e.*, c.added_at FROM mdt_list_entries e JOIN mdt_cases c USING (case_id) WHERE e.org_id=$1 AND e.lock_at=$2 ORDER BY e.outcome DESC, c.added_at, e.patient_ref", [orgId, iso(l.lock_at)])) {
      const current = await resultsFor(q, orgId, e.episode_ref);
      const snapshot = e.results as Results;
      entries.push({
        caseId: e.case_id, patientRef: e.patient_ref, episodeRef: e.episode_ref, question: e.question, outcome: e.outcome, missing: e.missing, results: snapshot,
        changedSince: (Object.keys(current) as CheckCode[]).filter((k) => current[k]!.resultId !== snapshot[k]?.resultId),
        ...(await summarise(q, { orgId, caseId: e.case_id, episodeRef: e.episode_ref })), addedAtUtc: iso(e.added_at)!, urgentReviewOpen: urgent.has(e.case_id),
      });
    }
    lists.push({ lockAtUtc: iso(l.lock_at)!, lockedAtUtc: iso(l.locked_at)!, entries });
  }
  return { nextLockUtc: nextLock(now).toISOString(), cases, lists };
});
