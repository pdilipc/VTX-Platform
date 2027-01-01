/** Pathway worklists, the 12-week cycle and stays on a monitoring ward. Every change is a stored record that cannot be altered. */
import { appendAudit, requirePermission, type Queryable, type StaffUser } from "@vtx/governance";
import { ACCEPT_ROLES, ADMISSION_REVIEW, DAILY_REVIEW, CYCLE_PATHWAYS, SERVICE_IDS, SERVICES, STAGE_IDS, STAGE_ROLES, STAGES, WARDS, type Service, type Stage, type Ward } from "./caseload-model.js";
import { recordsOf } from "./custody.js";
import { PATHWAY_IDS, PATHWAYS, roleInfo, type PathwayKey, type TeamRole } from "./roles.js";
import { whyNot, type TeamMember } from "./routing.js";
import { close, insertTask, lockQueues, needNote, signedInMember, toTask, WHY, type System } from "./tasks.js";
import { iso, memberOf, refuse } from "./team.js";

type Row = Record<string, any>;
type Actor = StaffUser | System;
const DAY = 86_400_000;
export const signed = (a: Actor) => ("system" in a ? { name: a.system } : { userId: a.userId, name: a.name, registration: a.registration });

/** Any one of the roles, on that pathway, with the same checks as taking a task. */
export function needRole(m: TeamMember, roles: readonly TeamRole[], pathway: PathwayKey, now: Date, what: string) {
  const held = roles.filter((r) => m.roles.includes(r));
  if (!held.length) throw refuse(403, "WRONG_ROLE", `Only these roles can ${what}: ${roles.map((r) => roleInfo(r).label.toLowerCase()).join(", ")}.`);
  const why = held.map((role) => whyNot(m, { role, pathway }, now));
  if (why.every(Boolean)) throw refuse(403, why[0]!, `You cannot ${what} now: ${WHY[why[0]!]}.`);
}
export const may = (m: TeamMember | null, roles: readonly TeamRole[], pathway: PathwayKey, now: Date) => !!m && roles.some((role) => m.roles.includes(role) && !whyNot(m, { role, pathway }, now));

// Monitoring wards ----------------------------------------------------------

/** The pathway the ward lead has to cover. */
export const leadPathway = (ward: Ward, from: PathwayKey): PathwayKey => (WARDS[ward] as { leadPathway?: PathwayKey }).leadPathway ?? from;

export type WardEvent =
  | { kind: "ADMITTED"; ward: Ward; from: PathwayKey; lead: string; why: string; where?: string }
  | { kind: "STEPPED_DOWN"; note: string } | { kind: "ACCEPTED_BACK"; note: string } | { kind: "STOPPED"; note: string };
export interface WardStay {
  stayRef: string; patientRef: string; ward: Ward; from: PathwayKey; lead: string; why: string; day: number; days: number;
  /** Set once the ward lead says the patient can go back. The patient stays on the ward until the pathway accepts. */
  steppedDown: { by: string; atUtc: string; note: string } | null; canStepDown: boolean; canAccept: boolean;
}

async function storeWard(q: Queryable, actor: Actor, orgId: string, patientRef: string, stayRef: string, n: number, event: WardEvent, at: Date) {
  await q.query("INSERT INTO mdt_ward_events (org_id, patient_ref, stay_ref, n, event, done_by, at_utc) VALUES ($1,$2,$3,$4,$5::text::jsonb,$6::text::jsonb,$7)",
    [orgId, patientRef, stayRef, n, JSON.stringify(event), JSON.stringify(signed(actor)), at.toISOString()]);
  await appendAudit(q, { type: `WARD_${event.kind}`, orgId, actor, subject: { patientRef, episodeRef: stayRef }, detail: event.kind === "ADMITTED" ? { ward: event.ward, from: event.from } : {} });
}

/** Stays that have not ended. */
export async function wardStays(q: Queryable, orgId: string, me: TeamMember | null, now: Date, patientRef: string | null = null): Promise<WardStay[]> {
  const rows = await q.query<Row>("SELECT * FROM mdt_ward_events WHERE org_id=$1 AND ($2::text IS NULL OR patient_ref=$2::text) ORDER BY patient_ref, stay_ref, n", [orgId, patientRef]);
  const stays = new Map<string, Row[]>();
  for (const r of rows) stays.set(`${r.patient_ref} ${r.stay_ref}`, [...(stays.get(`${r.patient_ref} ${r.stay_ref}`) ?? []), r]);
  return [...stays.values()].flatMap((es): WardStay[] => {
    const last = es.at(-1)!, a = es[0]!.event as Extract<WardEvent, { kind: "ADMITTED" }>;
    if (last.event.kind === "ACCEPTED_BACK" || last.event.kind === "STOPPED") return [];
    const down = last.event.kind === "STEPPED_DOWN" ? { by: last.done_by.name as string, atUtc: iso(last.at_utc)!, note: last.event.note as string } : null;
    return [{
      stayRef: last.stay_ref, patientRef: last.patient_ref, ward: a.ward, from: a.from, lead: a.lead, why: a.why, days: WARDS[a.ward].days,
      day: Math.floor((now.getTime() - new Date(es[0]!.at_utc).getTime()) / DAY) + 1, steppedDown: down,
      canStepDown: !down && may(me, [WARDS[a.ward].leadRole], leadPathway(a.ward, a.from), now), canAccept: !!down && may(me, ACCEPT_ROLES, a.from, now),
    }];
  });
}

/** `since`: for a stay that began before VTX held it. */
export async function admitToWard(q: Queryable, actor: Actor, orgId: string, patientRef: string, stayRef: string, e: Omit<Extract<WardEvent, { kind: "ADMITTED" }>, "kind">, now: Date, since = now): Promise<void> {
  await lockQueues(q, orgId);
  if ((await wardStays(q, orgId, null, now, patientRef)).length) throw refuse(409, "ON_A_WARD", "This patient is already on a monitoring ward.");
  await storeWard(q, actor, orgId, patientRef, stayRef, 0, { kind: "ADMITTED", ...e }, since);
}

export const ACCEPT = "Accept back to the pathway";
/** The ward lead says the patient can go back. Somebody on the pathway then has the task to accept them, so nobody is left between two teams. */
export async function stepDown(q: Queryable, actor: StaffUser, orgId: string, patientRef: string, note: string, now: Date): Promise<void> {
  await lockQueues(q, orgId);
  const me = await signedInMember(q, actor, orgId), [stay] = await wardStays(q, orgId, me, now, patientRef);
  if (!stay || stay.steppedDown) throw refuse(409, "NOT_ON_A_WARD", stay ? "This patient has already been stepped down." : "This patient is not on a monitoring ward.");
  needRole(me, [WARDS[stay.ward].leadRole], leadPathway(stay.ward, stay.from), now, "step a patient down from this ward");
  await recordStepDown(q, actor, orgId, stay, needNote(note, "Write the summary for the pathway team."), now);
}
export async function recordStepDown(q: Queryable, actor: Actor, orgId: string, stay: Pick<WardStay, "patientRef" | "stayRef" | "from">, note: string, now: Date): Promise<void> {
  await storeWard(q, actor, orgId, stay.patientRef, stay.stayRef, 1, { kind: "STEPPED_DOWN", note }, now);
  await closeStayTasks(q, orgId, stay, [ADMISSION_REVIEW, DAILY_REVIEW], "The patient was stepped down.", now);
  await insertTask(q, actor, orgId, { patientRef: stay.patientRef, episodeRef: `${stay.stayRef}-BACK`, title: `${ACCEPT}: ${PATHWAYS[stay.from]}`, role: "SPECIALIST_NURSE", pathway: stay.from, priority: "ROUTINE", dueAt: new Date(now.getTime() + 8 * 3_600_000).toISOString() }, now);
}

export async function acceptBack(q: Queryable, actor: StaffUser, orgId: string, patientRef: string, now: Date): Promise<void> {
  await lockQueues(q, orgId);
  const me = await signedInMember(q, actor, orgId), [stay] = await wardStays(q, orgId, me, now, patientRef);
  if (!stay?.steppedDown) throw refuse(409, "NOT_STEPPED_DOWN", "The ward lead has not stepped this patient down yet.");
  needRole(me, ACCEPT_ROLES, stay.from, now, "accept a patient back");
  await storeWard(q, actor, orgId, patientRef, stay.stayRef, 2, { kind: "ACCEPTED_BACK", note: "" }, now);
  await closeAccept(q, orgId, stay, `Accepted back by ${actor.name}.`, now);
}
/** Ends the ward lead's open tasks for this stay. */
export async function closeStayTasks(q: Queryable, orgId: string, stay: Pick<WardStay, "patientRef" | "stayRef">, titles: string[], why: string, now: Date) {
  for (const t of await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND patient_ref=$2 AND episode_ref IN ($3,$4) AND title = ANY($5::text[]) AND status NOT IN ('DONE','CANCELLED')", [orgId, stay.patientRef, stay.stayRef, `${stay.stayRef}-PLAN`, titles])) await close(q, { system: "Monitoring ward" }, toTask(t), "CANCELLED", why, now);
}
async function closeAccept(q: Queryable, orgId: string, stay: WardStay, why: string, now: Date) {
  for (const t of await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND patient_ref=$2 AND episode_ref=$3 AND status NOT IN ('DONE','CANCELLED')", [orgId, stay.patientRef, `${stay.stayRef}-BACK`])) await close(q, { system: "Monitoring ward" }, toTask(t), "CANCELLED", why, now);
}
/** Ends the stay of a made-up example that is being started again. */
export async function stopStay(q: Queryable, actor: System, orgId: string, patientRef: string, now: Date): Promise<void> {
  for (const s of await wardStays(q, orgId, null, now, patientRef)) {
    await storeWard(q, actor, orgId, patientRef, s.stayRef, s.steppedDown ? 2 : 1, { kind: "STOPPED", note: "The example was started again." }, now);
    await closeAccept(q, orgId, s, "The example was started again.", now);
    await closeStayTasks(q, orgId, s, [ADMISSION_REVIEW, DAILY_REVIEW], "The example was started again.", now);
  }
}

// The 12-week cycle ---------------------------------------------------------

export interface CycleStage { patientRef: string; pathway: PathwayKey; stage: Stage; /** Week of the 12, when the start is known. */ week: number | null; by: string; atUtc: string; note: string }
export async function cycleStages(q: Queryable, orgId: string, now: Date): Promise<CycleStage[]> {
  return (await q.query<Row>("SELECT DISTINCT ON (patient_ref, pathway) * FROM mdt_cycle_stages WHERE org_id=$1 ORDER BY patient_ref, pathway, n DESC", [orgId])).map((r) => ({
    patientRef: r.patient_ref, pathway: r.pathway, stage: r.stage, by: r.done_by.name, atUtc: iso(r.at_utc)!, note: r.note,
    week: r.started_on ? Math.max(1, Math.ceil((now.getTime() - new Date(r.started_on).getTime()) / (7 * DAY))) : null,
  }));
}
export async function recordStage(q: Queryable, actor: Actor, orgId: string, s: { patientRef: string; pathway: PathwayKey; stage: Stage; note: string; startedOn?: Date | null }, now: Date): Promise<void> {
  const [before] = await q.query<Row>("SELECT n, started_on FROM mdt_cycle_stages WHERE org_id=$1 AND patient_ref=$2 AND pathway=$3 ORDER BY n DESC LIMIT 1", [orgId, s.patientRef, s.pathway]);
  const start = s.startedOn ?? (before?.started_on ? new Date(before.started_on) : null);
  await q.query("INSERT INTO mdt_cycle_stages (org_id, patient_ref, pathway, n, stage, started_on, note, done_by, at_utc) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::text::jsonb,$9)",
    [orgId, s.patientRef, s.pathway, (before?.n ?? 0) + 1, s.stage, start?.toISOString() ?? null, s.note, JSON.stringify(signed(actor)), now.toISOString()]);
  await appendAudit(q, { type: "PATHWAY_STAGE_SET", orgId, actor, subject: { patientRef: s.patientRef }, detail: { pathway: s.pathway, stage: s.stage } });
}
export async function setStage(q: Queryable, actor: StaffUser, orgId: string, patientRef: string, pathway: PathwayKey, stage: Stage, note: string, now: Date): Promise<void> {
  await lockQueues(q, orgId);
  const me = await signedInMember(q, actor, orgId);
  if (!CYCLE_PATHWAYS.includes(pathway)) throw refuse(400, "NO_CYCLE", "This pathway does not run as a 12-week cycle.");
  needRole(me, STAGE_ROLES, pathway, now, "move a patient to another stage");
  const [p] = await q.query<Row>("SELECT card FROM mdt_patients WHERE org_id=$1 AND patient_ref=$2 ORDER BY version DESC LIMIT 1", [orgId, patientRef]);
  if (!p?.card.pathways.some((x: { pathway: PathwayKey }) => x.pathway === pathway)) throw refuse(404, "NOT_ON_PATHWAY", `This patient is not on ${PATHWAYS[pathway]}.`);
  const now_ = (await cycleStages(q, orgId, now)).find((s) => s.patientRef === patientRef && s.pathway === pathway);
  if (now_?.stage === stage) throw refuse(409, "SAME_STAGE", `The patient is already at ${STAGES[stage]}.`);
  await recordStage(q, actor, orgId, { patientRef, pathway, stage, note: needNote(note, "Say why the patient is moving.") }, now);
}

// Worklists -----------------------------------------------------------------

/** One patient's line on a worklist, as the record holds it. */
export interface WorklistRow { patientRef: string; on: PathwayKey | Service; columns: string[]; values: string[] }
export interface Caseload { myPathways: PathwayKey[]; rows: WorklistRow[]; stays: WardStay[]; stages: CycleStage[]; /** Pathways where this person may move a patient to another stage. */ canSetStage: PathwayKey[] }

const TITLES = new Map<string, PathwayKey | Service>([...PATHWAY_IDS.map((k) => [PATHWAYS[k], k] as const), ...SERVICE_IDS.map((k) => [SERVICES[k].label, k] as const)]);
export async function readCaseload(q: Queryable, actor: StaffUser, orgId: string, now: Date): Promise<Caseload> {
  requirePermission(actor, "task:work");
  const me = await memberOf(q, orgId, actor.userId);
  const rows = [...(await recordsOf(q, orgId))].flatMap(([patientRef, r]) => [...(r.worklist ?? []), ...(r.tabs.readings ?? [])].flatMap((t) => { const on = TITLES.get(t.title); return on && t.rows[0] ? [{ patientRef, on, columns: t.columns, values: t.rows[0] }] : []; }));
  return { myPathways: me?.pathways ?? [], rows, stays: await wardStays(q, orgId, me, now), stages: await cycleStages(q, orgId, now), canSetStage: CYCLE_PATHWAYS.filter((p) => may(me, STAGE_ROLES, p, now)) };
}
