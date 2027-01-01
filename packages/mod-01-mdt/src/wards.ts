/** A stay on a monitoring ward in full: the referral, the ward lead's plan, the nurse's checks, daily reviews and what has to be true to go back. Notes can only be added. */
import { appendAudit, requirePermission, type Queryable, type StaffUser } from "@vtx/governance";
import { ACCEPT_ROLES, ADMIT_ROLES, ADMISSION_REVIEW, DAILY_REVIEW, WARDS, type Criterion, type Ward, type WardPlan } from "./caseload-model.js";
import { admitToWard, closeStayTasks, leadPathway, may, needRole, signed, wardStays, type WardStay } from "./caseload.js";
import { openLoops } from "./loop.js";
import { PATHWAYS, type PathwayKey } from "./roles.js";
import { ukDate } from "./readiness.js";
import { acceptTask, close, insertTask, lockQueues, needNote, signedInMember, type System } from "./tasks.js";
import { iso, listMembers, memberOf, refuse } from "./team.js";

type Row = Record<string, any>;
export type WardNote =
  | { kind: "PLAN"; plan: WardPlan }
  | { kind: "REVIEW"; how: ReviewHow; note: string; score: string; criteria: { value: string; met: boolean }[] }
  | { kind: "CHECK"; what: string; done: boolean; note: string };
export const REVIEW_HOW = { VIDEO: "Video review", PHONE: "Phone review", VISIT: "Home visit" } as const;
export type ReviewHow = keyof typeof REVIEW_HOW;

export interface WardEpisode extends WardStay {
  seen: number; admittedBy: string; admittedAtUtc: string; where: string;
  /** What the ward lead wrote, with the values of the latest review. null: not written yet. */
  plan: WardPlan | null; acceptedBy: string; score: string;
  checks: { what: string; when: string; last: { done: boolean; note: string; by: string; atUtc: string } | null }[];
  log: { atUtc: string; by: string; what: string; note: string }[];
  tasks: { title: string; status: string; owner: string | null; dueAtUtc: string }[];
  /** null once the patient has been stepped down. */
  nextReviewUtc: string | null; reviewOverdue: boolean; reviews: number; canPlan: boolean; canCheck: boolean;
}

const ukHour = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Europe/London" }), ukDay = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "Europe/London" });
/** The next round of this ward on a later day than `after`. The day of admission or of a review needs no second one. */
export function nextRound(ward: Ward, after: Date): Date {
  const { at, on: days } = WARDS[ward] as { at: number; on?: readonly string[] }, HOUR = 3_600_000;
  let t = Math.ceil(after.getTime() / HOUR) * HOUR;
  while (Number(ukHour.format(t)) !== at || (days && !days.includes(ukDay.format(t))) || ukDate(new Date(t)) === ukDate(after)) t += HOUR;
  return new Date(t);
}

async function store(q: Queryable, actor: StaffUser | System, orgId: string, s: Pick<WardStay, "patientRef" | "stayRef">, n: number, event: WardNote, at: Date) {
  await q.query("INSERT INTO mdt_ward_notes (org_id, patient_ref, stay_ref, n, event, done_by, at_utc) VALUES ($1,$2,$3,$4,$5::text::jsonb,$6::text::jsonb,$7)",
    [orgId, s.patientRef, s.stayRef, n, JSON.stringify(event), JSON.stringify(signed(actor)), at.toISOString()]);
  // Ids only: the notes stay out of a log that can never be edited.
  await appendAudit(q, { type: `WARD_${event.kind}`, orgId, actor, subject: { patientRef: s.patientRef, episodeRef: s.stayRef }, detail: { n } });
}

/** The daily review as a task for the ward lead. One is open at a time. */
async function bookReview(q: Queryable, orgId: string, s: Pick<WardStay, "patientRef" | "stayRef" | "ward" | "from">, after: Date, now: Date) {
  const due = nextRound(s.ward, after);
  if (due > now) await insertTask(q, { system: "Monitoring ward" }, orgId, { patientRef: s.patientRef, episodeRef: s.stayRef, title: DAILY_REVIEW, role: WARDS[s.ward].leadRole, pathway: leadPathway(s.ward, s.from), priority: "ROUTINE", dueAt: due.toISOString() }, now);
}

/** The task is done by whoever wrote the record. When another ward doctor stepped in, its owner is told it is no longer needed. */
async function finish(q: Queryable, actor: StaffUser, orgId: string, s: WardStay, title: string, memberId: string, note: string, now: Date) {
  const open = await q.query<Row>("SELECT task_id, owner_id FROM mdt_tasks WHERE org_id=$1 AND patient_ref=$2 AND episode_ref IN ($3,$4) AND title=$5 AND status NOT IN ('DONE','CANCELLED')", [orgId, s.patientRef, s.stayRef, `${s.stayRef}-PLAN`, title]);
  for (const t of open) if (!t.owner_id || t.owner_id === memberId) await close(q, actor, await acceptTask(q, actor, orgId, t.task_id, now), "DONE", note, now);
  await closeStayTasks(q, orgId, s, [title], note, now);
}

/** Everything on the wards, or one patient's stay. */
export async function readWards(q: Queryable, actor: StaffUser, orgId: string, now: Date, patientRef: string | null = null): Promise<WardEpisode[]> {
  requirePermission(actor, "task:work");
  const me = await memberOf(q, orgId, actor.userId), stays = await wardStays(q, orgId, me, now, patientRef);
  if (!stays.length) return [];
  const notes = await q.query<Row>("SELECT * FROM mdt_ward_notes WHERE org_id=$1 AND ($2::text IS NULL OR patient_ref=$2::text) ORDER BY n", [orgId, patientRef]);
  const first = await q.query<Row>("SELECT * FROM mdt_ward_events WHERE org_id=$1 AND n=0 AND ($2::text IS NULL OR patient_ref=$2::text)", [orgId, patientRef]);
  const refs = stays.flatMap((s) => [s.stayRef, `${s.stayRef}-PLAN`]);
  const tasks = await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND episode_ref = ANY($2::text[]) AND loop_step IS NULL AND status <> 'CANCELLED' ORDER BY due_at", [orgId, refs]);
  const names = new Map((await listMembers(q, orgId)).map((m) => [m.memberId, m.name]));
  return stays.map((s): WardEpisode => {
    const a = first.find((r) => r.stay_ref === s.stayRef && r.patient_ref === s.patientRef)!, mine = notes.filter((r) => r.stay_ref === s.stayRef && r.patient_ref === s.patientRef);
    const of = <K extends WardNote["kind"]>(kind: K) => mine.filter((r) => r.event.kind === kind).map((r) => ({ e: r.event as Extract<WardNote, { kind: K }>, by: r.done_by.name as string, atUtc: iso(r.at_utc)! }));
    const plans = of("PLAN"), reviews = of("REVIEW"), checks = of("CHECK"), admittedAtUtc = iso(a.at_utc)!;
    const theirs = tasks.filter((t) => t.patient_ref === s.patientRef && (t.episode_ref === s.stayRef || t.episode_ref === `${s.stayRef}-PLAN`));
    let plan = null as WardPlan | null, score = "";
    for (const { event } of mine as unknown as { event: WardNote }[]) {
      if (event.kind === "PLAN") { plan = event.plan; score = event.plan.score || score; }
      else if (event.kind === "REVIEW" && plan) { plan = { ...plan, criteria: plan.criteria.map((c, i): Criterion => ({ ...c, ...event.criteria[i] })) }; score = event.score || score; }
    }
    const booked = theirs.find((t) => t.title === DAILY_REVIEW && t.status !== "DONE"), last = reviews.at(-1);
    const next = s.steppedDown ? null : booked ? iso(booked.due_at)! : nextRound(s.ward, new Date(last?.atUtc ?? admittedAtUtc)).toISOString();
    const leads = may(me, [WARDS[s.ward].leadRole], leadPathway(s.ward, s.from), now);
    return {
      ...s, seen: mine.length, admittedAtUtc, admittedBy: plans[0]?.e.plan.referredBy ?? a.done_by.name, where: plan?.where ?? a.event.where ?? "",
      plan, score, acceptedBy: plans[0] ? plans[0].e.plan.acceptedBy ?? plans[0].by : "",
      checks: (plan?.checks ?? []).map((c) => { const l = checks.filter((x) => x.e.what === c.what).at(-1); return { ...c, last: l ? { done: l.e.done, note: l.e.note, by: l.by, atUtc: l.atUtc } : null }; }),
      log: [...plans.map((p, i) => ({ atUtc: p.atUtc, by: p.by, what: i ? "Ward plan changed" : "Ward plan written", note: p.e.plan.treatment })), ...reviews.map((r) => ({ atUtc: r.atUtc, by: r.by, what: REVIEW_HOW[r.e.how], note: [r.e.score, r.e.note].filter(Boolean).join(". ") })),
        ...(s.steppedDown ? [{ atUtc: s.steppedDown.atUtc, by: s.steppedDown.by, what: "Stepped down", note: s.steppedDown.note }] : [])].sort((x, y) => x.atUtc.localeCompare(y.atUtc)),
      tasks: theirs.filter((t) => t.title !== DAILY_REVIEW || t.status !== "DONE").map((t) => ({ title: t.title, status: t.status, owner: t.owner_id ? names.get(t.owner_id) ?? null : null, dueAtUtc: iso(t.due_at)! })),
      nextReviewUtc: next, reviewOverdue: !!next && Date.parse(next) < now.getTime(), reviews: reviews.length,
      canPlan: !s.steppedDown && leads, canCheck: !s.steppedDown && (leads || may(me, ["VIRTUAL_HUB_NURSE", "SPECIALIST_NURSE"], s.from, now)),
    };
  });
}

/** Somebody on the pathway or in the core team admits when the entry criteria are met. The ward lead is asked at once to review and write the plan. */
export async function admitPatient(q: Queryable, actor: StaffUser, orgId: string, patientRef: string, x: { ward: Ward; from: PathwayKey; where: string; why: string; criteriaMet: boolean }, now: Date): Promise<void> {
  await lockQueues(q, orgId);
  const me = await signedInMember(q, actor, orgId);
  const [p] = await q.query<Row>("SELECT card FROM mdt_patients WHERE org_id=$1 AND patient_ref=$2 ORDER BY version DESC LIMIT 1", [orgId, patientRef]);
  if (!p?.card.pathways.some((k: { pathway: PathwayKey }) => k.pathway === x.from)) throw refuse(404, "NOT_ON_PATHWAY", `This patient is not on ${PATHWAYS[x.from]}.`);
  needRole(me, ADMIT_ROLES, x.from, now, "admit a patient to a monitoring ward");
  if (!x.criteriaMet) throw refuse(400, "CRITERIA", "Check the entry criteria first.");
  if ((await openLoops(q, orgId)).has(patientRef)) throw refuse(409, "ALERT_OPEN", "This patient has an open alert. Admit them from its SBAR step, so the alert and the ward stay together.");
  const where = needNote(x.where, "Say where the patient is staying."), why = needNote(x.why, "Write why the patient needs the ward."), stayRef = `WARD-${patientRef}-${now.getTime()}`;
  const t = await insertTask(q, { system: "Monitoring ward" }, orgId, { patientRef, episodeRef: stayRef, title: ADMISSION_REVIEW, role: WARDS[x.ward].leadRole, pathway: leadPathway(x.ward, x.from), priority: "URGENT", dueAt: new Date(now.getTime() + 3_600_000).toISOString() }, now);
  const lead = (await listMembers(q, orgId)).find((m) => m.memberId === t.ownerId)?.name ?? "not found yet";
  await admitToWard(q, actor, orgId, patientRef, stayRef, { ward: x.ward, from: x.from, lead, why, where }, now);
  await bookReview(q, orgId, { patientRef, stayRef, ward: x.ward, from: x.from }, now, now);
}

export type WardAct = Extract<WardNote, { kind: "REVIEW" | "CHECK" }> | { kind: "PLAN"; plan: Omit<WardPlan, "referredBy" | "acceptedBy"> };
/** `seen`: how many notes the person had on screen. */
export async function actOnWard(q: Queryable, actor: StaffUser, orgId: string, patientRef: string, seen: number, act: WardAct, now: Date): Promise<void> {
  await lockQueues(q, orgId);
  const me = await signedInMember(q, actor, orgId), [s] = await readWards(q, actor, orgId, now, patientRef);
  if (!s || s.steppedDown) throw refuse(409, "NOT_ON_A_WARD", s ? "This patient has already been stepped down." : "This patient is not on a monitoring ward.");
  if (act.kind === "CHECK") { if (!s.canCheck) needRole(me, ["VIRTUAL_HUB_NURSE", "SPECIALIST_NURSE"], s.from, now, "record a ward check"); }
  else needRole(me, [WARDS[s.ward].leadRole], leadPathway(s.ward, s.from), now, act.kind === "PLAN" ? "write the plan for this ward" : "record the daily review on this ward");
  if (seen !== s.seen) throw refuse(409, "CHANGED_SINCE_OPENED", "Someone added to this ward stay while you had it open. Read the latest, then act.");
  switch (act.kind) {
    case "PLAN": {
      const p = act.plan, criteria = p.criteria.map((c) => ({ what: c.what.trim(), value: c.value.trim(), met: c.met })).filter((c) => c.what);
      if (!criteria.length) throw refuse(400, "CRITERIA", "Write at least one thing that has to be true before the patient goes back.");
      await store(q, actor, orgId, s, s.seen, { kind: "PLAN", plan: {
        where: needNote(p.where, "Say where the patient is staying."), treatment: needNote(p.treatment, "Write the treatment."), monitoring: needNote(p.monitoring, "Write what is monitored."), worse: needNote(p.worse, "Write what to do if it gets worse."),
        score: p.score.trim(), criteria, checks: p.checks.map((c) => ({ what: c.what.trim(), when: c.when.trim() })).filter((c) => c.what), ...(s.plan?.referredBy ? { referredBy: s.plan.referredBy } : {}), ...(s.plan?.acceptedBy ? { acceptedBy: s.plan.acceptedBy } : {}),
      } }, now);
      return finish(q, actor, orgId, s, ADMISSION_REVIEW, me.memberId, `Ward plan written by ${actor.name}.`, now);
    }
    case "REVIEW": {
      if (!s.plan) throw refuse(409, "PLAN_FIRST", "Write the ward plan first. It says what has to be true before the patient goes back.");
      if (act.criteria.length !== s.plan.criteria.length) throw refuse(400, "CRITERIA", "Answer each of the return criteria.");
      await store(q, actor, orgId, s, s.seen, { ...act, note: needNote(act.note, "Write what you found and decided."), score: act.score.trim(), criteria: act.criteria.map((c) => ({ value: c.value.trim(), met: c.met })) }, now);
      await finish(q, actor, orgId, s, DAILY_REVIEW, me.memberId, `${REVIEW_HOW[act.how]} by ${actor.name}.`, now);
      return bookReview(q, orgId, s, now, now);
    }
    case "CHECK": {
      if (!s.plan?.checks.some((c) => c.what === act.what)) throw refuse(400, "UNKNOWN_CHECK", "That check is not in the ward plan.");
      return store(q, actor, orgId, s, s.seen, { ...act, note: act.done ? act.note.trim() : needNote(act.note, "Say why it was not done, and what you did instead.") }, now);
    }
  }
}

/** For a stay whose plan already exists: decided in the care loop, or taken over from the prototype. */
export async function recordPlan(q: Queryable, actor: StaffUser | System, orgId: string, s: Pick<WardStay, "patientRef" | "stayRef" | "ward" | "from">, plan: WardPlan, at: Date, book: { after: Date; now: Date } | null): Promise<void> {
  const [{ n } = { n: 0 }] = await q.query<{ n: number }>("SELECT count(*)::int AS n FROM mdt_ward_notes WHERE org_id=$1 AND patient_ref=$2 AND stay_ref=$3", [orgId, s.patientRef, s.stayRef]);
  await store(q, actor, orgId, s, n, { kind: "PLAN", plan }, at);
  if (book) await bookReview(q, orgId, s, book.after, book.now);
}
