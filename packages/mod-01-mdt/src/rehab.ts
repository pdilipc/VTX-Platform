/** The rehab decision loop, server side. Like the care loop: stored steps, each done by the person who holds the task for it. */
import { appendAudit, type Queryable, type StaffUser } from "@vtx/governance";
import { vitalLine, type LoopState, type Signal, type Vitals } from "./loop-model.js";
import { cautions, describeRehab, READINESS_RANGES, REHAB_CONFIRM, REHAB_DECISIONS, REHAB_PHASES, REHAB_STATION_IDS, rehabState, rehabStationState, type RehabAct, type RehabDecision, type RehabEvent, type RehabOpenPhase, type RehabPhase, type RehabSetup, type RehabStation, type RehabState } from "./rehab-model.js";
import { roleInfo, type PathwayKey } from "./roles.js";
import { whyNot } from "./routing.js";
import { acceptTask, close, insertTask, lockQueues, needNote, toTask, type System } from "./tasks.js";
import { getMember, iso, listMembers, memberOf, refuse } from "./team.js";

type Row = Record<string, any>;
interface Stored { event: RehabEvent; by: { name: string; userId?: string }; atUtc: string }
type Opened = Extract<RehabEvent, { kind: "OPENED" }>;
const HOUR = 3_600_000;
export const rehabRef = (episodeRef: string) => `${episodeRef}-REHAB`;

const eventsOf = async (q: Queryable, orgId: string, patientRef: string, ref: string): Promise<Stored[]> =>
  (await q.query<Row>("SELECT * FROM mdt_rehab_events WHERE org_id=$1 AND patient_ref=$2 AND episode_ref=$3 ORDER BY n", [orgId, patientRef, ref])).map((r) => ({ event: r.event, by: r.done_by, atUtc: iso(r.at_utc)! }));

async function store(q: Queryable, actor: StaffUser | System, orgId: string, patientRef: string, ref: string, n: number, event: RehabEvent, now: Date) {
  const by = "system" in actor ? { name: actor.system } : { userId: actor.userId, name: actor.name, registration: actor.registration };
  await q.query("INSERT INTO mdt_rehab_events (org_id, patient_ref, episode_ref, n, event, done_by, at_utc) VALUES ($1,$2,$3,$4,$5::text::jsonb,$6::text::jsonb,$7)", [orgId, patientRef, ref, n, JSON.stringify(event), JSON.stringify(by), now.toISOString()]);
  await appendAudit(q, { type: "REHAB_LOOP_STEP", orgId, actor, subject: { patientRef, episodeRef: ref }, detail: { n, step: event.kind } });
}
async function endIt(q: Queryable, actor: StaffUser | System, orgId: string, patientRef: string, ref: string, outcome: string, now: Date) {
  await q.query("INSERT INTO mdt_episode_ends (org_id, patient_ref, episode_ref, outcome, ended_by, ended_at) VALUES ($1,$2,$3,$4,$5::text::jsonb,$6)", [orgId, patientRef, ref, outcome, JSON.stringify("system" in actor ? { name: actor.system } : { userId: actor.userId, name: actor.name }), now.toISOString()]);
  await appendAudit(q, { type: "EPISODE_ENDED", orgId, actor, subject: { patientRef, episodeRef: ref }, detail: {} });
}

const nextSession = (setup: RehabSetup, now: Date) => setup.sessions.map((s) => new Date(s.atUtc).getTime()).filter((t) => t > now.getTime()).sort((a, b) => a - b)[0] ?? null;
function dueAt(phase: RehabOpenPhase, setup: RehabSetup, now: Date): Date {
  const session = nextSession(setup, now), soonest = now.getTime() + HOUR / 2;
  if (phase === "RESTART") return new Date(now.getTime() + 24 * HOUR);
  if (phase === "READINESS") return new Date(Math.max(soonest, (session ?? now.getTime() + 24 * HOUR) - 5 * 60_000));
  if (phase === "REPORT") return new Date(now.getTime() + 2 * HOUR);
  // Before the next session, and never later than today's working pace.
  return new Date(Math.max(soonest, Math.min(now.getTime() + 2 * HOUR, (session ?? Infinity) - HOUR / 4)));
}
async function openTask(q: Queryable, actor: StaffUser | System, orgId: string, patientRef: string, ref: string, pathway: PathwayKey, phase: RehabOpenPhase, setup: RehabSetup, preferredId: string | null, now: Date) {
  const p = REHAB_PHASES[phase];
  return insertTask(q, actor, orgId, { patientRef, episodeRef: ref, pathway, title: p.task, role: p.roles[0], priority: "ROUTINE", dueAt: dueAt(phase, setup, now).toISOString() }, now, { loopStep: `REHAB_${phase}`, preferredId, preferredWhy: "Has had this rehab decision so far." });
}

/** The alert has a plan, so therapy waits for the pathway lead. */
export async function startRehab(q: Queryable, actor: StaffUser | System, orgId: string, input: { patientRef: string; episodeRef: string; pathway: PathwayKey; setup: RehabSetup; why: string }, now: Date): Promise<void> {
  const ref = rehabRef(input.episodeRef);
  await store(q, actor, orgId, input.patientRef, ref, 0, { kind: "OPENED", setup: input.setup, pathway: input.pathway, why: input.why }, now);
  await openTask(q, actor, orgId, input.patientRef, ref, input.pathway, "DECIDE", input.setup, null, now);
}

/** Ends the rehab loops of a made-up example that is being started again. */
export async function stopRehab(q: Queryable, actor: System, orgId: string, patientRef: string, now: Date): Promise<void> {
  const open = await q.query<Row>("SELECT episode_ref, count(*)::int AS n FROM mdt_rehab_events r WHERE org_id=$1 AND patient_ref=$2 AND NOT EXISTS (SELECT 1 FROM mdt_episode_ends e WHERE e.org_id=r.org_id AND e.patient_ref=r.patient_ref AND e.episode_ref=r.episode_ref) GROUP BY episode_ref", [orgId, patientRef]);
  for (const r of open) {
    await store(q, actor, orgId, patientRef, r.episode_ref, r.n, { kind: "STOPPED" }, now);
    await endIt(q, actor, orgId, patientRef, r.episode_ref, "Stopped part way. The example was started again.", now);
  }
  // Also the "read the report" task of one that finished.
  for (const t of await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND patient_ref=$2 AND episode_ref LIKE '%-REHAB' AND status NOT IN ('DONE','CANCELLED')", [orgId, patientRef])) await close(q, actor, toTask(t), "CANCELLED", "The example was started again.", now);
}

function check(a: RehabAct, decided: RehabDecision | null, setup: RehabSetup): RehabAct {
  const all = (given: string[], asked: readonly string[]) => { if (!asked.every((x) => given.includes(x))) throw refuse(400, "CONFIRM_FIRST", "Confirm every check in the list first."); };
  switch (a.kind) {
    case "DECIDE": return { ...a, note: needNote(a.note, "Write the reason, for the team and the record.") };
    case "CONFIRM": { const asked = REHAB_CONFIRM.CONFIRM[decided!]; all(a.confirmed, asked); return { ...a, confirmed: [...asked], note: a.note.trim() }; }
    case "RESTART": return { ...a, met: setup.criteria.filter((c) => a.met.includes(c)), note: a.note.trim() };
    case "READINESS": {
      for (const [k, [low, high]] of Object.entries(READINESS_RANGES) as [keyof typeof READINESS_RANGES, readonly [number, number]][]) if (!(a[k] >= low && a[k] <= high)) throw refuse(400, "READINGS", `Check the readings: ${k} must be between ${low} and ${high}.`);
      if (a.diastolic >= a.systolic) throw refuse(400, "READINGS", "Check the blood pressure: the first number must be the higher one.");
      if (a.decision === "DEFER") return { ...a, note: needNote(a.note, "Say why the session is deferred.") };
      all(a.confirmed, REHAB_CONFIRM.READINESS);
      if (a.decision === "PROCEED" && decided === "MODIFY") throw refuse(409, "LEAD_SAID_MODIFY", "The lead asked for a modified session. Modify it or defer it.");
      return { ...a, note: cautions(a).length ? needNote(a.note, "One of the readings needs a second look. Say why the session goes ahead, or defer it.") : a.note.trim() };
    }
    case "REPORT":
      if (!(a.minutes > 0 && a.minutes <= 240)) throw refuse(400, "MINUTES", "Enter how many minutes the session lasted.");
      if (a.accuracy !== null && !(a.accuracy >= 0 && a.accuracy <= 100)) throw refuse(400, "ACCURACY", "Accuracy is a percentage from 0 to 100.");
      return { ...a, note: a.note.trim() };
  }
}

export async function actOnRehab(q: Queryable, actor: StaffUser, orgId: string, patientRef: string, ref: string, seen: number, act: RehabAct, now: Date): Promise<{ name: string | null; demoUserId: string | null } | null> {
  await lockQueues(q, orgId);
  const events = await eventsOf(q, orgId, patientRef, ref);
  if (!events.length) throw refuse(404, "NOT_FOUND", "There is no rehab decision for that episode.");
  const before = rehabState(events), { setup, pathway: pw } = events[0]!.event as Opened, pathway = pw as PathwayKey;
  if (seen !== events.length) throw refuse(409, "CHANGED_SINCE_OPENED", "Someone did a step while you had this open. The page now shows the latest. Check it, then act.");
  if (before.phase !== act.kind) throw refuse(409, "WRONG_STEP", "That is not the step the rehab decision is waiting for.");
  const [row] = await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND patient_ref=$2 AND episode_ref=$3 AND loop_step=$4 AND status NOT IN ('DONE','CANCELLED')", [orgId, patientRef, ref, `REHAB_${before.phase}`]);
  if (!row) throw refuse(409, "NO_TASK", "Nobody holds this step. Ask the MDT coordinator.");
  const clean = check(act, before.decision, setup);
  await close(q, actor, await acceptTask(q, actor, orgId, row.task_id, now), "DONE", describeRehab(clean).what, now);
  await store(q, actor, orgId, patientRef, ref, events.length, clean, now);

  const after = rehabState([...events, { event: clean, atUtc: now.toISOString() }]);
  // Whoever did this step before gets it again, if they can.
  const roles: readonly string[] = after.phase in REHAB_PHASES ? REHAB_PHASES[after.phase as RehabOpenPhase].roles : ["PATHWAY_LEAD"];
  let preferredId: string | null = null;
  for (const id of [actor.userId, ...events.map((e) => e.by.userId).reverse()]) { if (preferredId || !id) continue; const m = await memberOf(q, orgId, id); if (m?.roles.some((r) => roles.includes(r))) preferredId = m.memberId; }
  if (after.phase === "CLOSED") {
    await endIt(q, actor, orgId, patientRef, ref, `${describeRehab(clean).what}.`, now);
    // The report goes to somebody, not into a folder.
    const next = nextSession(setup, now);
    await insertTask(q, actor, orgId, { patientRef, episodeRef: ref, pathway, title: clean.kind === "READINESS" ? "Session deferred: decide about the next session" : "Read the session report before the next session", role: "PATHWAY_LEAD", priority: "ROUTINE", dueAt: new Date(Math.max(now.getTime() + 2 * HOUR, Math.min(next ?? Infinity, now.getTime() + 48 * HOUR))).toISOString() }, now, { preferredId, preferredWhy: "Made the rehab decision." });
    return null;
  }
  const next = await openTask(q, actor, orgId, patientRef, ref, pathway, after.phase as RehabOpenPhase, setup, preferredId, now);
  const me = await memberOf(q, orgId, actor.userId);
  if (me && next.ownerId === me.memberId) await acceptTask(q, actor, orgId, next.taskId, now);
  const holder = next.ownerId ? await getMember(q, orgId, next.ownerId) : null;
  return { name: holder?.name ?? null, demoUserId: setup.example ? holder?.userId ?? null : null };
}

export interface RehabView {
  episodeRef: string; phase: RehabPhase; state: RehabState; setup: RehabSetup; seen: number; why: string;
  stations: { id: RehabStation; state: "DONE" | "NOW" | "TODO"; atUtc: string | null }[];
  holder: { name: string | null; role: string; accepted: boolean; dueAtUtc: string; mine: boolean; demoUserId: string | null } | null; canAct: boolean;
  decision: { text: string; means: string; note: string; by: string; atUtc: string } | null;
  steps: { atUtc: string; by: string; what: string; detail: string }[]; homeCheck: string | null;
}

/** `loop`: the care loop it belongs to. Before there is a plan the loop is shown waiting, and nobody has work on it yet. */
export async function readRehab(q: Queryable, actor: StaffUser, orgId: string, patientRef: string, loop: { episodeRef: string; state: LoopState; signal: Signal; check: { vitals: Vitals } | null }, now: Date): Promise<RehabView | null> {
  const ref = rehabRef(loop.episodeRef), events = await eventsOf(q, orgId, patientRef, ref), opened = events[0]?.event as Opened | undefined;
  const setup = opened?.setup ?? loop.signal.rehab;
  const { outcome, done } = loop.state;
  if (!setup || (!opened && (!done.NURSE || outcome === "DISMISSED" || outcome === "NO_ACTION" || (loop.state.phase === "CLOSED" && outcome !== "HOSPITAL")))) return null;
  const s: RehabState = opened ? rehabState(events) : { phase: outcome === "HOSPITAL" ? "SUSPENDED" : "WAITING", decision: null, met: [], done: { EPISODE: done.NURSE! }, session: null };
  const members = await listMembers(q, orgId), me = members.find((m) => m.userId === actor.userId) ?? null;
  const [row] = await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND patient_ref=$2 AND episode_ref=$3 AND loop_step IS NOT NULL AND status NOT IN ('DONE','CANCELLED')", [orgId, patientRef, ref]);
  const t = row ? toTask(row) : null, owner = t?.ownerId ? members.find((m) => m.memberId === t.ownerId)! : null, mine = !!me && owner?.memberId === me.memberId;
  const d = events.filter((e) => e.event.kind === "DECIDE").at(-1), decided = d?.event as Extract<RehabAct, { kind: "DECIDE" }> | undefined;
  return {
    episodeRef: ref, phase: s.phase, state: s, setup, seen: events.length, why: opened?.why ?? "",
    stations: REHAB_STATION_IDS.map((id) => ({ id, state: !opened && id === "LEAD" ? "NOW" : rehabStationState(s, id), atUtc: s.done[id] ?? null })),
    holder: t && { name: owner?.name ?? null, role: roleInfo(t.role).label, accepted: t.status === "ACCEPTED", dueAtUtc: t.dueAtUtc, mine, demoUserId: setup.example ? owner?.userId ?? null : null },
    canAct: !!t && !!me && !whyNot(me, t, now) && (mine || !owner || !!whyNot(owner, t, now)),
    decision: decided && s.decision && s.phase !== "DECIDE" ? { text: REHAB_DECISIONS[decided.decision], means: setup.options[decided.decision], note: decided.note, by: d!.by.name, atUtc: d!.atUtc } : null,
    steps: events.map((e) => ({ atUtc: e.atUtc, by: e.by.name, ...describeRehab(e.event) })), homeCheck: loop.check ? vitalLine(loop.check.vitals) : null,
  };
}
