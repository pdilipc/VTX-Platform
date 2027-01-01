/** Pathway MDT meetings, server side. An agenda item is a list of stored steps, so what was asked, said and decided is kept as it was. */
import { randomUUID } from "node:crypto";
import { appendAudit, requirePermission, type Queryable, type StaffUser } from "@vtx/governance";
import { readLoop } from "./loop.js";
import { daysLater, decisionsFor, fills, itemState, MEETING_DECISIONS, meetingRole, meetingRoleLabel, MEETING_PATHWAYS, missingFor, ukInstant, type Input, type ItemEvent, type ItemExample, type Listing, type MeetingAction, type MeetingDecision, type Need, type Prep, type Said, type StoredItemEvent } from "./meeting-model.js";
import type { PatientLevel } from "./patient-card.js";
import type { PathwayKey } from "./roles.js";
import type { TeamMember } from "./routing.js";
import { insertTask, lockQueues, needNote, signedInMember, toTask, type System } from "./tasks.js";
import { iso, listMembers, refuse } from "./team.js";

type Row = Record<string, any>;
type Actor = StaffUser | System;
const DAY = 86_400_000;
const signed = (a: Actor) => ("system" in a ? { name: a.system } : { userId: a.userId, name: a.name, registration: a.registration });

export interface Meeting { meetingId: string; pathway: PathwayKey; startsAtUtc: string; endsAtUtc: string; closesAtUtc: string; place: string; chairId: string; attending: { memberId: string; note: string }[] }
const toMeeting = (r: Row): Meeting => ({ meetingId: r.meeting_id, pathway: r.pathway, startsAtUtc: iso(r.starts_at)!, endsAtUtc: iso(r.ends_at)!, closesAtUtc: iso(r.closes_at)!, place: r.place, chairId: r.chair_id, attending: r.attending });
const meetingsOf = async (q: Queryable, orgId: string, pathway: string | null = null) =>
  (await q.query<Row>("SELECT * FROM mdt_meetings WHERE org_id=$1 AND ($2::text IS NULL OR pathway=$2::text) ORDER BY starts_at", [orgId, pathway])).map(toMeeting);

interface Item { itemId: string; meetingId: string; patientRef: string; events: StoredItemEvent[] }
async function itemsOf(q: Queryable, orgId: string, by: { itemId?: string; patientRef?: string } = {}): Promise<Item[]> {
  const out = new Map<string, Item>();
  for (const r of await q.query<Row>("SELECT * FROM mdt_meeting_events WHERE org_id=$1 AND ($2::text IS NULL OR item_id=$2::text) AND ($3::text IS NULL OR patient_ref=$3::text) ORDER BY seq", [orgId, by.itemId ?? null, by.patientRef ?? null])) {
    const item: Item = out.get(r.item_id) ?? { itemId: r.item_id, meetingId: r.meeting_id, patientRef: r.patient_ref, events: [] };
    item.events.push({ event: r.event, by: r.done_by, atUtc: iso(r.at_utc)! });
    out.set(r.item_id, item);
  }
  return [...out.values()];
}
async function store(q: Queryable, actor: Actor, orgId: string, at: Omit<Item, "events">, n: number, event: ItemEvent, now: Date) {
  await q.query("INSERT INTO mdt_meeting_events (org_id, item_id, n, meeting_id, patient_ref, event, done_by, at_utc) VALUES ($1,$2,$3,$4,$5,$6::text::jsonb,$7::text::jsonb,$8)",
    [orgId, at.itemId, n, at.meetingId, at.patientRef, JSON.stringify(event), JSON.stringify(signed(actor)), now.toISOString()]);
  await appendAudit(q, { type: `MDT_MEETING_${event.kind}`, orgId, actor, subject: { patientRef: at.patientRef, episodeRef: at.itemId }, detail: { meetingId: at.meetingId, n, ...(event.kind === "OUTCOME" ? { decision: event.decision, actions: event.actions.length } : {}) } });
}

/** Adds a meeting. Used for set-up, and for the next one in a weekly series. */
export async function addMeeting(q: Queryable, actor: Actor, orgId: string, m: Omit<Meeting, "meetingId">): Promise<Meeting> {
  const meetingId = `mtg-${randomUUID()}`;
  await q.query("INSERT INTO mdt_meetings (org_id, meeting_id, pathway, starts_at, ends_at, closes_at, place, chair_id, attending) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::text::jsonb)",
    [orgId, meetingId, m.pathway, m.startsAtUtc, m.endsAtUtc, m.closesAtUtc, m.place, m.chairId, JSON.stringify(m.attending)]);
  await appendAudit(q, { type: "MDT_MEETING_ADDED", orgId, actor, subject: { meetingId }, detail: { pathway: m.pathway, startsAtUtc: m.startsAtUtc } });
  return { ...m, meetingId };
}
/** The next meeting whose agenda is still open. If nobody has planned it yet, the last one is repeated a week later. */
async function nextMeeting(q: Queryable, orgId: string, pathway: PathwayKey, after: string, now: Date): Promise<Meeting> {
  const all = await meetingsOf(q, orgId, pathway);
  const open = all.find((m) => m.startsAtUtc > after && new Date(m.closesAtUtc) > now);
  if (open) return open;
  let m = all.at(-1);
  if (!m) throw refuse(404, "NO_MEETING", "This pathway has no MDT meeting set up yet.");
  const later = (iso: string) => daysLater(new Date(iso), 7).toISOString();
  do m = { ...m, startsAtUtc: later(m.startsAtUtc), endsAtUtc: later(m.endsAtUtc), closesAtUtc: later(m.closesAtUtc) }; while (new Date(m.closesAtUtc) <= now);
  return addMeeting(q, { system: "Weekly MDT series" }, orgId, { ...m, attending: m.attending.map((a) => ({ ...a, note: "" })) });
}

const newItemId = (patientRef: string) => `EP-${patientRef}-MDT-${randomUUID().slice(0, 8)}`;
/** Puts a patient on the agenda of a given meeting. The caller holds the queue lock. */
export async function putOnAgenda(q: Queryable, actor: Actor, orgId: string, m: Meeting, patientRef: string, listing: Omit<Listing, "kind">, now: Date): Promise<string> {
  const open = (await itemsOf(q, orgId, { patientRef })).find((i) => i.meetingId === m.meetingId && !itemState(i.events).outcome);
  if (open) throw refuse(409, "ALREADY_LISTED", "This patient is already on that agenda. Add your question there.");
  const itemId = newItemId(patientRef);
  await store(q, actor, orgId, { itemId, meetingId: m.meetingId, patientRef }, 0, { kind: "LISTED", ...listing }, now);
  return itemId;
}

export interface ListInput { pathway: PathwayKey; patientRef: string; question: string; evidence: string; needs: Need[] }
/** Any member of the team may list a patient. After the agenda closes the patient goes on the next one. */
export async function listForMeeting(q: Queryable, actor: StaffUser, orgId: string, input: ListInput, now: Date): Promise<{ itemId: string; startsAtUtc: string }> {
  await lockQueues(q, orgId);
  const me = await signedInMember(q, actor, orgId);
  if (!(await q.query("SELECT 1 AS x FROM mdt_patients WHERE org_id=$1 AND patient_ref=$2 LIMIT 1", [orgId, input.patientRef])).length) throw refuse(404, "NOT_FOUND", "There is no patient with that reference.");
  const text = needNote(input.question, "Write the question for the MDT.");
  const m = await nextMeeting(q, orgId, input.pathway, "", now);
  const itemId = await putOnAgenda(q, actor, orgId, m, input.patientRef, {
    source: "Listed by the team", evidence: input.evidence.trim(), needs: [...new Set(input.needs)], prep: [], inputs: [], deferredFrom: null,
    questions: [{ text, by: actor.name, role: meetingRoleLabel(me.roles), atUtc: now.toISOString() }],
  }, now);
  return { itemId, startsAtUtc: m.startsAtUtc };
}

export type ItemAct =
  | { kind: "QUESTION"; text: string } | { kind: "INPUT"; need: Need; text: string } | { kind: "READY"; index: number }
  | { kind: "OUTCOME"; seen: number; decision: MeetingDecision; why: string; actions: MeetingAction[] };

export async function actOnItem(q: Queryable, actor: StaffUser, orgId: string, itemId: string, act: ItemAct, now: Date): Promise<void> {
  await lockQueues(q, orgId);
  const me = await signedInMember(q, actor, orgId);
  const [item] = await itemsOf(q, orgId, { itemId });
  if (!item) throw refuse(404, "NOT_FOUND", "There is no agenda item with that reference.");
  const s = itemState(item.events), n = item.events.length, role = meetingRoleLabel(me.roles);
  if (s.outcome) throw refuse(409, "ALREADY_DECIDED", "The outcome is already recorded. List the patient again for a new question.");
  if (act.kind === "QUESTION") return store(q, actor, orgId, item, n, { kind: "QUESTION", text: needNote(act.text, "Write the question first."), role }, now);
  if (act.kind === "INPUT") {
    if (!s.needs.includes(act.need)) throw refuse(400, "NOT_ASKED", "The meeting has not asked for that input.");
    if (!fills(me, act.need)) throw refuse(403, "NOT_YOUR_INPUT", "This input is for a colleague with another role.");
    return store(q, actor, orgId, item, n, { kind: "INPUT", need: act.need, text: needNote(act.text, "Write your input first."), role }, now);
  }
  if (act.kind === "READY") {
    if (!s.prep[act.index]) throw refuse(404, "NOT_FOUND", "That is not on the list for this patient.");
    if (s.prep[act.index]!.ready) throw refuse(409, "ALREADY_READY", "A colleague has already marked that as ready.");
    return store(q, actor, orgId, item, n, { kind: "READY", index: act.index }, now);
  }

  const all = await meetingsOf(q, orgId), m = all.find((x) => x.meetingId === item.meetingId)!;
  if (m.chairId !== me.memberId) throw refuse(403, "CHAIR_ONLY", "Only the chair of this meeting records the outcome.");
  if (act.seen !== n) throw refuse(409, "CHANGED_SINCE_OPENED", "Someone added to this item while you had it open. Read what is new, then record the outcome.");
  const gpPlan = !!(await readLoop(q, actor, orgId, item.patientRef, false, now))?.gp;
  if (!decisionsFor(gpPlan).includes(act.decision)) throw refuse(409, "WRONG_DECISION", "That decision does not fit this patient now. Load the page again.");
  const why = needNote(act.why, "Write the reason, as it will appear in the record.");
  if (!act.actions.length) throw refuse(400, "ACTION_NEEDED", "Add at least one action, with an owner and a date.");
  const members = await listMembers(q, orgId), actions: (MeetingAction & { taskId: string })[] = [];
  for (const a of act.actions) {
    const what = needNote(a.what, "Say what each action is."), owner = members.find((x) => x.memberId === a.ownerId);
    if (!owner?.active || !owner.userId) throw refuse(400, "NO_OWNER", "Give each action to somebody in the team who can sign in.");
    const pathway = owner.pathways.includes(m.pathway) ? m.pathway : owner.pathways[0]!;
    const t = await insertTask(q, actor, orgId, { patientRef: item.patientRef, episodeRef: itemId, title: what, role: meetingRole(owner.roles), pathway, priority: "ROUTINE", dueAt: ukInstant(a.dueOn, "17:00").toISOString() }, now,
      { preferredId: owner.memberId, preferredWhy: "Named by the MDT chair." });
    actions.push({ what, ownerId: owner.memberId, dueOn: a.dueOn, taskId: t.taskId });
  }
  let nextItemId: string | null = null;
  if (act.decision === "DEFER") {
    const next = await nextMeeting(q, orgId, m.pathway, m.startsAtUtc, now), first = item.events[0]!.event as Listing;
    const there = (await itemsOf(q, orgId, { patientRef: item.patientRef })).find((i) => i.meetingId === next.meetingId && !itemState(i.events).outcome);
    if (there) {
      nextItemId = there.itemId;
      let at = there.events.length;
      for (const x of s.questions) await store(q, actor, orgId, there, at++, { kind: "QUESTION", text: `${x.text} (deferred, first asked by ${x.by})`, role }, now);
    } else {
      nextItemId = await putOnAgenda(q, actor, orgId, next, item.patientRef, { source: first.source, evidence: first.evidence, needs: s.needs, questions: s.questions, inputs: s.inputs, prep: s.prep, deferredFrom: { itemId, startsAtUtc: m.startsAtUtc } }, now);
    }
  }
  await store(q, actor, orgId, item, n, { kind: "OUTCOME", decision: act.decision, why, actions, nextItemId }, now);
}

// Reading -------------------------------------------------------------------

export interface ItemView {
  itemId: string; patientRef: string; name: string | null; level: PatientLevel; source: string; evidence: string; listed: { by: string; atUtc: string };
  questions: Said[]; needs: { id: Need; inputs: Input[]; mine: boolean }[]; prep: Prep[]; missing: string[]; seen: number;
  /** The patient's latest care loop, step by step. */ episode: string | null;
  decisions: MeetingDecision[];
  outcome: { decision: MeetingDecision; why: string; by: string; atUtc: string; nextItemId: string | null; actions: { what: string; owner: string; dueOn: string; state: string }[] } | null;
  elsewhere: { itemId: string; pathway: PathwayKey; startsAtUtc: string }[]; deferredFrom: Listing["deferredFrom"]; example: ItemExample | null;
}
export interface MeetingView extends Omit<Meeting, "attending"> {
  chair: string; isChair: boolean; over: boolean; closed: boolean;
  /** This person covers the pathway, is invited, or is asked for input. */ mine: boolean;
  attending: { name: string; role: string; note: string }[]; items: ItemView[];
}
export interface Meetings { meetings: MeetingView[]; people: { memberId: string; name: string; role: string; pathways: PathwayKey[] }[]; myPathways: PathwayKey[] }

/** `patients`: the patient list the caller has already read. */
export async function readMeetings(q: Queryable, actor: StaffUser, orgId: string, patients: { patientRef: string; level: PatientLevel; card: { name: string } | null }[], now: Date): Promise<Meetings> {
  requirePermission(actor, "task:work");
  const members = await listMembers(q, orgId), me = members.find((m) => m.userId === actor.userId) ?? null;
  const who = (id: string): TeamMember | undefined => members.find((m) => m.memberId === id);
  const items = await itemsOf(q, orgId), all = await meetingsOf(q, orgId);
  const states = new Map(items.map((i) => [i.itemId, itemState(i.events)]));
  const tasks = new Map((await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND episode_ref = ANY($2::text[])", [orgId, items.map((i) => i.itemId)])).map(toTask).map((t) => [t.taskId, t]));
  const loops = new Map<string, Awaited<ReturnType<typeof readLoop>>>();
  for (const ref of new Set(items.map((i) => i.patientRef))) loops.set(ref, await readLoop(q, actor, orgId, ref, false, now));
  // Old meetings stay until every patient has an outcome, and for 60 days after that.
  const shown = all.filter((m) => now.getTime() - Date.parse(m.endsAtUtc) < 60 * DAY || items.some((i) => i.meetingId === m.meetingId && !states.get(i.itemId)!.outcome));
  return {
    myPathways: me?.pathways ?? [],
    people: members.filter((m) => m.active && m.userId).map((m) => ({ memberId: m.memberId, name: m.name, role: meetingRoleLabel(m.roles), pathways: m.pathways })),
    meetings: shown.map((m): MeetingView => {
      const views = items.filter((i) => i.meetingId === m.meetingId).map((i): ItemView => {
        const s = states.get(i.itemId)!, first = i.events[0]!.event as Listing, p = patients.find((x) => x.patientRef === i.patientRef), loop = loops.get(i.patientRef);
        return {
          itemId: i.itemId, patientRef: i.patientRef, name: p?.card?.name ?? null, level: p?.level ?? "NONE", source: first.source, evidence: first.evidence, listed: { by: i.events[0]!.by.name, atUtc: i.events[0]!.atUtc },
          questions: s.questions, needs: s.needs.map((id) => ({ id, inputs: s.inputs.filter((x) => x.need === id), mine: !!me?.active && !s.outcome && fills(me, id) })), prep: s.prep, missing: missingFor(s), seen: i.events.length,
          episode: loop?.steps.length ? loop.steps.map((x) => x.what).join(", then ") : null, decisions: decisionsFor(!!loop?.gp),
          outcome: s.outcome && { ...s.outcome, actions: s.outcome.actions.map((a) => {
            const t = tasks.get(a.taskId), now = t?.ownerId ? who(t.ownerId)?.name ?? "someone" : null;
            return { what: a.what, owner: who(a.ownerId)?.name ?? "someone", dueOn: a.dueOn, state: t?.status === "DONE" ? "✓ Done" : t?.status === "CANCELLED" ? "Cancelled" : !now ? "! Nobody has it now" : `${t!.status === "ACCEPTED" ? "With" : "Offered to"} ${now}` };
          }) },
          elsewhere: items.filter((x) => x.patientRef === i.patientRef && x.itemId !== i.itemId && !states.get(x.itemId)!.outcome).flatMap((x) => { const o = all.find((y) => y.meetingId === x.meetingId)!; return [{ itemId: x.itemId, pathway: o.pathway, startsAtUtc: o.startsAtUtc }]; }),
          deferredFrom: first.deferredFrom, example: first.example ?? null,
        };
      });
      const { attending, ...rest } = m;
      return {
        ...rest, chair: who(m.chairId)?.name ?? "someone", isChair: !!me && me.memberId === m.chairId, over: new Date(m.endsAtUtc) <= now, closed: new Date(m.closesAtUtc) <= now,
        mine: !!me && (me.pathways.includes(m.pathway) || attending.some((a) => a.memberId === me.memberId) || views.some((v) => v.needs.some((x) => x.mine))),
        attending: attending.flatMap((a) => { const x = who(a.memberId); return x ? [{ name: x.name, role: meetingRoleLabel(x.roles), note: a.note }] : []; }), items: views,
      };
    }),
  };
}

export interface AgendaLine { itemId: string; pathway: PathwayKey; startsAtUtc: string; chair: string; question: string; by: string; missing: string[]; outcome: string | null }
/** The agendas one patient is on, or was on: soonest first. */
export async function agendaOf(q: Queryable, orgId: string, patientRef: string, members: TeamMember[]): Promise<AgendaLine[]> {
  const items = await itemsOf(q, orgId, { patientRef });
  if (!items.length) return [];
  const all = await meetingsOf(q, orgId);
  return items.map((i): AgendaLine => {
    const s = itemState(i.events), m = all.find((x) => x.meetingId === i.meetingId)!;
    return { itemId: i.itemId, pathway: m.pathway, startsAtUtc: m.startsAtUtc, chair: members.find((x) => x.memberId === m.chairId)?.name ?? "someone", question: s.questions[0]!.text, by: s.questions[0]!.by, missing: missingFor(s),
      outcome: s.outcome && `${MEETING_DECISIONS[s.outcome.decision]}. ${s.outcome.actions.length} ${s.outcome.actions.length === 1 ? "action" : "actions"}` };
  }).sort((a, b) => Number(!!a.outcome) - Number(!!b.outcome) || a.startsAtUtc.localeCompare(b.startsAtUtc));
}
