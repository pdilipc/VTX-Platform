/**
 * Alert routing. The signed rule decides the tier. The patient's plan decides who is asked, in what
 * order and how fast. A contact who does not accept in time is passed over for the next one.
 */
import { randomUUID } from "node:crypto";
import type { RuleEvaluationResult } from "@vtx/contracts";
import { appendAudit, type Db, type Queryable, type StaffUser } from "@vtx/governance";
import { FALLBACK, TIERS, VW_RULE_ID, type AlertingTier, type Contact } from "./limits.js";
import { applyLocks } from "./mdt-list.js";
import { activePlan } from "./plans.js";
import { close, insertTask, lockQueues, readQueues, reread, routeWaiting, type Queues, type Task } from "./tasks.js";
import { iso, listMembers, refuse } from "./team.js";

const SYSTEM = { system: "VTX alert routing" };
const RANK: Record<AlertingTier, number> = { QUALITY_HOLD: 1, AMBER_ALERT: 2, RED_ALERT: 3 };
const MIN = 60_000;

export interface Alert {
  alertId: string; orgId: string; patientRef: string; episodeRef: string; tier: AlertingTier; evaluation: RuleEvaluationResult;
  /** Null: the patient had no plan, so the default contacts were used. */
  planVersion: number | null;
  contacts: Contact[]; step: number; stepDueUtc: string; raisedAtUtc: string; taskId: string;
  /** Later readings while this alert was open, and the newest of them. */
  repeats: number; latest: RuleEvaluationResult | null;
}
const toAlert = (r: Record<string, any>): Alert => ({
  alertId: r.alert_id, orgId: r.org_id, patientRef: r.patient_ref, episodeRef: r.episode_ref, tier: r.tier, evaluation: r.evaluation, planVersion: r.plan_version,
  contacts: r.contacts, step: r.step, stepDueUtc: iso(r.step_due_at)!, raisedAtUtc: iso(r.raised_at)!, taskId: r.task_id, repeats: r.repeats, latest: r.latest,
});
const OPEN = "SELECT a.* FROM mdt_alerts a JOIN mdt_tasks t ON t.task_id = a.task_id WHERE a.org_id=$1 AND t.status NOT IN ('DONE','CANCELLED')";
export const openAlerts = async (q: Queryable, orgId: string) => (await q.query<Record<string, unknown>>(`${OPEN} ORDER BY a.raised_at`, [orgId])).map(toAlert);

async function askContact(q: Queryable, a: Pick<Alert, "alertId" | "orgId" | "patientRef" | "episodeRef" | "tier" | "contacts" | "raisedAtUtc" | "evaluation">, step: number, now: Date): Promise<Task> {
  const c = a.contacts[step]!;
  const named = c.userId ? (await listMembers(q, a.orgId)).find((m) => m.userId === c.userId)?.memberId ?? null : null;
  const limit = new Date(a.raisedAtUtc).getTime() + TIERS[a.tier].limitMinutes * MIN;
  return insertTask(q, SYSTEM, a.orgId, {
    patientRef: a.patientRef, episodeRef: a.episodeRef, title: `${TIERS[a.tier].label}: ${a.evaluation.action ?? "review the patient now"}`.slice(0, 300),
    // A very late step still needs a due time after now. It shows as overdue a minute later.
    role: c.role, pathway: "virtual-ward", priority: "URGENT", dueAt: new Date(Math.max(limit, now.getTime() + MIN)).toISOString(),
  }, now, { alertId: a.alertId, preferredId: named });
}

/** Takes a rule result for one patient. Returns the open alert, or null when the reading needs nobody. */
export async function receiveEvaluation(db: Db, orgId: string, who: { patientRef: string; episodeRef: string }, result: RuleEvaluationResult, now: Date): Promise<Alert | null> {
  if (result.ruleId !== VW_RULE_ID) throw refuse(400, "UNKNOWN_RULE", "Alert routing only knows the Virtual Ward rule.");
  if (result.tier === "GREEN_STABLE") return null;
  const tier = result.tier;
  if (!TIERS[tier]) throw refuse(400, "UNKNOWN_TIER", "The rule returned a tier that VTX does not know.");
  return db.tx(async (q) => {
    await lockQueues(q, orgId);
    const plan = await activePlan(q, orgId, who.episodeRef);
    if (plan && plan.plan.patientId !== who.patientRef) throw refuse(409, "WRONG_PATIENT", "That episode belongs to a different patient.");
    // The same or a milder result while someone already has the alert adds to it. A worse one is always a new alert.
    const same = (await openAlerts(q, orgId)).find((a) => a.episodeRef === who.episodeRef && a.patientRef === who.patientRef && RANK[a.tier] >= RANK[tier]);
    if (same) {
      await q.query("UPDATE mdt_alerts SET repeats = repeats + 1, latest = $2::text::jsonb WHERE alert_id=$1", [same.alertId, JSON.stringify(result)]);
      return { ...same, repeats: same.repeats + 1, latest: result };
    }
    const contacts = plan?.plan.contacts[tier] ?? FALLBACK[tier];
    const a = { alertId: `alt-${randomUUID()}`, orgId, ...who, tier, evaluation: result, contacts, raisedAtUtc: now.toISOString() };
    await appendAudit(q, {
      type: "PATIENT_ALERT_RAISED", priority: "HIGH", orgId, actor: SYSTEM, subject: { alertId: a.alertId, ...who, ruleId: result.ruleId },
      detail: { tier, semanticVersion: result.semanticVersion, verifiedJdmSha256: result.verifiedJdmSha256, guardrailStatus: result.guardrailStatus ?? null, planVersion: plan?.plan.version ?? null, compositionUid: result.ehrCompositionUid },
    });
    const task = await askContact(q, a, 0, now);
    await q.query(
      `INSERT INTO mdt_alerts (alert_id, org_id, patient_ref, episode_ref, rule_id, tier, evaluation, plan_version, contacts, step, step_due_at, raised_at, task_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7::text::jsonb,$8,$9::text::jsonb,0,$10,$11,$12)`,
      [a.alertId, orgId, who.patientRef, who.episodeRef, result.ruleId, tier, JSON.stringify(result), plan?.plan.version ?? null, JSON.stringify(contacts),
        new Date(now.getTime() + contacts[0]!.responseSlaMinutes * MIN).toISOString(), now.toISOString(), task.taskId]);
    await advanceAlerts(q, orgId, now);
    return (await openAlerts(q, orgId)).find((x) => x.alertId === a.alertId)!;
  });
}

/**
 * Moves each unaccepted alert to its next contact when the time is up, or at once when nobody can take it.
 * At the last contact it stays open and the coordinator sees it. Needs the queue lock.
 */
export async function advanceAlerts(q: Queryable, orgId: string, now: Date): Promise<void> {
  for (const a of await openAlerts(q, orgId)) {
    let { step, stepDueUtc, taskId } = a;
    let task = await reread(q, taskId);
    while (task.status !== "ACCEPTED" && step + 1 < a.contacts.length && (task.status === "NO_COVER" || new Date(stepDueUtc) <= now)) {
      const why = task.status === "NO_COVER" ? "Nobody in this role could take it. Passed to the next contact." : "Not accepted in time. Passed to the next contact.";
      await close(q, SYSTEM, task, "CANCELLED", why, now);
      step += 1;
      task = await askContact(q, a, step, now);
      taskId = task.taskId;
      stepDueUtc = new Date(now.getTime() + a.contacts[step]!.responseSlaMinutes * MIN).toISOString();
      await q.query("UPDATE mdt_alerts SET step=$2, step_due_at=$3, task_id=$4 WHERE alert_id=$1", [a.alertId, step, stepDueUtc, taskId]);
      await appendAudit(q, { type: "PATIENT_ALERT_ESCALATED", priority: "HIGH", orgId, actor: SYSTEM, subject: { alertId: a.alertId, patientRef: a.patientRef, episodeRef: a.episodeRef }, detail: { toRole: a.contacts[step]!.role, step: step + 1, of: a.contacts.length, reason: why } });
    }
  }
}

/** The queues, plus the alert behind each alert task. An alert past its last contact's time is flagged to the coordinator. */
export async function readBoard(q: Queryable, actor: StaffUser, orgId: string, now: Date): Promise<Queues & { alerts: Alert[] }> {
  const alerts = await openAlerts(q, orgId);
  const waiting = new Set<string>();
  for (const a of alerts) if (new Date(a.stepDueUtc) <= now && (await reread(q, a.taskId)).status === "OFFERED") waiting.add(a.taskId);
  const queues = await readQueues(q, actor, orgId, now, waiting);
  const shown = new Set([...queues.mine, ...queues.roleQueue, ...(queues.needsAttention ?? [])].map((t) => t.taskId));
  return { ...queues, alerts: alerts.filter((a) => shown.has(a.taskId)) };
}

/** Duty, register checks, response times and the Tuesday lock run out without anyone pressing a button, so the server runs this on a timer. */
export async function sweepQueues(db: Db, now: Date): Promise<void> {
  for (const { org_id } of await db.query<{ org_id: string }>("SELECT org_id FROM mdt_tasks WHERE status IN ('NO_COVER','OFFERED') UNION SELECT org_id FROM mdt_cases WHERE withdrawn_at IS NULL AND listed_lock IS NULL")) {
    await db.tx(async (q) => { await lockQueues(q, org_id); await applyLocks(q, org_id, now); await routeWaiting(q, org_id, now); await advanceAlerts(q, org_id, now); });
  }
}
