/** Tasks and role queues. Every open task has an owner or is shown to the coordinator as having no cover. */
import { WARD_TASKS } from "./caseload-model.js";
import { randomUUID } from "node:crypto";
import { appendAudit, permissionsOf, requirePermission, type Queryable, type StaffUser } from "@vtx/governance";
import type { PathwayKey, TeamRole } from "./roles.js";
import { HOLD_ROLES } from "./readiness.js";
import { chooseMember, whyNot, type Load, type TeamMember, type Unavailable } from "./routing.js";
import { getMember, iso, listMembers, memberOf, refuse } from "./team.js";

export type TaskStatus = "NO_COVER" | "OFFERED" | "ACCEPTED" | "DONE" | "CANCELLED";
export type Attention = "NO_COVER" | "OVERDUE" | "OWNER_UNAVAILABLE" | "NOT_ACCEPTED_IN_TIME";
/** Free text stays on the task. The audit log can never be edited, so it holds ids only. */
export interface TaskNote { atUtc: string; by: string; kind: "HANDED_BACK" | "MOVED" | "HANDOVER"; text: string }
export interface Task {
  taskId: string; orgId: string; patientRef: string; episodeRef: string; title: string; role: TeamRole; pathway: PathwayKey;
  priority: "URGENT" | "ROUTINE"; dueAtUtc: string; status: TaskStatus; ownerId: string | null; routingReason: string; handedBackBy: string[]; notes: TaskNote[];
  preferredId: string | null; alertId: string | null; /** The MDT case it belongs to. */ caseId: string | null; /** The care loop step it belongs to. */ loopStep: string | null; createdBy: { name: string }; createdAtUtc: string; acceptedAtUtc: string | null; closedAtUtc: string | null; closingNote: string | null;
}
export interface QueuedTask extends Task { ownerName: string | null; attention: Attention[]; ownerUnavailable: Unavailable | null; canTake: boolean }

type Row = Record<string, unknown>;
export const toTask = (r: Record<string, any>): Task => ({
  taskId: r.task_id, orgId: r.org_id, patientRef: r.patient_ref, episodeRef: r.episode_ref, title: r.title, role: r.role, pathway: r.pathway,
  priority: r.priority, dueAtUtc: iso(r.due_at)!, status: r.status, ownerId: r.owner_id, routingReason: r.routing_reason, handedBackBy: r.handed_back_by, notes: r.notes,
  preferredId: r.preferred_id, alertId: r.alert_id, caseId: r.case_id, loopStep: r.loop_step, createdBy: r.created_by, createdAtUtc: iso(r.created_at)!, acceptedAtUtc: iso(r.accepted_at), closedAtUtc: iso(r.closed_at), closingNote: r.closing_note,
});
/** Held MDT cases: the task closes itself when the results are recorded, so nobody can clear a hold by hand. */
const refuseHold = (t: Task) => {
  if (t.caseId && HOLD_ROLES.some((r) => r === t.role)) throw refuse(409, "HOLD_TASK", "This closes by itself when the missing results are recorded on the MDT list.");
};
/** A care loop moves only when its step is recorded on the patient's page, so nobody can clear one from a list. */
const refuseLoop = (t: Task) => {
  if (t.loopStep) throw refuse(409, "LOOP_TASK", "Record this step on the patient's page.");
};
const isOpen = (t: Task) => t.status !== "DONE" && t.status !== "CANCELLED";

/** One routing decision at a time per organisation, so two tasks cannot both go to the "least busy" person. Call first in the transaction. */
export const lockQueues = (q: Queryable, orgId: string) => q.query("SELECT pg_advisory_xact_lock(860004, hashtext($1))", [orgId]);

async function getOpen(q: Queryable, orgId: string, taskId: string): Promise<Task> {
  const [r] = await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND task_id=$2", [orgId, taskId]);
  if (!r) throw refuse(404, "NOT_FOUND", "That task does not exist.");
  const t = toTask(r);
  if (!isOpen(t)) throw refuse(409, "TASK_CLOSED", "This task is already closed.");
  return t;
}
export const reread = async (q: Queryable, id: string) => toTask((await q.query<Row>("SELECT * FROM mdt_tasks WHERE task_id=$1", [id]))[0]!);

async function loads(q: Queryable, orgId: string): Promise<Map<string, Load>> {
  const rows = await q.query<{ owner_id: string; open: string | number; last: unknown }>(
    `SELECT owner_id, count(*) FILTER (WHERE status IN ('OFFERED','ACCEPTED')) AS open, max(assigned_at) AS last
     FROM mdt_tasks WHERE org_id=$1 AND owner_id IS NOT NULL GROUP BY owner_id`, [orgId]);
  return new Map(rows.map((r) => [r.owner_id, { open: Number(r.open), lastAssignedUtc: iso(r.last) }]));
}

const signature = (a: StaffUser | System) => "system" in a ? { name: a.system } : { userId: a.userId, name: a.name, registration: a.registration };
const subject = (t: Task) => ({ taskId: t.taskId, patientRef: t.patientRef, episodeRef: t.episodeRef });

async function route(q: Queryable, actor: StaffUser | { system: string }, t: Task, now: Date, preferredWhy?: string): Promise<Task> {
  const { memberId, reason } = chooseMember(await listMembers(q, t.orgId), t, await loads(q, t.orgId), t.handedBackBy, now, t.preferredId, preferredWhy);
  await q.query(
    "UPDATE mdt_tasks SET owner_id=$2, status=$3, routing_reason=$4, assigned_at=$5, accepted_at=NULL WHERE task_id=$1",
    [t.taskId, memberId, memberId ? "OFFERED" : "NO_COVER", reason, memberId ? now.toISOString() : null]);
  // Unchanged "no cover" is not news, so a retry does not fill the audit log.
  if (memberId || t.status !== "NO_COVER" || t.routingReason !== reason) {
    await appendAudit(q, { type: memberId ? "MDT_TASK_ROUTED" : "MDT_TASK_NO_COVER", priority: memberId ? "NORMAL" : "HIGH", orgId: t.orgId, actor, subject: subject(t), detail: { role: t.role, pathway: t.pathway, ownerId: memberId, reason } });
  }
  return reread(q, t.taskId);
}

export interface TaskInput { patientRef: string; episodeRef: string; title: string; role: TeamRole; pathway: PathwayKey; priority: "URGENT" | "ROUTINE"; dueAt: string }

export async function createTask(q: Queryable, actor: StaffUser, orgId: string, input: TaskInput, now: Date): Promise<Task> {
  requirePermission(actor, "task:work");
  await lockQueues(q, orgId);
  return insertTask(q, actor, orgId, input, now);
}

export type System = { system: string };

/** Adds and routes a task. The caller has checked permission and holds the queue lock. */
export async function insertTask(q: Queryable, actor: StaffUser | System, orgId: string, input: TaskInput, now: Date, extra: { alertId?: string; caseId?: string; preferredId?: string | null; preferredWhy?: string; loopStep?: string } = {}): Promise<Task> {
  const [patientRef, episodeRef, title] = [input.patientRef, input.episodeRef, input.title].map((s) => s.trim()) as [string, string, string];
  if (!patientRef || !episodeRef || !title) throw refuse(400, "DETAILS_NEEDED", "Enter the patient reference, the episode and what is needed.");
  const due = new Date(input.dueAt);
  if (!(due > now)) throw refuse(400, "BAD_DATE", "The due time must be in the future.");
  const id = `tsk-${randomUUID()}`;
  await q.query(
    `INSERT INTO mdt_tasks (task_id, org_id, patient_ref, episode_ref, title, role, pathway, priority, due_at, status, routing_reason, created_by, created_at, alert_id, preferred_id, case_id, loop_step)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'NO_COVER','Not routed yet.',$10::text::jsonb,$11,$12,$13,$14,$15)`,
    [id, orgId, patientRef, episodeRef, title, input.role, input.pathway, input.priority, due.toISOString(),
      JSON.stringify(signature(actor)), now.toISOString(), extra.alertId ?? null, extra.preferredId ?? null, extra.caseId ?? null, extra.loopStep ?? null]);
  const t = await reread(q, id);
  await appendAudit(q, { type: "MDT_TASK_CREATED", orgId, actor, subject: subject(t), detail: { role: t.role, pathway: t.pathway, priority: t.priority, dueAtUtc: t.dueAtUtc } });
  return route(q, actor, t, now, extra.preferredWhy);
}

/**
 * Tries again for work with no cover, and for offers nobody has accepted whose owner can no longer do them.
 * Accepted work is never moved automatically: it is flagged for the coordinator.
 */
export async function routeWaiting(q: Queryable, orgId: string, now: Date): Promise<void> {
  const members = new Map((await listMembers(q, orgId)).map((m) => [m.memberId, m]));
  const rows = await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND status IN ('NO_COVER','OFFERED') ORDER BY (priority='URGENT') DESC, due_at", [orgId]);
  for (const t of rows.map(toTask)) {
    if (!t.ownerId || whyNot(members.get(t.ownerId)!, t, now)) await route(q, { system: "MDT queue routing" }, t, now);
  }
}

async function inDirectory(q: Queryable, actor: StaffUser, orgId: string): Promise<TeamMember> {
  const m = await memberOf(q, orgId, actor.userId);
  if (!m) throw refuse(403, "NOT_IN_DIRECTORY", "You are not in this team directory. Ask the MDT coordinator to add you.");
  return m;
}
/** For plans, results and decisions. Visiting staff are refused here. */
export async function signedInMember(q: Queryable, actor: StaffUser, orgId: string): Promise<TeamMember> {
  requirePermission(actor, "task:work");
  return inDirectory(q, actor, orgId);
}
/** For a person's own tasks and visits. */
async function worker(q: Queryable, actor: StaffUser, orgId: string): Promise<TeamMember> {
  requirePermission(actor, "task:own");
  return inDirectory(q, actor, orgId);
}
export const WHY: Record<Unavailable, string> = {
  LEFT_TEAM: "no longer in the team", NO_SIGN_IN: "has no portal sign-in", NOT_CHECKED: "registration has not been checked",
  CHECK_OUT_OF_DATE: "registration check is out of date", REGISTRATION_NOT_CLEAR: "registration check was not clear",
  WRONG_ROLE: "does not hold this role", WRONG_PATHWAY: "does not cover this pathway", OFF_DUTY: "not on duty",
};

/** Accept work offered to you, or take over work whose owner is missing or cannot do it now. */
export async function acceptTask(q: Queryable, actor: StaffUser, orgId: string, taskId: string, now: Date): Promise<Task> {
  await lockQueues(q, orgId);
  const me = await worker(q, actor, orgId);
  const t = await getOpen(q, orgId, taskId);
  // Visiting staff work from the visits they are given and cannot pick up others.
  if (t.ownerId !== me.memberId) requirePermission(actor, "task:work");
  const blocked = whyNot(me, t, now);
  if (blocked) throw refuse(403, blocked, `You cannot take this task: ${WHY[blocked]}.`);
  if (t.ownerId === me.memberId && t.status === "ACCEPTED") return t;
  if (t.ownerId && t.ownerId !== me.memberId && !whyNot(await getMember(q, orgId, t.ownerId), t, now)) {
    throw refuse(409, "HAS_OWNER", "A colleague on duty already has this task. The MDT coordinator can move it.");
  }
  await q.query("UPDATE mdt_tasks SET owner_id=$2, status='ACCEPTED', accepted_at=$3, assigned_at = CASE WHEN owner_id=$2 THEN assigned_at ELSE $3 END WHERE task_id=$1", [taskId, me.memberId, now.toISOString()]);
  await appendAudit(q, { type: "MDT_TASK_ACCEPTED", orgId, actor, subject: subject(t), detail: { ownerId: me.memberId, takenOverFrom: t.ownerId === me.memberId ? null : t.ownerId } });
  return reread(q, taskId);
}

const note = (by: StaffUser, kind: TaskNote["kind"], text: string, now: Date) => JSON.stringify([{ atUtc: now.toISOString(), by: by.name, kind, text }]);
export const needNote = (s: string, what: string) => {
  if (!s.trim()) throw refuse(400, "NOTE_NEEDED", what);
  return s.trim();
};

/** Callers then run advanceAlerts, so an alert nobody in this role can take moves to the next contact at once. */
export async function handBack(q: Queryable, actor: StaffUser, orgId: string, taskId: string, reason: string, now: Date): Promise<Task> {
  await lockQueues(q, orgId);
  const me = await worker(q, actor, orgId);
  const t = await getOpen(q, orgId, taskId);
  if (t.ownerId !== me.memberId) throw refuse(403, "NOT_YOURS", "Only the owner can hand a task back.");
  const why = needNote(reason, "Say why you are handing this back.");
  const handedBackBy = [...new Set([...t.handedBackBy, me.memberId])];
  await q.query("UPDATE mdt_tasks SET handed_back_by=$2::text::jsonb, notes = notes || $3::text::jsonb WHERE task_id=$1", [taskId, JSON.stringify(handedBackBy), note(actor, "HANDED_BACK", why, now)]);
  await appendAudit(q, { type: "MDT_TASK_HANDED_BACK", orgId, actor, subject: subject(t), detail: { ownerId: me.memberId } });
  return route(q, actor, { ...t, handedBackBy }, now);
}

/**
 * End of a shift: open work goes to one named person, each item with what was done and what is next.
 * All or nothing, so nobody leaves believing an item was passed on when it was not.
 */
export async function handOver(q: Queryable, actor: StaffUser, orgId: string, toMemberId: string, items: { taskId: string; note: string }[], now: Date): Promise<void> {
  await lockQueues(q, orgId);
  const me = await signedInMember(q, actor, orgId);
  const to = await getMember(q, orgId, toMemberId);
  if (to.memberId === me.memberId) throw refuse(409, "SAME_OWNER", "Choose a colleague.");
  if (!items.length) throw refuse(400, "ITEMS_NEEDED", "Write a note for at least one item.");
  for (const i of items) {
    const t = await getOpen(q, orgId, i.taskId);
    if (t.ownerId !== me.memberId) throw refuse(403, "NOT_YOURS", "You can hand over only your own work.");
    const blocked = whyNot(to, t, now);
    if (blocked) throw refuse(409, blocked, `${to.name} cannot take "${t.title}": ${WHY[blocked]}.`);
    const text = needNote(i.note, "Say what was done and what is next for each item.");
    await q.query("UPDATE mdt_tasks SET owner_id=$2, status='OFFERED', accepted_at=NULL, assigned_at=$3, routing_reason=$4, notes = notes || $5::text::jsonb WHERE task_id=$1", [t.taskId, to.memberId, now.toISOString(), `Handed over by ${actor.name}.`, note(actor, "HANDOVER", text, now)]);
    await appendAudit(q, { type: "MDT_TASK_HANDED_OVER", orgId, actor, subject: subject(t), detail: { from: me.memberId, to: to.memberId } });
  }
}

/** The ward lead's review is a record on the stay. Ticking off the task alone would leave the patient without one. */
async function refuseWard(q: Queryable, t: Task) {
  if (!WARD_TASKS.includes(t.title)) return;
  if ((await q.query("SELECT 1 FROM mdt_ward_events WHERE org_id=$1 AND patient_ref=$2 AND n=0 AND ($3 = stay_ref OR $3 = stay_ref || '-PLAN')", [t.orgId, t.patientRef, t.episodeRef])).length) throw refuse(409, "WARD_TASK", "Record this on the Monitoring wards page. The task then closes by itself.");
}

export async function completeTask(q: Queryable, actor: StaffUser, orgId: string, taskId: string, evidence: string, now: Date): Promise<Task> {
  await lockQueues(q, orgId);
  const me = await worker(q, actor, orgId);
  const t = await getOpen(q, orgId, taskId);
  if (t.ownerId !== me.memberId || t.status !== "ACCEPTED") throw refuse(403, "NOT_YOURS", "Accept the task before you complete it.");
  refuseHold(t);
  refuseLoop(t);
  await refuseWard(q, t);
  // Finishing work after a shift ends is normal; doing it without a clear registration, or after losing the role, is not.
  const blocked = whyNot({ ...me, onDutyUntilUtc: new Date(now.getTime() + 1).toISOString() }, t, now);
  if (blocked) throw refuse(403, blocked, `You cannot complete this task: ${WHY[blocked]}.`);
  return close(q, actor, t, "DONE", needNote(evidence, "Say what was done."), now);
}

export async function cancelTask(q: Queryable, actor: StaffUser, orgId: string, taskId: string, reason: string, now: Date): Promise<Task> {
  requirePermission(actor, "task:coordinate");
  await lockQueues(q, orgId);
  const t = await getOpen(q, orgId, taskId);
  if (t.alertId) throw refuse(409, "ALERT_TASK", "A patient alert cannot be cancelled. A clinician has to accept it and record what was done.");
  refuseHold(t);
  refuseLoop(t);
  await refuseWard(q, t);
  return close(q, actor, t, "CANCELLED", needNote(reason, "Say why this is being cancelled."), now);
}

export async function close(q: Queryable, actor: StaffUser | System, t: Task, status: "DONE" | "CANCELLED", note: string, now: Date): Promise<Task> {
  await q.query("UPDATE mdt_tasks SET status=$2, closed_at=$3, closed_by=$4::text::jsonb, closing_note=$5 WHERE task_id=$1",
    [t.taskId, status, now.toISOString(), JSON.stringify(signature(actor)), note]);
  await appendAudit(q, { type: `MDT_TASK_${status}`, orgId: t.orgId, actor, subject: subject(t), detail: { ownerId: t.ownerId } });
  return reread(q, t.taskId);
}

/** The coordinator gives the work to a named person. The same checks apply as for automatic routing. */
export async function assignTask(q: Queryable, actor: StaffUser, orgId: string, taskId: string, memberId: string, reason: string, now: Date): Promise<Task> {
  requirePermission(actor, "task:coordinate");
  await lockQueues(q, orgId);
  const t = await getOpen(q, orgId, taskId);
  const m = await getMember(q, orgId, memberId);
  const blocked = whyNot(m, t, now);
  if (blocked) throw refuse(409, blocked, `${m.name} cannot take this task: ${WHY[blocked]}.`);
  const why = needNote(reason, "Say why you are moving this task.");
  if (t.ownerId === memberId) throw refuse(409, "SAME_OWNER", `${m.name} already has this task.`);
  await q.query("UPDATE mdt_tasks SET owner_id=$2, status='OFFERED', accepted_at=NULL, assigned_at=$3, routing_reason=$4, notes = notes || $5::text::jsonb WHERE task_id=$1", [taskId, memberId, now.toISOString(), `Given by ${actor.name}.`, note(actor, "MOVED", why, now)]);
  await appendAudit(q, { type: "MDT_TASK_REASSIGNED", orgId, actor, subject: subject(t), detail: { from: t.ownerId, to: memberId } });
  return reread(q, taskId);
}

/** Every open task in the organisation, as this person may act on it. The caller decides which of them to show. */
export async function viewTasks(q: Queryable, actor: StaffUser, orgId: string, now: Date, notAccepted: ReadonlySet<string> = new Set()): Promise<{ me: TeamMember | null; tasks: QueuedTask[] }> {
  const seesQueue = permissionsOf(actor).includes("task:work");
  const members = await listMembers(q, orgId);
  const byId = new Map(members.map((m) => [m.memberId, m]));
  const me = members.find((m) => m.userId === actor.userId) ?? null;
  const rows = await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND status NOT IN ('DONE','CANCELLED') ORDER BY (priority='URGENT') DESC, due_at, task_id", [orgId]);
  const tasks = rows.map((r): QueuedTask => {
    const t = toTask(r);
    const owner = t.ownerId ? byId.get(t.ownerId)! : null;
    const ownerUnavailable = owner && whyNot(owner, t, now);
    const attention: Attention[] = [];
    if (!owner) attention.push("NO_COVER");
    if (new Date(t.dueAtUtc) <= now) attention.push("OVERDUE");
    if (ownerUnavailable) attention.push("OWNER_UNAVAILABLE");
    if (notAccepted.has(t.taskId)) attention.push("NOT_ACCEPTED_IN_TIME");
    return { ...t, ownerName: owner?.name ?? null, ownerUnavailable, attention, canTake: seesQueue && !!me && t.ownerId !== me.memberId && (!owner || !!ownerUnavailable) && !whyNot(me, t, now) };
  });
  return { me, tasks };
}

export interface Queues { me: TeamMember | null; mine: QueuedTask[]; roleQueue: QueuedTask[]; needsAttention: QueuedTask[] | null }

/**
 * What the signed-in person sees: their own work, open work for their roles and pathways,
 * and, for a coordinator, everything that needs someone to step in.
 */
export async function readQueues(q: Queryable, actor: StaffUser, orgId: string, now: Date, notAccepted: ReadonlySet<string> = new Set()): Promise<Queues> {
  requirePermission(actor, "task:own");
  const seesQueue = permissionsOf(actor).includes("task:work");
  const { me, tasks } = await viewTasks(q, actor, orgId, now, notAccepted);
  const inMyQueue = (t: Task) => !!me?.active && me.roles.includes(t.role) && me.pathways.includes(t.pathway);
  return {
    me,
    mine: me ? tasks.filter((t) => t.ownerId === me.memberId) : [],
    roleQueue: me && seesQueue ? tasks.filter((t) => t.ownerId !== me.memberId && inMyQueue(t)) : [],
    needsAttention: permissionsOf(actor).includes("task:coordinate") ? tasks.filter((t) => t.attention.length) : null,
  };
}
