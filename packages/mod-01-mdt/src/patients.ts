/** Patient list and patient page. Everything except the card is read from the records the other parts of MOD-01 keep. */
import { appendAudit, permissionsOf, requirePermission, type AuditEntry, type Db, type Queryable, type StaffUser } from "@vtx/governance";
import { openAlerts, type Alert } from "./alerts.js";
import { summarise, type CaseSummary } from "./board.js";
import { cardProblem, cleanNhs, type PatientCard, type PatientLevel } from "./patient-card.js";
import { listPlans, type StoredPlan } from "./plans.js";
import { assess, ukDate, type Assessment, type CheckCode, type Result } from "./readiness.js";
import { resultsFor } from "./mdt-list.js";
import { lockQueues, toTask, viewTasks, type QueuedTask, type Task } from "./tasks.js";
import { visitsToday } from "./bookings.js";
import { custodyOf, endedEpisodes, recordsOf, type CustodyChain } from "./custody.js";
import { agendaOf, type AgendaLine } from "./meetings.js";
import { openLoops, readLoop, type LoopView } from "./loop.js";
import { readWards, type WardEpisode } from "./wards.js";
import type { PatientRecord } from "./record.js";
import { iso, listMembers, refuse } from "./team.js";

type Row = Record<string, any>;
interface Saved { patientRef: string; version: number; card: PatientCard }

const LATEST = "SELECT DISTINCT ON (patient_ref) * FROM mdt_patients WHERE org_id=$1 ORDER BY patient_ref, version DESC";
const cards = async (q: Queryable, orgId: string): Promise<Map<string, Saved>> =>
  new Map((await q.query<Row>(LATEST, [orgId])).map((r) => [r.patient_ref, { patientRef: r.patient_ref, version: r.version, card: r.card }]));

export const patientNames = async (q: Queryable, orgId: string, only?: Iterable<string>): Promise<Record<string, string>> => {
  const all = await cards(q, orgId);
  return Object.fromEntries([...(only ? new Set(only) : all.keys())].flatMap((ref) => { const c = all.get(ref); return c ? [[ref, c.card.name]] : []; }));
};

/** Adds a patient (patientRef null) or saves a new version of their card. Earlier versions are kept. */
export const savePatient = (db: Db, actor: StaffUser, orgId: string, input: { patientRef: string | null; basedOnVersion: number; card: PatientCard }, now: Date): Promise<Saved> => db.tx(async (q) => {
  requirePermission(actor, "task:work");
  await lockQueues(q, orgId);
  const text = Object.fromEntries(Object.entries(input.card).map(([k, v]) => [k, typeof v === "string" ? v.trim() : v])) as unknown as PatientCard;
  const card: PatientCard = { ...text, nhsNumber: cleanNhs(input.card.nhsNumber), pathways: input.card.pathways.map((p) => ({ pathway: p.pathway, condition: p.condition.trim() })), careTeam: [...new Set(input.card.careTeam)] };
  const problem = cardProblem(card, ukDate(now));
  if (problem) throw refuse(400, "CARD_INVALID", problem);
  const members = new Set((await listMembers(q, orgId)).map((m) => m.memberId));
  if (card.careTeam.some((id) => !members.has(id))) throw refuse(400, "UNKNOWN_MEMBER", "Someone in the care team is not in the team directory.");
  const all = await cards(q, orgId);
  const before = input.patientRef === null ? null : all.get(input.patientRef) ?? null;
  const used = await usedRefs(q, orgId);
  if (input.patientRef !== null && !used.has(input.patientRef)) throw refuse(404, "NOT_FOUND", "There is no patient with that reference.");
  const twin = [...all.values()].find((p) => p.card.nhsNumber === card.nhsNumber && p.patientRef !== input.patientRef);
  if (twin) throw refuse(409, "ALREADY_LISTED", `That NHS Number belongs to ${twin.card.name} (${twin.patientRef}).`);
  if ((before?.version ?? 0) !== input.basedOnVersion) throw refuse(409, "CHANGED_SINCE_OPENED", "Someone changed this patient's details while you had them open. Load the page again.");
  let patientRef = input.patientRef;
  for (let n = 1001; patientRef === null; n++) if (!used.has(`SYN-${n}`)) patientRef = `SYN-${n}`;
  const version = (before?.version ?? 0) + 1;
  await q.query("INSERT INTO mdt_patients (org_id, patient_ref, version, card, saved_by, saved_at) VALUES ($1,$2,$3,$4::text::jsonb,$5::text::jsonb,$6)",
    [orgId, patientRef, version, JSON.stringify(card), JSON.stringify({ userId: actor.userId, name: actor.name, registration: actor.registration }), now.toISOString()]);
  const changed = before ? (Object.keys(card) as (keyof PatientCard)[]).filter((k) => JSON.stringify(card[k]) !== JSON.stringify(before.card[k])) : [];
  // Names of the fields only. The values stay out of a log that can never be edited.
  await appendAudit(q, { type: before ? "PATIENT_CHANGED" : "PATIENT_ADDED", orgId, actor, subject: { patientRef }, detail: { version, changed } });
  return { patientRef, version, card };
});

/** Every patient reference that any record uses, so a new patient never inherits somebody else's records. */
async function usedRefs(q: Queryable, orgId: string): Promise<Set<string>> {
  const rows = await q.query<{ patient_ref: string }>(
    `SELECT patient_ref FROM mdt_patients WHERE org_id=$1 UNION SELECT patient_ref FROM mdt_tasks WHERE org_id=$1 UNION SELECT patient_ref FROM mdt_cases WHERE org_id=$1
     UNION SELECT patient_ref FROM mdt_alerts WHERE org_id=$1 UNION SELECT plan->>'patientId' FROM mdt_escalation_plans WHERE org_id=$1 UNION SELECT patient_ref FROM mdt_patient_records WHERE org_id=$1`, [orgId]);
  return new Set(rows.map((r) => r.patient_ref));
}

export interface PatientCase extends CaseSummary { caseId: string; question: string; addedAtUtc: string; listedLockUtc: string | null; readiness: Assessment }
async function casesOf(q: Queryable, orgId: string, patientRef: string | null): Promise<(PatientCase & { patientRef: string })[]> {
  const out = [];
  for (const r of await q.query<Row>("SELECT * FROM mdt_cases WHERE org_id=$1 AND withdrawn_at IS NULL AND ($2::text IS NULL OR patient_ref=$2::text) ORDER BY added_at DESC", [orgId, patientRef])) {
    out.push({ patientRef: r.patient_ref as string, caseId: r.case_id as string, question: r.question as string, addedAtUtc: iso(r.added_at)!, listedLockUtc: iso(r.listed_lock),
      readiness: assess(await resultsFor(q, orgId, r.episode_ref)), ...(await summarise(q, { orgId, caseId: r.case_id, episodeRef: r.episode_ref })) });
  }
  return out;
}

const ORDER: PatientLevel[] = ["URGENT", "REVIEW", "NO_DATA", "NONE"];
/** The worse of what VTX works out and what the record says about an episode that has not ended. */
function levelOf(alerts: Alert[], tasks: Task[], cases: PatientCase[], now: Date, record: PatientRecord | undefined, ended: Set<string>, loop: { title: string } | undefined): { level: PatientLevel; why: string } {
  const worked = ownLevel(alerts, tasks, cases, now);
  // An open care loop is at least a review. Once a nurse makes it urgent, its task is urgent too.
  const own = loop && ORDER.indexOf(worked.level) >= ORDER.indexOf("REVIEW") ? { level: "REVIEW" as const, why: loop.title } : worked;
  const flag = record?.flag && !ended.has(record.flag.episodeRef) ? record.flag : null;
  return flag && ORDER.indexOf(flag.level) <= ORDER.indexOf(own.level) ? { level: flag.level, why: flag.why } : own;
}
function ownLevel(alerts: Alert[], tasks: Task[], cases: PatientCase[], now: Date): { level: PatientLevel; why: string } {
  const has = (t: Alert["tier"]) => alerts.some((a) => a.tier === t);
  const urgent = tasks.find((t) => t.priority === "URGENT");
  const late = tasks.find((t) => new Date(t.dueAtUtc) <= now);
  if (has("RED_ALERT")) return { level: "URGENT", why: "Red alert" };
  if (cases.some((c) => c.urgentPrompt && !c.decision)) return { level: "URGENT", why: "Results need an urgent review" };
  if (has("AMBER_ALERT")) return { level: "REVIEW", why: "Amber alert" };
  if (has("QUALITY_HOLD")) return { level: "NO_DATA", why: "Readings missing or not usable" };
  if (urgent) return { level: "URGENT", why: urgent.title };
  if (late) return { level: "REVIEW", why: `Overdue: ${late.title}` };
  return { level: "NONE", why: "" };
}

export interface PatientRow {
  patientRef: string; card: Pick<PatientCard, "name" | "bornOn" | "nhsNumber" | "pathways"> | null;
  level: PatientLevel; why: string; next: { title: string; dueAtUtc: string | null; owner: string | null } | null; measures: Result[];
}
const KEY_MEASURES: CheckCode[] = ["ahi", "awakeSpo2"];

/** Everyone on the list, and anyone a record mentions who is not on it yet, so no work is hidden. */
export async function listPatients(q: Queryable, actor: StaffUser, orgId: string, now: Date): Promise<PatientRow[]> {
  requirePermission(actor, "task:work");
  const [all, alerts, cases] = [await cards(q, orgId), await openAlerts(q, orgId), await casesOf(q, orgId, null)];
  const tasks = (await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND status NOT IN ('DONE','CANCELLED') ORDER BY (priority='URGENT') DESC, due_at", [orgId])).map(toTask);
  const names = new Map((await listMembers(q, orgId)).map((m) => [m.memberId, m.name]));
  const [records, ends, loops] = [await recordsOf(q, orgId), await endedEpisodes(q, orgId), await openLoops(q, orgId)];
  return [...(await usedRefs(q, orgId))].map((ref): PatientRow => {
    const c = all.get(ref)?.card;
    const mine = tasks.filter((t) => t.patientRef === ref);
    const theirs = cases.filter((x) => x.patientRef === ref);
    const results = theirs[0]?.readiness.checks.flatMap((x) => (x.result && KEY_MEASURES.includes(x.code) ? [x.result] : [])) ?? [];
    return {
      patientRef: ref, card: c ? { name: c.name, bornOn: c.bornOn, nhsNumber: c.nhsNumber, pathways: c.pathways } : null,
      ...levelOf(alerts.filter((a) => a.patientRef === ref), mine, theirs, now, records.get(ref), ends.get(ref) ?? new Set(), loops.get(ref)),
      next: mine[0] ? { title: mine[0].title, dueAtUtc: mine[0].dueAtUtc, owner: names.get(mine[0].ownerId ?? "") ?? null } : theirs.some((x) => !x.decision) ? { title: "Waiting for the sleep MDT", dueAtUtc: null, owner: null } : null, measures: results,
    };
  }).sort((a, b) => ORDER.indexOf(a.level) - ORDER.indexOf(b.level) || (a.card?.name ?? "~").localeCompare(b.card?.name ?? "~") || a.patientRef.localeCompare(b.patientRef));
}

export interface PatientEvent { type: string; atUtc: string; by: string; detail: Record<string, unknown> }
export interface PatientPage {
  patientRef: string; version: number; card: PatientCard | null; careTeam: { memberId: string; name: string; roles: string[] }[];
  /** Visiting staff get the card and their own visits, and nothing else. */
  limited: boolean;
  myMemberId: string | null;
  level: PatientLevel; why: string; tasks: QueuedTask[]; done: Task[]; alerts: Alert[]; cases: PatientCase[]; plans: StoredPlan[]; activity: PatientEvent[];
  record: PatientRecord | null; custody: CustodyChain[]; /** The newest care loop. */ loop: LoopView | null;
  /** On a monitoring ward now. */ stay: WardEpisode | null;
  /** Pathway MDT agendas, soonest first. */ agenda: AgendaLine[];
}

export const readPatient = (db: Db, actor: StaffUser, orgId: string, patientRef: string, now: Date): Promise<PatientPage> => db.tx(async (q) => {
  requirePermission(actor, "task:own");
  const limited = !permissionsOf(actor).includes("task:work");
  const { me, tasks: open } = await viewTasks(q, actor, orgId, now);
  const tasks = open.filter((t) => t.patientRef === patientRef && (!limited || (!!me && t.ownerId === me.memberId)));
  if (limited && !tasks.length && !(me && (await visitsToday(q, orgId, me.memberId, patientRef, now)))) throw refuse(403, "NOT_YOUR_VISIT", "You can open a patient's details only while you have a visit to them.");
  const saved = (await cards(q, orgId)).get(patientRef);
  if (!saved && !(await usedRefs(q, orgId)).has(patientRef)) throw refuse(404, "NOT_FOUND", "There is no patient with that reference.");
  // Who opened whose record, once an hour for each person, so a page left open does not fill the log.
  const [seen] = await q.query("SELECT 1 AS x FROM audit_log WHERE entry->>'type'='PATIENT_VIEWED' AND entry->>'orgId'=$1 AND entry->'subject'->>'patientRef'=$2 AND entry->'actor'->>'userId'=$3 AND entry->>'atUtc' > $4 LIMIT 1",
    [orgId, patientRef, actor.userId, new Date(Date.now() - 3_600_000).toISOString()]);
  if (!seen) await appendAudit(q, { type: "PATIENT_VIEWED", orgId, actor, subject: { patientRef }, detail: { limited } });
  const members = await listMembers(q, orgId);
  const careTeam = (saved?.card.careTeam ?? []).flatMap((id) => { const m = members.find((x) => x.memberId === id); return m ? [{ memberId: id, name: m.name, roles: m.roles }] : []; });
  const base = { patientRef, version: saved?.version ?? 0, card: saved?.card ?? null, careTeam, limited, myMemberId: me?.memberId ?? null, tasks, loop: await readLoop(q, actor, orgId, patientRef, limited, now), stay: limited ? null : (await readWards(q, actor, orgId, now, patientRef))[0] ?? null };
  if (limited) return { ...base, level: "NONE", why: "", done: [], alerts: [], cases: [], plans: [], activity: [], record: null, custody: [], agenda: [] };
  const alerts = (await openAlerts(q, orgId)).filter((a) => a.patientRef === patientRef);
  const cases = await casesOf(q, orgId, patientRef);
  const done = (await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND patient_ref=$2 AND status='DONE' ORDER BY closed_at DESC LIMIT 10", [orgId, patientRef])).map(toTask);
  const plans = (await listPlans(q, actor, orgId)).filter((p) => p.plan.patientId === patientRef);
  const activity = (await q.query<{ entry: AuditEntry }>("SELECT entry FROM audit_log WHERE entry->>'orgId'=$1 AND entry->'subject'->>'patientRef'=$2 ORDER BY seq DESC LIMIT 50", [orgId, patientRef]))
    .map(({ entry: e }): PatientEvent => ({ type: e.type, atUtc: e.atUtc, by: "system" in e.actor ? e.actor.system : e.actor.name, detail: e.detail }));
  const record = (await recordsOf(q, orgId, patientRef)).get(patientRef);
  const ended = (await endedEpisodes(q, orgId, patientRef)).get(patientRef) ?? new Set<string>();
  return { ...base, ...levelOf(alerts, tasks, cases, now, record, ended, (await openLoops(q, orgId)).get(patientRef)), done, alerts, cases, plans, activity, record: record ?? null, custody: await custodyOf(q, orgId, patientRef, record, members), agenda: await agendaOf(q, orgId, patientRef, members) };
});
