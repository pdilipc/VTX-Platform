/** The patient's escalation plan (US-14, FR-36). It supplies inputs to the signed rule and never edits it. */
import { randomUUID } from "node:crypto";
import type { EhrAdapter } from "@vtx/contracts";
import { appendAudit, GovernanceError, liveVersion, recordAudit, requirePermission, type Db, type Queryable, type StaffUser } from "@vtx/governance";
import { contactsProblem, thresholdProblem, TIER_IDS, VW_RULE_ID, type Contacts, type EscalationPlan, type Guardrails } from "./limits.js";
import { whyNot } from "./routing.js";
import { listMembers, refuse } from "./team.js";
import { lockQueues, needNote, signedInMember, WHY } from "./tasks.js";

export interface StoredPlan { planId: string; status: "ACTIVE" | "SUPERSEDED"; ruleVersion: string; compositionUid: string; plan: EscalationPlan }
type Row = { plan_id: string; status: StoredPlan["status"]; rule_version: string; composition_uid: string; plan: EscalationPlan };
const toPlan = (r: Row): StoredPlan => ({ planId: r.plan_id, status: r.status, ruleVersion: r.rule_version, compositionUid: r.composition_uid, plan: r.plan });

/** The CSO limits come from the live signed rule, so there is one source for them. No limits, no plan. */
export async function guardrails(q: Queryable): Promise<{ limits: Guardrails; ruleVersion: string }> {
  const live = await liveVersion(q, VW_RULE_ID);
  const e = live?.guardrailEnvelope as Guardrails | null | undefined;
  if (!live || !e) throw refuse(503, "NO_GUARDRAILS", "The signed Virtual Ward rule has no safety limits, so plans cannot be set.");
  return { limits: { spo2RedMin: e.spo2RedMin, spo2RedMax: e.spo2RedMax, rrAmberMin: e.rrAmberMin, rrAmberMax: e.rrAmberMax }, ruleVersion: live.semanticVersion };
}

/** All versions, newest first within each episode. */
export async function listPlans(q: Queryable, actor: StaffUser, orgId: string): Promise<StoredPlan[]> {
  requirePermission(actor, "directory:read");
  return (await q.query<Row>("SELECT * FROM mdt_escalation_plans WHERE org_id=$1 ORDER BY episode_ref, version DESC", [orgId])).map(toPlan);
}
export async function activePlan(q: Queryable, orgId: string, episodeRef: string): Promise<StoredPlan | null> {
  const [r] = await q.query<Row>("SELECT * FROM mdt_escalation_plans WHERE org_id=$1 AND episode_ref=$2 AND rule_id=$3 AND status='ACTIVE'", [orgId, episodeRef, VW_RULE_ID]);
  return r ? toPlan(r) : null;
}

export interface PlanInput {
  patientRef: string; episodeRef: string; customThresholds: { spo2Red: number; rrAmber: number } | null; contacts: Contacts; rationale: string; reviewDue: string;
  /** The version the clinician was looking at; 0 when there was none. */
  basedOnVersion: number;
}

export async function setPlan(db: Db, ehr: EhrAdapter, actor: StaffUser, orgId: string, input: PlanInput, now: Date): Promise<StoredPlan> {
  try {
    return await db.tx((q) => save(q, ehr, actor, orgId, input, now));
  } catch (e) {
    // HAZ-VTX-003: an unsafe target is refused, and the attempt is kept for review.
    if (e instanceof GovernanceError && e.code === "OUT_OF_BOUNDS_BLOCKED_ESCALATE_MD") {
      await recordAudit(db, { type: "ESCALATION_PLAN_BLOCKED", priority: "HIGH", orgId, actor, subject: { patientRef: input.patientRef.trim(), episodeRef: input.episodeRef.trim(), ruleId: VW_RULE_ID }, detail: { requested: input.customThresholds } });
    }
    throw e;
  }
}

async function save(q: Queryable, ehr: EhrAdapter, actor: StaffUser, orgId: string, input: PlanInput, now: Date): Promise<StoredPlan> {
  await lockQueues(q, orgId);
  const me = await signedInMember(q, actor, orgId);
  // Being off duty does not stop a doctor updating a plan; everything else that stops them taking work does.
  const blocked = whyNot({ ...me, onDutyUntilUtc: new Date(now.getTime() + 1).toISOString() }, { role: "VIRTUAL_WARD_MD", pathway: "virtual-ward" }, now);
  if (blocked) throw refuse(403, "NOT_RESPONSIBLE_CLINICIAN", `Only a virtual ward doctor can set an escalation plan. Your directory entry: ${WHY[blocked]}.`);

  const [patientRef, episodeRef] = [input.patientRef.trim(), input.episodeRef.trim()];
  if (!patientRef || !episodeRef) throw refuse(400, "DETAILS_NEEDED", "Enter the patient and episode references.");
  const rationale = needNote(input.rationale, "Say why this plan is right for this patient.");
  const review = new Date(input.reviewDue);
  if (!(review > now) || review.getTime() > now.getTime() + 366 * 86_400_000) throw refuse(400, "BAD_DATE", "The review date must be within the next 12 months.");

  const { limits, ruleVersion } = await guardrails(q);
  const t = input.customThresholds;
  const unsafe = t && thresholdProblem(t, limits);
  if (unsafe) throw refuse(422, "OUT_OF_BOUNDS_BLOCKED_ESCALATE_MD", `Not saved: outside the CSO safety limits. ${unsafe} The plan already in place, or the standard thresholds, still apply.`);
  const problem = contactsProblem(input.contacts);
  if (problem) throw refuse(400, "CONTACTS_INVALID", problem);
  const members = await listMembers(q, orgId);
  for (const tier of TIER_IDS) for (const c of input.contacts[tier]) {
    if (!c.userId) continue;
    const m = members.find((x) => x.userId === c.userId);
    if (!m?.active || !m.roles.includes(c.role) || !m.pathways.includes("virtual-ward")) throw refuse(400, "CONTACT_NOT_IN_ROLE", `${m?.name ?? "That person"} does not hold that role on the virtual ward.`);
  }

  const before = await activePlan(q, orgId, episodeRef);
  if (before && before.plan.patientId !== patientRef) throw refuse(409, "WRONG_PATIENT", "That episode belongs to a different patient.");
  const current = before?.plan.version ?? 0;
  if (current !== input.basedOnVersion) throw refuse(409, "PLAN_CHANGED", `Someone has saved version ${current} since you opened this plan. Check it, then try again.`);

  const plan: EscalationPlan = {
    tenantId: orgId, patientId: patientRef, episodeId: episodeRef, pathwayRuleId: VW_RULE_ID,
    hasCustomThresholds: !!t, ...(t ? { customThresholds: { spo2Red: t.spo2Red, rrAmber: t.rrAmber } } : {}),
    contacts: input.contacts, setBy: { name: actor.name, registration: actor.registration, role: "RESPONSIBLE_CLINICIAN" },
    setAtUtc: now.toISOString(), rationale, version: current + 1, reviewDueUtc: review.toISOString(),
  };
  const { compositionUid } = await ehr.commitComposition({ tenantId: orgId, patientId: patientRef, templateId: "vtx_escalation_plan.v0", actorProvenance: "CLINICIAN", content: { ...plan } });
  const planId = `pln-${randomUUID()}`;
  if (before) await q.query("UPDATE mdt_escalation_plans SET status='SUPERSEDED' WHERE plan_id=$1", [before.planId]);
  await q.query(
    "INSERT INTO mdt_escalation_plans (plan_id, org_id, patient_ref, episode_ref, rule_id, version, status, plan, rule_version, composition_uid) VALUES ($1,$2,$3,$4,$5,$6,'ACTIVE',$7::text::jsonb,$8,$9)",
    [planId, orgId, patientRef, episodeRef, VW_RULE_ID, plan.version, JSON.stringify(plan), ruleVersion, compositionUid]);
  await appendAudit(q, { type: "ESCALATION_PLAN_SET", orgId, actor, subject: { planId, patientRef, episodeRef, ruleId: VW_RULE_ID }, detail: { version: plan.version, customThresholds: plan.customThresholds ?? null, ruleVersion, compositionUid } });
  return { planId, status: "ACTIVE", ruleVersion, compositionUid, plan };
}
