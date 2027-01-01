/** Bookings and the week. A booking is its stored steps; what it holds is checked when it is made and when it is moved. */
import { ACCEPT } from "./caseload.js";
import { randomUUID } from "node:crypto";
import { appendAudit, permissionsOf, requirePermission, type Queryable, type StaffUser } from "@vtx/governance";
import { BOOKING_KINDS, bookingState, KIT, MINUTES, PLACES, SESSION_CONFIRM, type Booked, type BookingAct, type BookingEvent, type BookingKind, type BookingState, type Kit, type Slot, type Week, type WeekItem } from "./bookings-model.js";
import { readLoop } from "./loop.js";
import { addDays, ukInstant } from "./meeting-model.js";
import type { PatientCard } from "./patient-card.js";
import { ukDate } from "./readiness.js";
import { cautions, READINESS_RANGES, sessionState, type RehabSetup, type RehabState } from "./rehab-model.js";
import { PATHWAYS, type PathwayKey } from "./roles.js";
import { whyNot, type TeamMember } from "./routing.js";
import { acceptTask, completeTask, insertTask, lockQueues, needNote, toTask, WHY, type System, type Task } from "./tasks.js";
import { getMember, iso, listMembers, memberOf, refuse } from "./team.js";

type Row = Record<string, any>;
/** The sessions that go with a patient's newest alert, and what the alert and the lead have done to them so far. */
interface Course { state: RehabState; setup: RehabSetup }
interface Stored extends BookingState { id: string; seen: number; task: Task | null }
const MIN = 60_000, DAYS = 7;
const isPathway = (x: unknown): x is PathwayKey => typeof x === "string" && x in PATHWAYS;

/** A booking for a task follows the task: its owner does it, and it is over when the task is. */
function withTask(s: BookingState, t: Task | null): BookingState {
  if (!t) return s;
  const out = { ...s, memberId: t.ownerId ?? s.memberId };
  return s.status !== "PLANNED" ? out : t.status === "DONE" || t.status === "CANCELLED" ? { ...out, status: t.status, note: t.closingNote ?? "" } : out;
}
async function bookings(q: Queryable, orgId: string): Promise<Stored[]> {
  const all = new Map<string, BookingEvent[]>();
  for (const r of await q.query<Row>("SELECT booking_id, event FROM mdt_booking_events WHERE org_id=$1 ORDER BY booking_id, n", [orgId])) all.set(r.booking_id, [...(all.get(r.booking_id) ?? []), r.event]);
  const states = [...all].map(([id, es]) => ({ id, seen: es.length, s: bookingState(es) }));
  const tasks = new Map((await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND task_id = ANY($2::text[])", [orgId, states.flatMap((x) => x.s.taskId ?? [])])).map((r) => [r.task_id as string, toTask(r)]));
  return states.map(({ id, seen, s }) => { const task = s.taskId ? tasks.get(s.taskId) ?? null : null; return { id, seen, task, ...withTask(s, task) }; });
}
async function store(q: Queryable, actor: StaffUser | System, orgId: string, id: string, patientRef: string, n: number, event: BookingEvent, now: Date) {
  const by = "system" in actor ? { name: actor.system } : { userId: actor.userId, name: actor.name, registration: actor.registration };
  await q.query("INSERT INTO mdt_booking_events (org_id, booking_id, n, patient_ref, event, done_by, at_utc) VALUES ($1,$2,$3,$4,$5::text::jsonb,$6::text::jsonb,$7)", [orgId, id, n, patientRef, JSON.stringify(event), JSON.stringify(by), now.toISOString()]);
  await appendAudit(q, { type: `BOOKING_${event.kind}`, orgId, actor, subject: { patientRef }, detail: { bookingId: id, n } });
}

/** A rehab decision can stop a session that is already booked. */
function holdOf(r: Course | null | undefined): string | null {
  if (!r || r.state.phase === "CLOSED") return null;
  if (r.state.phase === "SUSPENDED") return "The patient is in hospital. All sessions are suspended";
  if (r.state.phase === "WAITING") return "An alert is still open for this patient, and the sessions wait for it";
  if (r.state.phase === "DECIDE") return "On hold until the pathway lead decides";
  return r.state.decision === "PAUSE" ? "The pathway lead paused the sessions until the restart criteria are met" : null;
}
async function rehabs(q: Queryable, actor: StaffUser, orgId: string, now: Date): Promise<Map<string, Course>> {
  const out = new Map<string, Course>();
  for (const { patient_ref: ref } of await q.query<Row>("SELECT DISTINCT patient_ref FROM mdt_loop_events WHERE org_id=$1 AND n=0", [orgId])) { 
    const v = (await readLoop(q, actor, orgId, ref, false, now))!, setup = v.rehab?.setup ?? v.signal.rehab;
    // No rehab decision yet: the sessions wait for the alert, and go on when it was dismissed.
    if (setup) out.set(ref, { setup, state: v.rehab?.state ?? { phase: v.phase === "CLOSED" ? "CLOSED" : "WAITING", decision: null, met: [], done: {}, session: null } });
  }
  return out;
}

interface Held { id: string; memberIds: string[]; patientRef: string | null; from: number; to: number; kit: Kit[]; room: boolean; label: string }
/** Everything that holds somebody's time: bookings, the sessions of rehab decisions and MDT meetings. */
function heldBy(all: Stored[], rehab: Map<string, Course>, meetings: Row[], members: TeamMember[], now: Date): Held[] {
  return [
    ...all.filter((b) => b.status === "PLANNED").map((b): Held => ({ id: b.id, memberIds: [b.memberId], patientRef: b.patientRef, from: Date.parse(b.startsAt), to: Date.parse(b.startsAt) + b.minutes * MIN, kit: b.kit, room: PLACES[b.place].one, label: b.what })),
    ...[...rehab].flatMap(([patientRef, r]) => r.setup.sessions.flatMap((s): Held[] => sessionState(s, r.state, r.setup.sessions, now).tone === "bad" ? [] : [{
      id: `${patientRef} ${s.atUtc}`, memberIds: members.filter((m) => s.who.startsWith(m.name)).map((m) => m.memberId), patientRef, from: Date.parse(s.atUtc), to: Date.parse(s.atUtc) + (s.kind === "DEVICE" ? 60 : 45) * MIN, kit: s.kind === "DEVICE" ? ["RECOVERIX"] : [], room: false, label: s.what }])),
    ...meetings.map((m): Held => ({ id: m.meeting_id, memberIds: [...new Set([m.chair_id, ...m.attending.map((a: { memberId: string }) => a.memberId)])], patientRef: null, from: Date.parse(iso(m.starts_at)!), to: Date.parse(iso(m.ends_at)!), kit: [], room: false, label: `${isPathway(m.pathway) ? PATHWAYS[m.pathway] : m.pathway} MDT` })),
  ];
}
const clock = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
const meetingRows = (q: Queryable, orgId: string) => q.query<Row>("SELECT * FROM mdt_meetings WHERE org_id=$1", [orgId]);

/** Refuses a time at which the person, the patient, the room or the equipment is already taken. */
async function needFree(q: Queryable, actor: StaffUser, orgId: string, b: Pick<Booked, "patientRef" | "place" | "kit"> & Slot, person: TeamMember, skip: string | null, now: Date) {
  const from = Date.parse(b.startsAt), to = from + b.minutes * MIN;
  if (!(from > now.getTime())) throw refuse(400, "BAD_DATE", "The start time must be in the future.");
  const over = heldBy(await bookings(q, orgId), await rehabs(q, actor, orgId, now), await meetingRows(q, orgId), await listMembers(q, orgId), now).filter((h) => h.id !== skip && h.from < to && h.to > from);
  const when = (h: Held) => `${clock.format(h.from)} to ${clock.format(h.to).slice(-5)}`;
  const mine = over.find((h) => h.memberIds.includes(person.memberId));
  if (mine) throw refuse(409, "PERSON_BUSY", `${person.name} is already booked ${when(mine)}: ${mine.label}.`);
  const theirs = over.find((h) => h.patientRef === b.patientRef);
  if (theirs) throw refuse(409, "PATIENT_BUSY", `The patient already has something ${when(theirs)}: ${theirs.label}.`);
  const room = PLACES[b.place].one && over.find((h) => h.room);
  if (room) throw refuse(409, "ROOM_TAKEN", `The ${PLACES[b.place].label.toLowerCase()} is taken ${when(room)}.`);
  for (const k of b.kit) { const used = over.filter((h) => h.kit.includes(k)); if (used.length >= KIT[k].units) throw refuse(409, "KIT_TAKEN", `${KIT[k].units > 1 ? `All ${KIT[k].units} of ${KIT[k].label} are` : `The ${KIT[k].label} is`} in use ${when(used[0]!)}.`); }
}
/** They need not be on duty now: the booking is for later. */
function needPerson(m: TeamMember, type: BookingKind, pathway: PathwayKey, now: Date) {
  const roles = BOOKING_KINDS[type].roles, role = roles.find((r) => m.roles.includes(r)) ?? roles[0], why = whyNot(m, { role, pathway }, now);
  if (why && why !== "OFF_DUTY") throw refuse(409, why, `${m.name} cannot do this: ${WHY[why]}.`);
}
const needMinutes = (n: number) => { if (!(Number.isInteger(n) && n >= MINUTES.min && n <= MINUTES.max)) throw refuse(400, "MINUTES", `A booking lasts ${MINUTES.min} to ${MINUTES.max} minutes.`); };

export type BookInput = Omit<Booked, "kind">;
export async function makeBooking(q: Queryable, actor: StaffUser, orgId: string, input: BookInput, now: Date): Promise<{ id: string }> {
  requirePermission(actor, "task:work");
  await lockQueues(q, orgId);
  let b: BookInput = { ...input, what: input.what.trim(), startsAt: new Date(input.startsAt).toISOString() };
  if (b.taskId) {
    const [r] = await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND task_id=$2 AND status IN ('OFFERED','ACCEPTED')", [orgId, b.taskId]);
    if (!r) throw refuse(409, "TASK_CLOSED", "This task is closed, or nobody has it yet.");
    if ((await bookings(q, orgId)).some((x) => x.taskId === b.taskId && x.status === "PLANNED")) throw refuse(409, "BOOKED", "This task already has a time. Move that booking instead.");
    const t = toTask(r);
    b = { ...b, type: "VISIT", patientRef: t.patientRef, pathway: t.pathway, what: t.title, memberId: t.ownerId! };
  } else {
    const [p] = await q.query<Row>("SELECT card FROM mdt_patients WHERE org_id=$1 AND patient_ref=$2 ORDER BY version DESC LIMIT 1", [orgId, b.patientRef]);
    if (!p) throw refuse(404, "NOT_FOUND", "There is no patient with that reference.");
    if (!(p.card as PatientCard).pathways.some((x) => x.pathway === b.pathway)) throw refuse(409, "NOT_ON_PATHWAY", "The patient is not on that pathway.");
  }
  if (!isPathway(b.pathway)) throw refuse(400, "PATHWAY", "Choose a pathway.");
  if (!b.what) throw refuse(400, "WHAT", "Say what the visit is for.");
  needMinutes(b.minutes);
  b.kit = [...new Set<Kit>([...b.kit, ...(b.type === "RECOVERIX" ? ["RECOVERIX" as const] : [])])];
  const m = await getMember(q, orgId, b.memberId);
  if (!b.taskId) needPerson(m, b.type, b.pathway, now);
  await needFree(q, actor, orgId, b, m, null, now);
  const id = `bk-${randomUUID()}`;
  await store(q, actor, orgId, id, b.patientRef, 0, { kind: "BOOKED", ...b }, now);
  return { id };
}

/** Two working days: a Friday session is read by Tuesday. */
function workingDays(now: Date, n: number): Date {
  let d = ukDate(now);
  for (let i = 0; i < n;) { d = addDays(d, 1); if (![0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay())) i++; }
  return ukInstant(d, "17:00");
}

export async function actOnBooking(q: Queryable, actor: StaffUser, orgId: string, id: string, seen: number, act: BookingAct, now: Date): Promise<void> {
  requirePermission(actor, act.kind === "MOVE" || act.kind === "CANCEL" ? "task:work" : "task:own");
  await lockQueues(q, orgId);
  const me = await memberOf(q, orgId, actor.userId), b = (await bookings(q, orgId)).find((x) => x.id === id);
  if (!b || (!permissionsOf(actor).includes("task:work") && b.memberId !== me?.memberId)) throw refuse(404, "NOT_FOUND", "There is no such booking.");
  if (b.seen !== seen || b.status !== "PLANNED") throw refuse(409, "CHANGED_SINCE_OPENED", "Someone changed this booking while you had it open. Check it, then act.");
  const put = (e: BookingEvent) => store(q, actor, orgId, id, b.patientRef, b.seen, e, now);
  if (act.kind === "CANCEL") return put({ ...act, why: needNote(act.why, "Say why it is cancelled.") });
  if (act.kind === "MOVE") {
    needMinutes(act.minutes);
    const startsAt = new Date(act.startsAt).toISOString(), m = await getMember(q, orgId, act.memberId);
    if (b.taskId && m.memberId !== b.memberId) throw refuse(409, "TASK_OWNER", "This visit goes with its task. Ask the MDT coordinator to give the task to someone else.");
    if (!b.taskId) needPerson(m, b.type, b.pathway as PathwayKey, now);
    await needFree(q, actor, orgId, { ...b, memberId: m.memberId, startsAt, minutes: act.minutes }, m, id, now);
    return put({ ...act, startsAt, why: needNote(act.why, "Say why it is moved.") });
  }
  if (!me || me.memberId !== b.memberId) throw refuse(403, "NOT_YOURS", "Only the person who was booked can record this.");
  if (ukDate(new Date(b.startsAt)) > ukDate(now)) throw refuse(409, "TOO_EARLY", "You can record this on the day of the visit.");
  if (b.type === "RECOVERIX" ? act.kind !== "SESSION" : act.kind !== "DONE") throw refuse(409, "WRONG_STEP", "That is not how this booking is finished.");
  if (act.kind === "DONE") {
    const note = needNote(act.note, "Say what was done.");
    // The task asks for the same note, so it is finished in the same step.
    if (b.task) { if (b.task.status !== "ACCEPTED") await acceptTask(q, actor, orgId, b.task.taskId, now); await completeTask(q, actor, orgId, b.task.taskId, note, now); }
    return put({ kind: "DONE", note });
  }
  const rehab = (await rehabs(q, actor, orgId, now)).get(b.patientRef), hold = holdOf(rehab), defer = act.decision === "DEFER", look = cautions(act);
  for (const [k, [low, high]] of Object.entries(READINESS_RANGES) as [keyof typeof READINESS_RANGES, readonly [number, number]][]) if (!(act[k] >= low && act[k] <= high)) throw refuse(400, "READINGS", `Check the readings: ${k} must be between ${low} and ${high}.`);
  if (act.diastolic >= act.systolic) throw refuse(400, "READINGS", "Check the blood pressure: the first number must be the higher one.");
  if (defer) needNote(act.note, "Say why the session is deferred.");
  else {
    if (hold) throw refuse(409, "ON_HOLD", `${hold}. Defer the session and tell the patient.`);
    if (act.decision === "PROCEED" && rehab?.state.phase !== "CLOSED" && rehab?.state.decision === "MODIFY") throw refuse(409, "LEAD_SAID_MODIFY", "The lead asked for a modified session. Modify it or defer it.");
    if (!SESSION_CONFIRM.every((c) => act.confirmed.includes(c))) throw refuse(400, "CONFIRM_FIRST", "Confirm every check in the list first.");
    if (act.minutes === null || !(act.minutes > 0 && act.minutes <= MINUTES.max)) throw refuse(400, "MINUTES", "Enter how many minutes the session lasted.");
    if (act.accuracy !== null && !(act.accuracy >= 0 && act.accuracy <= 100)) throw refuse(400, "ACCURACY", "Accuracy is a percentage from 0 to 100.");
    if (look.length) needNote(act.note, "One of the readings needs a second look. Say why the session went ahead, or defer it.");
  }
  const clean = { ...act, minutes: defer ? null : act.minutes, accuracy: defer ? null : act.accuracy, note: act.note.trim() };
  await put(clean);
  // The report goes to somebody, not into a folder.
  await insertTask(q, actor, orgId, { patientRef: b.patientRef, episodeRef: `${id}-REPORT`, pathway: b.pathway as PathwayKey, title: `${defer ? "Session deferred, decide about the next one" : "Read the session report"}: ${b.what}`, role: "PATHWAY_LEAD", priority: "ROUTINE", dueAt: workingDays(now, 2).toISOString() }, now);
}

/** Visiting staff may open a patient's details on the day they visit. */
export async function visitsToday(q: Queryable, orgId: string, memberId: string, patientRef: string, now: Date): Promise<boolean> {
  return (await bookings(q, orgId)).some((b) => b.memberId === memberId && b.patientRef === patientRef && b.status === "PLANNED" && ukDate(new Date(b.startsAt)) === ukDate(now));
}

const WHO_VISITS = [...new Set(Object.values(BOOKING_KINDS).flatMap((k) => k.roles as readonly string[]))];
/** Seven days from `from`. With a patient: what is still to come for them, and what was finished in the last 14 days. Visiting staff see only their own. */
export async function readWeek(q: Queryable, actor: StaffUser, orgId: string, want: { from?: string; patientRef?: string }, now: Date): Promise<Week> {
  requirePermission(actor, "task:own");
  const canBook = permissionsOf(actor).includes("task:work"), me = await memberOf(q, orgId, actor.userId), members = await listMembers(q, orgId), today = ukDate(now), from = want.from ?? today;
  const [all, rehab, meetings] = [await bookings(q, orgId), canBook ? await rehabs(q, actor, orgId, now) : new Map<string, Course>(), canBook ? await meetingRows(q, orgId) : []];
  const cards = new Map((await q.query<Row>("SELECT DISTINCT ON (patient_ref) patient_ref, card FROM mdt_patients WHERE org_id=$1 ORDER BY patient_ref, version DESC", [orgId])).map((r) => [r.patient_ref as string, r.card as PatientCard]));
  const name = (ref: string) => cards.get(ref)?.name ?? ref, person = (id: string | null) => members.find((m) => m.memberId === id)?.name ?? "Nobody";
  const held = heldBy(all, rehab, meetings, members, now);
  const clash = (id: string, memberId: string | null) => { const h = held.find((x) => x.id === id), o = h && memberId ? held.find((x) => x.id !== id && x.memberIds.includes(memberId) && x.from < h.to && x.to > h.from) : null; return o ? `${person(memberId)} also has: ${o.label}, ${clock.format(o.from)}` : null; };
  const status = (b: Stored): WeekItem["status"] => {
    if (b.status === "DONE") return { text: "✓ Done", tone: "ok" };
    if (b.status === "DEFERRED") return { text: "! Deferred", tone: "warn" };
    if (b.status === "CANCELLED") return { text: "Cancelled", tone: "plain" };
    if (b.type === "RECOVERIX" && holdOf(rehab.get(b.patientRef))) return { text: "! On hold", tone: "warn" };
    if (Date.parse(b.startsAt) + b.minutes * MIN <= now.getTime()) return { text: "! Not recorded yet", tone: "warn" };
    return b.task && b.startsAt > b.task.dueAtUtc ? { text: "! After the due time", tone: "warn" } : { text: "Planned", tone: "plain" };
  };
  const items: WeekItem[] = [
    ...all.map((b): WeekItem => ({ id: b.id, source: "BOOKING", type: b.type, seen: b.seen, taskId: b.taskId, onPage: !!b.task?.loopStep, memberId: b.memberId, person: person(b.memberId), patientRef: b.patientRef, name: name(b.patientRef), what: b.what, startsAtUtc: b.startsAt, endsAtUtc: new Date(Date.parse(b.startsAt) + b.minutes * MIN).toISOString(),
      place: PLACES[b.place].label, address: b.place === "HOME" ? cards.get(b.patientRef)?.address ?? "" : "", kit: b.kit.map((k) => KIT[k].label), status: status(b), note: b.note, open: b.status === "PLANNED", mine: b.memberId === me?.memberId, hold: b.type === "RECOVERIX" ? holdOf(rehab.get(b.patientRef)) : null, clash: b.status === "PLANNED" ? clash(b.id, b.memberId) : null })),
    ...[...rehab].flatMap(([ref, r]) => r.setup.sessions.map((s): WeekItem => { const st = sessionState(s, r.state, r.setup.sessions, now), m = members.find((x) => s.who.startsWith(x.name)), id = `${ref} ${s.atUtc}`; return {
      id, source: "REHAB", type: null, seen: 0, taskId: null, onPage: true, memberId: m?.memberId ?? null, person: m?.name ?? s.who.split(",")[0]!, patientRef: ref, name: name(ref), what: s.what, startsAtUtc: s.atUtc, endsAtUtc: new Date(Date.parse(s.atUtc) + (s.kind === "DEVICE" ? 60 : 45) * MIN).toISOString(),
      place: PLACES.HOME.label, address: cards.get(ref)?.address ?? "", kit: s.kind === "DEVICE" ? [KIT.RECOVERIX.label] : [], status: { ...st, text: st.tone === "warn" || st.tone === "bad" ? `! ${st.text}` : st.text }, note: "", open: st.tone !== "bad" && st.text !== "Done", mine: !!m && m.memberId === me?.memberId, hold: null, clash: clash(id, m?.memberId ?? null) }; })),
    ...meetings.flatMap((m) => held.find((h) => h.id === m.meeting_id)!.memberIds.map((id): WeekItem => ({ id: `${m.meeting_id} ${id}`, source: "MEETING", type: null, seen: 0, taskId: null, onPage: false, memberId: id, person: person(id), patientRef: null, name: held.find((h) => h.id === m.meeting_id)!.label, what: `MDT meeting, chaired by ${person(m.chair_id)}`,
      startsAtUtc: iso(m.starts_at)!, endsAtUtc: iso(m.ends_at)!, place: m.place, address: "", kit: [], status: { text: "Planned", tone: "plain" }, note: "", open: true, mine: id === me?.memberId, hold: null, clash: clash(m.meeting_id, id) }))),
  ];
  const last = addDays(from, DAYS - 1), day = (i: WeekItem) => ukDate(new Date(i.startsAtUtc));
  const shown = items.filter((i) => (canBook || i.mine) && (want.patientRef ? i.patientRef === want.patientRef && (i.open ? i.source === "BOOKING" || day(i) >= today : i.source === "BOOKING" && day(i) >= addDays(today, -14)) : day(i) >= from && day(i) <= last)).sort((a, b) => a.startsAtUtc.localeCompare(b.startsAtUtc) || a.person.localeCompare(b.person));
  const booked = new Set(all.filter((b) => b.status === "PLANNED").map((b) => b.taskId));
  const open = (await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND status IN ('OFFERED','ACCEPTED') AND role = ANY($2::text[]) AND (loop_step IS NULL OR loop_step IN ('CHECK','BLOODS')) ORDER BY due_at", [orgId, WHO_VISITS])).map(toTask).filter((t) => !booked.has(t.taskId) && (canBook || t.ownerId === me?.memberId));
  return {
    from, days: Array.from({ length: DAYS }, (_, i) => addDays(from, i)), today, canBook, myMemberId: me?.memberId ?? null, items: shown,
    people: canBook ? members.filter((m) => m.active && m.userId).map((m) => ({ memberId: m.memberId, name: m.name, pathways: m.pathways, kinds: (Object.keys(BOOKING_KINDS) as BookingKind[]).filter((k) => m.roles.some((r) => (BOOKING_KINDS[k].roles as readonly string[]).includes(r))) })) : [],
    unbooked: want.patientRef ? [] : open.filter((t) => !t.title.startsWith(ACCEPT)).map((t) => ({ taskId: t.taskId, title: t.title, patientRef: t.patientRef, name: name(t.patientRef), ownerId: t.ownerId!, owner: person(t.ownerId), dueAtUtc: t.dueAtUtc })),
  };
}
