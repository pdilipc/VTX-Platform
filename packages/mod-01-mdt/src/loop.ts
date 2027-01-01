/**
 * Care loop, server side. Every step is a stored record that cannot be changed, done by the person who holds the task for it.
 * Finishing a step hands the next one to somebody in the same transaction, so an open loop always has a task.
 */
import { appendAudit, type Queryable, type StaffUser } from "@vtx/governance";
import {
  ALLOWED, CALM_REASONS, CALM_STEPS, canCalm, canCall999, isCalmAct, stillUnwell, type CalmStep, CONFIRM, describe, DISMISS_REASONS, loopState, news2, OUTCOMES, PHASES, STATION_IDS, stationOf, stationState, VITAL_RANGES,
  type ActKind, type LoopAct, type LoopEvent, type LoopState, type OpenPhase, type Phase, type Signal, type Station, type StationState, type Vitals, type LoopPlan, type PlanCheck,
} from "./loop-model.js";
import { roleInfo, type PathwayKey, type TeamRole } from "./roles.js";
import { whyNot, type TeamMember } from "./routing.js";
import { acceptTask, close, insertTask, lockQueues, needNote, signedInMember, toTask, WHY, type System, type Task } from "./tasks.js";
import { admitToWard, stopStay, wardStays } from "./caseload.js";
import { WARDS } from "./caseload-model.js";
import { recordPlan } from "./wards.js";
import { readRehab, startRehab, stopRehab, type RehabView } from "./rehab.js";
import { getMember, iso, listMembers, memberOf, refuse } from "./team.js";

type Row = Record<string, any>;
interface Stored { n: number; event: LoopEvent; by: { name: string; userId?: string }; atUtc: string }
const ALERT = "Early warning signal";
const calmRef = (episodeRef: string) => `${episodeRef}-CALM`;

const eventsOf = async (q: Queryable, orgId: string, patientRef: string, episodeRef: string): Promise<Stored[]> =>
  (await q.query<Row>("SELECT * FROM mdt_loop_events WHERE org_id=$1 AND patient_ref=$2 AND episode_ref=$3 ORDER BY n", [orgId, patientRef, episodeRef]))
    .map((r) => ({ n: r.n, event: r.event, by: r.done_by, atUtc: iso(r.at_utc)! }));
const signalOf = (events: Stored[]) => events[0]!.event as Extract<LoopEvent, { kind: "SIGNAL" }>;

/** Ends a loop part way, for a walk-through on a made-up example. The steps already done stay on record. */
export async function stopLoop(q: Queryable, actor: System, orgId: string, patientRef: string, now: Date): Promise<void> {
  await lockQueues(q, orgId);
  await stopStay(q, actor, orgId, patientRef, now);
  await stopRehab(q, actor, orgId, patientRef, now);
  const rows = await q.query<Row>(`SELECT episode_ref, event FROM mdt_loop_events l WHERE org_id=$1 AND patient_ref=$2 AND n=0 AND NOT EXISTS
    (SELECT 1 FROM mdt_episode_ends e WHERE e.org_id=l.org_id AND e.patient_ref=l.patient_ref AND e.episode_ref=l.episode_ref)`, [orgId, patientRef]);
  for (const r of rows) {
    if (!r.event.signal.example) throw refuse(409, "NOT_AN_EXAMPLE", "Only a made-up example can be stopped. A real alert has to be finished by a clinician.");
    for (const t of await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND patient_ref=$2 AND episode_ref IN ($3,$4) AND loop_step IS NOT NULL AND status NOT IN ('DONE','CANCELLED')", [orgId, patientRef, r.episode_ref, calmRef(r.episode_ref)])) await close(q, actor, toTask(t), "CANCELLED", "The example was started again.", now);
    await q.query("INSERT INTO mdt_episode_ends (org_id, patient_ref, episode_ref, outcome, ended_by, ended_at) VALUES ($1,$2,$3,$4,$5::text::jsonb,$6)", [orgId, patientRef, r.episode_ref, "Stopped part way. The example was started again.", JSON.stringify({ name: actor.system }), now.toISOString()]);
    await appendAudit(q, { type: "EPISODE_ENDED", orgId, actor, subject: { patientRef, episodeRef: r.episode_ref }, detail: {} });
  }
}

/** Loops that have not ended, by patient. */
export async function openLoops(q: Queryable, orgId: string): Promise<Map<string, { title: string }>> {
  const rows = await q.query<Row>(`SELECT patient_ref, event FROM mdt_loop_events l WHERE org_id=$1 AND n=0 AND NOT EXISTS
    (SELECT 1 FROM mdt_episode_ends e WHERE e.org_id=l.org_id AND e.patient_ref=l.patient_ref AND e.episode_ref=l.episode_ref)`, [orgId]);
  return new Map(rows.map((r) => [r.patient_ref, { title: r.event.signal.title }]));
}

async function store(q: Queryable, actor: StaffUser | System, orgId: string, patientRef: string, episodeRef: string, n: number, event: LoopEvent, now: Date) {
  const by = "system" in actor ? { name: actor.system } : { userId: actor.userId, name: actor.name, registration: actor.registration };
  await q.query("INSERT INTO mdt_loop_events (org_id, patient_ref, episode_ref, n, event, done_by, at_utc) VALUES ($1,$2,$3,$4,$5::text::jsonb,$6::text::jsonb,$7)",
    [orgId, patientRef, episodeRef, n, JSON.stringify(event), JSON.stringify(by), now.toISOString()]);
  // Ids only: readings and notes stay out of a log that can never be edited.
  await appendAudit(q, { type: "CARE_LOOP_STEP", orgId, actor, subject: { patientRef, episodeRef }, detail: { n, step: event.kind } });
}

/** Starts the loop with a signal and gives the decision to a virtual nurse. */
export async function startLoop(q: Queryable, actor: System, orgId: string, input: { patientRef: string; episodeRef: string; pathway: PathwayKey; signal: Signal; /** Asked first, if on duty. */ nurseId?: string | null }, now: Date): Promise<void> {
  await lockQueues(q, orgId);
  await store(q, actor, orgId, input.patientRef, input.episodeRef, 0, { kind: "SIGNAL", signal: input.signal, pathway: input.pathway }, now);
  await openTask(q, actor, orgId, input.patientRef, input.episodeRef, input.pathway, "DECIDE", { urgent: false, preferredId: input.nurseId ?? null, why: "Usual nurse for this patient." }, now);
}

async function openTask(q: Queryable, actor: StaffUser | System, orgId: string, patientRef: string, episodeRef: string, pathway: PathwayKey, phase: OpenPhase,
  o: { urgent: boolean; role?: TeamRole; preferredId?: string | null; why?: string; dueAt?: string }, now: Date): Promise<Task> {
  const p = PHASES[phase];
  return insertTask(q, actor, orgId, { patientRef, episodeRef, pathway, title: p.task, role: o.role ?? p.roles[0], priority: o.urgent ? "URGENT" : "ROUTINE", dueAt: o.dueAt ?? new Date(now.getTime() + p.minutes * 60_000).toISOString() },
    now, { loopStep: phase, preferredId: o.preferredId ?? null, preferredWhy: o.why ?? "Has had this episode so far." });
}

const roleFor = (m: TeamMember, phase: OpenPhase) => PHASES[phase].roles.find((r) => m.roles.includes(r));
function problemWith(v: Vitals): string | null {
  for (const [k, [low, high]] of Object.entries(VITAL_RANGES) as [keyof typeof VITAL_RANGES, readonly [number, number]][]) if (!(v[k] >= low && v[k] <= high)) return `Check the readings: ${k === "rr" ? "breathing rate" : k === "spo2" ? "SpO2" : k} must be between ${low} and ${high}.`;
  return v.diastolic >= v.systolic ? "Check the blood pressure: the first number must be the higher one." : null;
}
const needAll = (given: string[], asked: readonly string[]) => { if (!asked.every((a) => given.includes(a))) throw refuse(400, "CONFIRM_FIRST", "Confirm every check in the list first."); };
const future = (at: string, now: Date) => { if (!(new Date(at) > now)) throw refuse(400, "BAD_DATE", "The time must be in the future."); };

/** Who has the next step. `demoUserId` only for a made-up example, so a demo can carry on as that person. */
export interface NextHolder { name: string | null; demoUserId: string | null }
const demoUser = (s: Signal, m: TeamMember | null) => (s.example ? m?.userId ?? null : null);

/** Does one step. `seen` is how many steps the person had on screen, so nobody acts on an old picture. */
export async function actOnLoop(q: Queryable, actor: StaffUser, orgId: string, patientRef: string, episodeRef: string, seen: number, act: LoopAct, now: Date): Promise<NextHolder | null> {
  await lockQueues(q, orgId);
  const events = await eventsOf(q, orgId, patientRef, episodeRef);
  if (!events.length) throw refuse(404, "NOT_FOUND", "There is no care loop for that episode.");
  const before = loopState(events);
  if (seen !== events.length) throw refuse(409, "CHANGED_SINCE_OPENED", "Someone did a step while you had this open. The page now shows the latest. Check it, then act.");
  if (isCalmAct(act.kind)) return calmDown(q, actor, orgId, patientRef, episodeRef, events, act, now);
  const red = act.kind === "RED_FLAG" && canCall999(before.phase);
  if (before.phase === "CLOSED" || (!red && !ALLOWED[before.phase].includes(act.kind))) throw refuse(409, "WRONG_STEP", "That is not the step the loop is waiting for.");
  if (before.calm && (act.kind === "ACK" || act.kind === "NO_ACTION")) throw refuse(409, "RECHECK_FIRST", before.calm === "COSIGN" ? "A doctor still has to answer the co-sign. Then you can close this." : "Record the recheck first. Then you can close this.");
  const [row] = await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND patient_ref=$2 AND episode_ref=$3 AND loop_step=$4 AND status NOT IN ('DONE','CANCELLED')", [orgId, patientRef, episodeRef, before.phase]);
  if (!row) throw refuse(409, "NO_TASK", "Nobody holds this step. Ask the MDT coordinator.");

  const clean = check(act, now);
  const assigned = act.kind === "ASSIGN_CHECK" || act.kind === "ASSIGN_BLOODS" ? await assignee(q, orgId, act.memberId, act.kind === "ASSIGN_CHECK" ? "CHECK" : "BLOODS", row.pathway, now) : null;
  if (red) {
    await signedInMember(q, actor, orgId);
    await close(q, { system: ALERT }, toTask(row), "CANCELLED", `999 called by ${actor.name}.`, now);
  } else {
    // The same checks as any other task: it is yours, offered to you, or its owner cannot do it now.
    await close(q, actor, await acceptTask(q, actor, orgId, row.task_id, now), "DONE", describe(clean, () => "a colleague").what, now);
  }
  await store(q, actor, orgId, patientRef, episodeRef, events.length, clean, now);

  const after = loopState([...events, { event: clean, atUtc: now.toISOString() }]);
  const { pathway: pw, signal } = signalOf(events), pathway = pw as PathwayKey;
  if (before.calm && !after.calm) for (const t of await openIn(q, orgId, patientRef, calmRef(episodeRef))) await close(q, { system: ALERT }, t, "CANCELLED", "Not needed: the patient is going to hospital.", now);
  if (after.phase === "CLOSED") { await end(q, actor, orgId, patientRef, episodeRef, pathway, after, signal, now); if (after.outcome === "WARD") await admit(q, actor, orgId, patientRef, episodeRef, pathway, events, signal, now); return null; }
  // Steps that go back to the nurse go to the nurse who last acted on this loop, if they are on duty.
  const nurse = [...events.map((e) => e.by.userId), actor.userId].reverse();
  let preferredId: string | null = assigned?.memberId ?? null;
  for (const id of nurse) { if (preferredId || !id) continue; const m = await memberOf(q, orgId, id); if (m?.roles.includes(PHASES[after.phase].roles[0])) preferredId = m.memberId; }
  const next = await openTask(q, actor, orgId, patientRef, episodeRef, pathway, after.phase, {
    urgent: after.urgent, preferredId, ...(assigned ? { role: assigned.role, why: `Chosen by ${actor.name}.` } : {}),
    ...("dueAt" in clean ? { dueAt: clean.dueAt } : "respondBy" in clean ? { dueAt: clean.respondBy } : {}),
  }, now);
  // The nurse who has just acted carries straight on. Nobody needs to accept work from themselves.
  const me = await memberOf(q, orgId, actor.userId);
  if (me && next.ownerId === me.memberId) await acceptTask(q, actor, orgId, next.taskId, now);
  const holder = next.ownerId ? await getMember(q, orgId, next.ownerId) : null;
  return { name: holder?.name ?? null, demoUserId: demoUser(signal, holder) };
}

const openIn = async (q: Queryable, orgId: string, patientRef: string, ref: string) => (await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND patient_ref=$2 AND episode_ref=$3 AND loop_step IS NOT NULL AND status NOT IN ('DONE','CANCELLED')", [orgId, patientRef, ref])).map(toTask);

/** Urgent back to Review: asked by the nurse, signed by a doctor if the patient still scores, and always followed by a recheck. */
async function calmDown(q: Queryable, actor: StaffUser, orgId: string, patientRef: string, episodeRef: string, events: Stored[], act: LoopAct, now: Date): Promise<NextHolder | null> {
  const before = loopState(events), { signal, pathway: pw } = signalOf(events), pathway = pw as PathwayKey, clean = check(act, now);
  if (clean.kind === "CALM") {
    if (!canCalm(before)) throw refuse(409, "WRONG_STEP", "Only an Urgent alert can go back to Review.");
    const why = whyNot(await signedInMember(q, actor, orgId), { role: "VIRTUAL_HUB_NURSE", pathway }, now);
    if (why) throw refuse(403, why, `You cannot do this: ${WHY[why]}.`);
    if (CALM_REASONS[clean.reason].check && !before.vitals) throw refuse(409, "CHECK_FIRST", "This reason needs a spot check that is newer than the alert.");
  } else {
    if (before.calm !== clean.kind) throw refuse(409, "WRONG_STEP", "That is not the step the alert is waiting for.");
    if (clean.kind === "COSIGN" && events.filter((e) => e.event.kind === "CALM").at(-1)?.by.userId === actor.userId) throw refuse(403, "SAME_PERSON", "Someone else has to co-sign.");
    const [t] = await openIn(q, orgId, patientRef, calmRef(episodeRef));
    if (!t) throw refuse(409, "NO_TASK", "Nobody holds this step. Ask the MDT coordinator.");
    await close(q, actor, await acceptTask(q, actor, orgId, t.taskId, now), "DONE", describe(clean, () => "").what, now);
  }
  await store(q, actor, orgId, patientRef, episodeRef, events.length, clean, now);
  const after = loopState([...events, { event: clean, atUtc: now.toISOString() }]);
  // The step that is open now carries the new level, so the queues show it too.
  if (after.urgent !== before.urgent) await q.query("UPDATE mdt_tasks SET priority=$4 WHERE org_id=$1 AND patient_ref=$2 AND episode_ref=$3 AND loop_step IS NOT NULL AND status NOT IN ('DONE','CANCELLED')", [orgId, patientRef, episodeRef, after.urgent ? "URGENT" : "ROUTINE"]);
  if (!after.calm) return null;
  const s = CALM_STEPS[after.calm], asked = clean.kind === "CALM" ? actor.userId : events.filter((e) => e.event.kind === "CALM").at(-1)?.by.userId;
  const nurse = after.calm === "RECHECK" && asked ? await memberOf(q, orgId, asked) : null;
  const t = await insertTask(q, actor, orgId, { patientRef, episodeRef: calmRef(episodeRef), pathway, title: s.task, role: s.role, priority: after.urgent ? "URGENT" : "ROUTINE", dueAt: new Date(now.getTime() + s.minutes * 60_000).toISOString() }, now, { loopStep: after.calm, preferredId: nurse?.memberId ?? null, preferredWhy: "Asked for the change to Review." });
  if (nurse && nurse.userId === actor.userId && t.ownerId === nurse.memberId) await acceptTask(q, actor, orgId, t.taskId, now);
  const holder = t.ownerId ? await getMember(q, orgId, t.ownerId) : null;
  return { name: holder?.name ?? null, demoUserId: demoUser(signal, holder) };
}

async function assignee(q: Queryable, orgId: string, memberId: string, phase: OpenPhase, pathway: PathwayKey, now: Date): Promise<{ memberId: string; role: TeamRole }> {
  const m = await getMember(q, orgId, memberId);
  const role = roleFor(m, phase);
  const blocked = role ? whyNot(m, { role, pathway }, now) : "WRONG_ROLE";
  if (blocked) throw refuse(409, blocked, `${m.name} cannot take this: ${WHY[blocked]}.`);
  return { memberId, role: role! };
}

/** Trims the text and refuses a step that is not complete. */
function check(a: LoopAct, now: Date): LoopAct {
  switch (a.kind) {
    case "DECIDE": {
      if (a.decision !== "DISMISS") return { ...a, reason: null, note: a.note.trim() };
      if (!a.reason) throw refuse(400, "REASON_NEEDED", "Choose why you are dismissing this alert.");
      return { ...a, note: DISMISS_REASONS[a.reason].note ? needNote(a.note, "This reason needs a note.") : a.note.trim() };
    }
    case "ASSIGN_CHECK":
      if (!a.devices.length) throw refuse(400, "DEVICE_NEEDED", "Choose at least one device.");
      future(a.dueAt, now); return { ...a, devices: [...new Set(a.devices)], note: a.note.trim() };
    case "ASSIGN_BLOODS": future(a.dueAt, now); return { ...a, note: a.note.trim() };
    case "CHECK": {
      const bad = problemWith(a.vitals);
      if (bad) throw refuse(400, "READINGS", bad);
      needAll(a.confirmed, CONFIRM.CHECK);
      return { ...a, deviceResults: Object.fromEntries(Object.entries(a.deviceResults).flatMap(([k, v]) => (v.trim() ? [[k, v.trim()]] : []))), note: a.note.trim() };
    }
    case "BLOODS":
      if (Object.values(a.bloods).every((v) => v === null)) throw refuse(400, "RESULTS_NEEDED", "Enter at least one result.");
      needAll(a.confirmed, CONFIRM.BLOODS); return { ...a, note: a.note.trim() };
    case "SKIP_BLOODS": return { ...a, note: needNote(a.note, "Say why bloods are not needed.") };
    case "NO_ACTION": return { ...a, note: needNote(a.note, "Say why no further action is needed.") };
    case "SBAR": future(a.respondBy, now);
      return { ...a, situation: needNote(a.situation, "Write the situation."), background: needNote(a.background, "Write the background."), assessment: needNote(a.assessment, "Write your assessment."), recommendation: needNote(a.recommendation, "Write what you would like to happen.") };
    case "GP": return { ...a, note: needNote(a.note, "Write the plan for the nurse.") };
    case "PHARMACY": needAll(a.confirmed, CONFIRM.PHARMACY); return { ...a, note: a.note.trim() };
    case "CALM": return { ...a, note: CALM_REASONS[a.reason].note ? needNote(a.note, "Write what the evidence is.") : a.note.trim() };
    case "COSIGN": return { ...a, note: a.agree ? a.note.trim() : needNote(a.note, "Say why it stays Urgent.") };
    case "RECHECK": { const bad = problemWith(a.vitals); if (bad) throw refuse(400, "READINGS", bad); return { ...a, note: a.note.trim() }; }
    case "RED_FLAG": return { ...a, note: needNote(a.note, "Say what the red flag was.") };
    case "ACK": return { ...a, note: a.note.trim() };
  }
}

/** The plan is a stay on the ward, so the patient now has a ward lead: the doctor who decided it. */
async function admit(q: Queryable, actor: StaffUser, orgId: string, patientRef: string, episodeRef: string, from: PathwayKey, events: Stored[], signal: Signal, now: Date) {
  // Already on a ward: the stay goes on, and its lead sees the alert on the patient's page.
  if ((await wardStays(q, orgId, null, now, patientRef)).length) return;
  const c = events.map((e) => e.event).find((e) => e.kind === "CHECK"), gp = events.filter((e) => e.event.kind === "GP").at(-1), lead = gp?.by.name ?? "the ward doctor";
  await admitToWard(q, actor, orgId, patientRef, episodeRef, { ward: "infection", from, lead, why: `${signal.title}${c?.kind === "CHECK" ? `. NEWS2 ${news2(c.vitals).total} at the home check` : ""}` }, now);
  const w = signal.plans.WARD?.ward, sent = events.find((e) => e.event.kind === "SBAR"), s = { patientRef, stayRef: episodeRef, ward: "infection", from } as const;
  if (gp?.event.kind === "GP") await recordPlan(q, { userId: gp.by.userId ?? "", name: lead, registration: (gp.by as { registration?: string }).registration ?? "" } as StaffUser, orgId, s, {
    where: w?.where ?? "At home", treatment: gp.event.note, monitoring: w?.monitoring ?? "The checks in the plan below", worse: w?.worse ?? "Not written yet. The ward lead adds it.", score: c?.kind === "CHECK" ? `NEWS2 ${news2(c.vitals).total}` : "",
    checks: w?.checks ?? [], criteria: w?.criteria ?? WARDS.infection.criteria.map((what) => ({ what, value: "", met: false })), ...(sent ? { referredBy: sent.by.name } : {}), acceptedBy: lead,
  }, new Date(gp.atUtc), null);
}

const ukHour = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Europe/London" });
export function dueFor(c: Pick<PlanCheck, "hours" | "at">, now: Date): string {
  let t = now.getTime() + c.hours! * 3_600_000;
  if (c.at !== undefined) { t = Math.ceil(t / 3_600_000) * 3_600_000; while (Number(ukHour.format(t)) !== c.at) t += 3_600_000; }
  return new Date(t).toISOString();
}
/** Closes the episode. Accepting a plan gives each of its checks to somebody, as an episode of its own. */
async function end(q: Queryable, actor: StaffUser, orgId: string, patientRef: string, episodeRef: string, pathway: PathwayKey, s: LoopState, signal: Signal, now: Date) {
  await q.query("INSERT INTO mdt_episode_ends (org_id, patient_ref, episode_ref, outcome, ended_by, ended_at) VALUES ($1,$2,$3,$4,$5::text::jsonb,$6)",
    [orgId, patientRef, episodeRef, `${OUTCOMES[s.outcome!].label}.`, JSON.stringify({ userId: actor.userId, name: actor.name, registration: actor.registration }), now.toISOString()]);
  await appendAudit(q, { type: "EPISODE_ENDED", orgId, actor, subject: { patientRef, episodeRef }, detail: {} });
  for (const c of signal.plans[s.outcome!]?.checks ?? []) {
    if (signal.rehab && c.what === signal.gate?.task) await startRehab(q, { system: "Episode plan" }, orgId, { patientRef, episodeRef, pathway, setup: signal.rehab, why: `${signal.plans[s.outcome!]!.title}. Sessions wait for the lead` }, now);
    else if (c.role && c.hours) await insertTask(q, { system: "Episode plan" }, orgId, { patientRef, episodeRef: `${episodeRef}-PLAN`, title: c.what, role: c.role, pathway, priority: "ROUTINE", dueAt: dueFor(c, now) }, now);
  }
}

export interface LoopMessage { atUtc: string; from: string; to: string; text: string; station: Station | null; mine: boolean }
export interface LoopView {
  episodeRef: string; signal: Signal; seen: number; phase: Phase; urgent: boolean; admitted: boolean; outcome: LoopState["outcome"];
  stations: { id: Station; state: StationState; atUtc: string | null }[];
  holder: { name: string | null; role: string; accepted: boolean; dueAtUtc: string; mine: boolean; demoUserId: string | null } | null;
  /** This person can do the step now. */
  canAct: boolean; canCall999: boolean;
  steps: { atUtc: string; by: string; what: string; detail: string }[];
  /** The whole SBAR, and the instructions for the visit, once they exist. */
  sbar: Extract<LoopAct, { kind: "SBAR" }> | null; check: Extract<LoopAct, { kind: "CHECK" }> | null; gp: Extract<LoopAct, { kind: "GP" }> | null; asked: { devices: LoopDevices; note: string };
  people: { memberId: string; name: string; role: string; onDutyUntilUtc: string }[];
  messages: LoopMessage[]; team: { memberId: string; name: string }[]; plan: LoopPlan | null;
  gate: { title: string; state: string; text: string } | null;
  rehab: RehabView | null;
  /** This nurse may ask for Review now. `cosign`: a doctor has to sign first. */
  canCalm: boolean; cosign: boolean;
  calm: { step: CalmStep; reason: string; note: string; by: string; holder: string | null; dueAtUtc: string; canAct: boolean; demoUserId: string | null } | null;
  limited: boolean;
}
type LoopDevices = Extract<LoopAct, { kind: "ASSIGN_CHECK" }>["devices"];

/** The newest loop of a patient. Visiting staff get it only for the step they hold, without the steps and messages of others. */
export async function readLoop(q: Queryable, actor: StaffUser, orgId: string, patientRef: string, limited: boolean, now: Date): Promise<LoopView | null> {
  const [first] = await q.query<Row>("SELECT episode_ref FROM mdt_loop_events WHERE org_id=$1 AND patient_ref=$2 AND n=0 ORDER BY at_utc DESC LIMIT 1", [orgId, patientRef]);
  if (!first) return null;
  const episodeRef: string = first.episode_ref;
  const events = await eventsOf(q, orgId, patientRef, episodeRef), s = loopState(events), { signal, pathway } = signalOf(events);
  const members = await listMembers(q, orgId), me = members.find((m) => m.userId === actor.userId) ?? null;
  const name = (id: string) => members.find((m) => m.memberId === id)?.name ?? "someone";
  const tasks = (await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND patient_ref=$2 AND episode_ref=$3 AND loop_step IS NOT NULL ORDER BY created_at", [orgId, patientRef, episodeRef])).map(toTask);
  const open = tasks.find((t) => t.status !== "DONE" && t.status !== "CANCELLED") ?? null;
  const owner = open?.ownerId ? members.find((m) => m.memberId === open.ownerId)! : null;
  const mine = !!me && owner?.memberId === me.memberId;
  if (limited && !mine) return null;
  const last = <K extends ActKind>(kind: K) => events.map((e) => e.event).filter((e): e is Extract<LoopAct, { kind: K }> => e.kind === kind).at(-1) ?? null;
  const asked = s.phase === "BLOODS" ? last("ASSIGN_BLOODS") : last("ASSIGN_CHECK");

  // Notes written with a step are part of the same thread as the messages.
  const nurse = events.find((e) => e.event.kind === "DECIDE")?.by.name ?? "the nurse";
  const notes = events.flatMap((e, i): LoopMessage[] => {
    const a = e.event;
    const text = a.kind === "SIGNAL" ? "" : a.kind === "SBAR" ? `SBAR recommendation: ${a.recommendation}` : a.note;
    const to = a.kind === "ASSIGN_CHECK" || a.kind === "ASSIGN_BLOODS" ? name(a.memberId) : a.kind === "SBAR" ? "the GP" : ["CHECK", "BLOODS", "GP", "PHARMACY"].includes(a.kind) ? nurse : "Everyone";
    return text ? [{ atUtc: e.atUtc, from: e.by.name, to, text, station: stationOf(loopState(events.slice(0, i)).phase), mine: e.by.userId === actor.userId }] : [];
  });
  const sent = (await q.query<Row>("SELECT * FROM mdt_loop_messages WHERE org_id=$1 AND patient_ref=$2 AND episode_ref=$3 ORDER BY seq", [orgId, patientRef, episodeRef]))
    .map((r): LoopMessage => ({ atUtc: iso(r.at_utc)!, from: r.sender.name, to: r.to_member ? name(r.to_member) : "Everyone", text: r.body, station: r.station, mine: r.sender.userId === actor.userId }));
  const settle = signal.gate && !limited ? (await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND patient_ref=$2 AND episode_ref=$3 AND title=$4 ORDER BY created_at DESC LIMIT 1", [orgId, patientRef, `${episodeRef}-PLAN`, signal.gate.task])).map(toTask)[0] : undefined;
  const rehab = limited ? null : await readRehab(q, actor, orgId, patientRef, { episodeRef, state: s, signal, check: last("CHECK") }, now);
  const gate = !signal.gate || limited || s.outcome === "DISMISSED" || s.outcome === "NO_ACTION" ? null : { title: signal.gate.title, ...(
    s.outcome === "HOSPITAL" ? { state: "Suspended", text: "In hospital" }
    : rehab?.decision ? { state: "Decided", text: `${rehab.decision.text}. ${rehab.decision.by}` }
    : rehab && s.phase === "CLOSED" ? { state: "On hold", text: `Waiting for ${rehab.holder?.name ?? "the pathway lead"} to decide` }
    : settle?.status === "DONE" ? { state: "Decided", text: settle.closingNote! }
    : settle ? { state: "On hold", text: `Waiting for ${settle.ownerId ? name(settle.ownerId) : "the pathway lead"} to decide` }
    : { state: "At risk", text: "Alert open. Decided once there is a plan" }) };

  const ask = last("CALM"), side = s.calm && !limited ? (await openIn(q, orgId, patientRef, calmRef(episodeRef)))[0] : undefined, signer = side?.ownerId ? members.find((m) => m.memberId === side.ownerId)! : null;
  const askedBy = events.filter((e) => e.event.kind === "CALM").at(-1)?.by;
  const calm: LoopView["calm"] = side && ask ? {
    step: s.calm!, reason: CALM_REASONS[ask.reason].label, note: ask.note, by: askedBy!.name, holder: signer?.name ?? null, dueAtUtc: side.dueAtUtc, demoUserId: demoUser(signal, signer),
    canAct: !!me && !whyNot(me, side, now) && (signer?.memberId === me.memberId || !signer || !!whyNot(signer, side, now)) && (s.calm !== "COSIGN" || askedBy!.userId !== actor.userId),
  } : null;

  const messages = [...notes, ...sent].sort((a, b) => a.atUtc.localeCompare(b.atUtc)).filter((m) => !limited || m.mine || m.to === "Everyone" || m.to === me!.name);

  const pick: OpenPhase | null = s.phase === "ASSIGN_CHECK" ? "CHECK" : s.phase === "DECIDE_BLOODS" ? "BLOODS" : null;
  const people = !pick || limited ? [] : members.flatMap((m) => { const role = roleFor(m, pick); return role && !whyNot(m, { role, pathway: pathway as PathwayKey }, now) ? [{ memberId: m.memberId, name: m.name, role: roleInfo(role).label, onDutyUntilUtc: m.onDutyUntilUtc! }] : []; })
    .sort((a, b) => PHASES[pick].roles.findIndex((r) => roleInfo(r).label === a.role) - PHASES[pick].roles.findIndex((r) => roleInfo(r).label === b.role));
  const team = [...new Set([...tasks.flatMap((t) => t.ownerId ?? []), ...events.flatMap((e) => members.find((m) => m.userId && m.userId === e.by.userId)?.memberId ?? [])])].map((id) => ({ memberId: id, name: name(id) }));
  return {
    episodeRef, seen: events.length, phase: s.phase, urgent: s.urgent, admitted: s.admitted, outcome: s.outcome, limited,
    signal: limited ? { ...signal, background: "", plans: {}, gate: null, rehab: undefined } : signal,
    stations: STATION_IDS.map((id) => ({ id, state: stationState(s, id), atUtc: s.done[id] ?? null })),
    holder: open && { name: owner?.name ?? null, role: roleInfo(open.role).label, accepted: open.status === "ACCEPTED", dueAtUtc: open.dueAtUtc, mine, demoUserId: demoUser(signal, owner) },
    canAct: !!open && !!me && !whyNot(me, open, now) && (mine || (!limited && (!owner || !!whyNot(owner, open, now)))),
    canCall999: !limited && !!me && canCall999(s.phase),
    steps: limited ? [] : events.slice(1).map((e) => ({ atUtc: e.atUtc, by: e.by.name, ...describe(e.event, name) })),
    sbar: limited ? null : last("SBAR"), check: limited ? null : last("CHECK"), gp: limited ? null : last("GP"), asked: { devices: s.phase === "CHECK" ? last("ASSIGN_CHECK")?.devices ?? [] : [], note: asked?.note ?? "" },
    people, messages, team, plan: limited || !s.outcome ? null : signal.plans[s.outcome] ?? null, gate, rehab, calm,
    canCalm: !limited && canCalm(s) && !!me && !whyNot(me, { role: "VIRTUAL_HUB_NURSE", pathway: pathway as PathwayKey }, now), cosign: !!s.vitals && stillUnwell(s.vitals),
  };
}

/** A message to the people on the episode. Kept as sent. Visiting staff can write while they hold a step of it. */
export async function sendLoopMessage(q: Queryable, actor: StaffUser, orgId: string, patientRef: string, episodeRef: string, toMemberId: string | null, body: string, limited: boolean, now: Date): Promise<void> {
  if (!limited) await signedInMember(q, actor, orgId);
  const view = await readLoop(q, actor, orgId, patientRef, limited, now);
  if (!view || view.episodeRef !== episodeRef) throw refuse(404, "NOT_FOUND", "There is no open care loop for that episode.");
  if (toMemberId) await getMember(q, orgId, toMemberId);
  const text = needNote(body, "Write a message first.");
  await q.query("INSERT INTO mdt_loop_messages (org_id, patient_ref, episode_ref, station, sender, to_member, body, at_utc) VALUES ($1,$2,$3,$4,$5::text::jsonb,$6,$7,$8)",
    [orgId, patientRef, episodeRef, stationOf(view.phase), JSON.stringify({ userId: actor.userId, name: actor.name }), toMemberId, text, now.toISOString()]);
  await appendAudit(q, { type: "CARE_LOOP_MESSAGE", orgId, actor, subject: { patientRef, episodeRef }, detail: { to: toMemberId } });
}
