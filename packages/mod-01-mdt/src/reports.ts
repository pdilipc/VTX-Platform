/** Programme, safety and commissioner reports. Every figure is counted from VTX's own records. Counts only: no name leaves the care team. */
import { GovernanceError, permissionsOf, requirePermission, type Queryable, type StaffUser } from "@vtx/governance";
import { DAILY_REVIEW } from "./caseload-model.js";
import { wardStays } from "./caseload.js";
import { DISMISS_REASONS, loopState, OUTCOMES, PHASES, type LoopEvent } from "./loop-model.js";
import { ukClock } from "./meeting-model.js";
import type { Report, ReportDays, Reports } from "./reports-model.js";
import { iso } from "./team.js";

type Row = Record<string, any>;
const of = (n: number, total: number) => `${n} of ${total}`;
const tally = (items: string[]) => [...items.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]).map(([x, n]) => `${x} (${n})`).join(", ");
export function spell(minutes: number): string {
  const m = Math.round(minutes);
  return m < 1 ? "under 1 min" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}
/** The middle value, or the mean of the two in the middle. */
export function median(xs: number[]): number | null {
  const s = [...xs].sort((a, b) => a - b), h = s.length >> 1;
  return s.length ? (s.length % 2 ? s[h]! : (s[h - 1]! + s[h]!) / 2) : null;
}

export async function readReports(q: Queryable, actor: StaffUser, orgId: string, days: ReportDays, now: Date): Promise<Reports> {
  if (!permissionsOf(actor).includes("rule:review")) requirePermission(actor, "task:work");
  if (![1, 7, 30].includes(days)) throw new GovernanceError(400, "PERIOD", "Choose 1, 7 or 30 days.");
  const from = new Date(now.getTime() - days * 86_400_000), since = from.toISOString(), within = (at: unknown) => new Date(at as string) >= from && new Date(at as string) <= now;

  // Examples that were started again never finished, so they are not counted.
  const steps = await q.query<Row>(`SELECT l.* FROM mdt_loop_events l WHERE org_id=$1 AND NOT EXISTS (SELECT 1 FROM mdt_episode_ends e
    WHERE e.org_id=l.org_id AND e.patient_ref=l.patient_ref AND e.episode_ref=l.episode_ref AND e.outcome LIKE 'Stopped part way.%') ORDER BY patient_ref, episode_ref, n`, [orgId]);
  const byEpisode = new Map<string, Row[]>();
  for (const s of steps) { const k = `${s.patient_ref} ${s.episode_ref}`; byEpisode.set(k, [...(byEpisode.get(k) ?? []), s]); }
  const loops = [...byEpisode.values()].filter((l) => l[0]!.n === 0 && within(l[0]!.at_utc)).map((l) => {
    const events = l.map((s) => ({ event: s.event as LoopEvent, atUtc: iso(s.at_utc)! })), first = events[0]!;
    const at = (kind: LoopEvent["kind"]) => events.find((e) => e.event.kind === kind);
    return { signal: first.event.kind === "SIGNAL" ? first.event.signal : null, raised: first.atUtc, decided: at("DECIDE") ?? at("RED_FLAG"), state: loopState(events) };
  });
  const ruled = await q.query<Row>("SELECT a.raised_at, a.rule_id, t.status, t.accepted_at FROM mdt_alerts a JOIN mdt_tasks t USING (task_id) WHERE a.org_id=$1 AND a.raised_at >= $2 AND a.raised_at <= $3", [orgId, since, now.toISOString()]);

  const byTime = Array<number>(12).fill(0);
  for (const at of [...loops.map((l) => l.signal?.sinceUtc ?? l.raised), ...ruled.map((r) => iso(r.raised_at)!)]) byTime[Math.floor(Number(ukClock(new Date(at)).slice(0, 2)) / 2)]!++;

  const raised = loops.length + ruled.length, decided = loops.filter((l) => l.decided);
  const waits = [...decided.map((l) => Date.parse(l.decided!.atUtc) - Date.parse(l.raised)), ...ruled.filter((r) => r.accepted_at).map((r) => +new Date(r.accepted_at) - +new Date(r.raised_at))].map((ms) => ms / 60_000);
  const reasons = decided.flatMap((l) => (l.decided!.event.kind === "DECIDE" && l.decided!.event.decision === "DISMISS" ? [DISMISS_REASONS[l.decided!.event.reason!].label] : []));
  const closed = loops.filter((l) => l.state.phase === "CLOSED"), half = median(waits);
  const alerts: Report = { id: "alerts", title: "Alert response", who: "Clinical leads, CSO", body: "From the alert to a decision, and what came of it.", none: raised ? null : "No alert was raised in this period.", stats: [
    { label: "Alerts raised", value: String(raised) },
    { label: "By rule", value: tally([...loops.map((l) => l.signal?.rule ?? "Not known"), ...ruled.map((r) => String(r.rule_id))]) },
    { label: "Answered", value: of(waits.length, raised) },
    ...(half === null ? [] : [{ label: "Half answered within", value: spell(half) }]),
    ...(decided.length ? [{ label: "Acted on, not dismissed", value: of(decided.length - reasons.length, decided.length) }] : []),
    ...(reasons.length ? [{ label: "Why dismissed", value: tally(reasons) }] : []),
    { label: "Finished", value: of(closed.length + ruled.filter((r) => r.status === "DONE").length, raised) },
    ...(closed.length ? [{ label: "How care loops ended", value: tally(closed.map((l) => OUTCOMES[l.state.outcome!].label)) }] : []),
  ] };

  const tasks = await q.query<Row>("SELECT role, title, status, due_at, closed_at, created_at FROM mdt_tasks WHERE org_id=$1 AND status <> 'CANCELLED'", [orgId]);
  const isOpen = (t: Row) => t.status !== "DONE", late = (t: Row) => isOpen(t) && new Date(t.due_at) <= now, done = (t: Row) => t.status === "DONE" && within(t.closed_at), onTime = (t: Row) => new Date(t.closed_at) <= new Date(t.due_at);
  const work = (list: Row[]) => {
    const d = list.filter(done);
    return [{ label: "Finished", value: String(d.length) }, ...(d.length ? [{ label: "Finished by the due time", value: of(d.filter(onTime).length, d.length) }] : []),
      { label: "Open now", value: String(list.filter(isOpen).length) }, { label: "Overdue now", value: String(list.filter(late).length) }];
  };
  const pharmacist = tasks.filter((t) => t.role === "IP_PHARMACIST"), firstDose = pharmacist.filter((t) => t.title === PHASES.PHARMACY.task), checked = firstDose.filter(done);
  const medicines: Report = { id: "medicines", title: "Medicines safety", who: "Pharmacist, CSO", body: "The pharmacist's work. VTX cannot yet see when a medicine changed, so it does not count changes reconciled within 7 days.", none: pharmacist.length ? null : "No work has been given to a pharmacist.", stats: [
    ...work(pharmacist), { label: "Checks before a first dose", value: `${checked.length} done, ${firstDose.filter(isOpen).length} waiting` },
  ] };

  const stays = await wardStays(q, orgId, null, now), reviews = tasks.filter((t) => t.title === DAILY_REVIEW), seen = reviews.filter(done);
  const wards: Report = { id: "wards", title: "Monitoring wards", who: "Ward leads, CSO", body: "Who is on a ward, and if the daily reviews happen.", added: true, none: null, stats: [
    { label: "On a ward now", value: String(stays.length) }, { label: "Ready to return now", value: String(stays.filter((s) => s.steppedDown).length) }, { label: "Past the longest stay", value: String(stays.filter((s) => !s.steppedDown && s.day > s.days).length) },
    { label: "Daily reviews done", value: String(seen.length) }, ...(seen.length ? [{ label: "Done by the due time", value: of(seen.filter(onTime).length, seen.length) }] : []), { label: "Reviews overdue now", value: String(reviews.filter(late).length) },
  ] };

  const meetings = await q.query<Row>("SELECT item_id, event->>'kind' AS kind, event->>'decision' AS decision, at_utc FROM mdt_meeting_events WHERE org_id=$1 AND event->>'kind' IN ('LISTED','OUTCOME')", [orgId]);
  const outcomes = meetings.filter((m) => m.kind === "OUTCOME"), settled = new Set(outcomes.map((m) => m.item_id)), listed = new Set(meetings.map((m) => m.item_id as string));
  const mdt: Report = { id: "mdt", title: "MDT meetings", who: "Pathway leads", body: "Patients on the agendas of the pathway meetings.", added: true, none: listed.size ? null : "Nobody has been put on an agenda.", stats: [
    { label: "Outcomes recorded", value: String(outcomes.filter((m) => within(m.at_utc)).length) }, { label: "Waiting for an outcome", value: String([...listed].filter((x) => !settled.has(x)).length) },
  ] };

  const none = (id: string, title: string, who: string, body: string, why: string): Report => ({ id, title, who, body, stats: [], none: why });
  return { days, fromUtc: since, untilUtc: now.toISOString(), byTime, reports: [
    alerts,
    none("monitoring", "Active monitoring", "Hub lead, pathway leads", "Patients with current data from every plan device, by pathway.", "No device sends live readings to VTX yet."),
    none("missed", "Missed check-ins and no data", "Virtual Nurse lead, CSO", "Missed check-ins and silent devices, how fast each was chased, and any harm. Counts only. Names stay with the nurses.", "Check-ins and device gaps do not reach VTX yet."),
    none("completeness", "Data completeness", "Hub lead", "Plan inputs current at each check, by device.", "No device sends live readings to VTX yet."),
    medicines,
    none("mood", "Mood screening", "Mental health lead, CSO", "Check-ins completed. Item 9 alerts and time to call.", "Scores are shown from the record. Check-ins do not reach VTX yet."),
    none("outcomes", "Pathway outcomes", "Funders, commissioners", "Validated measures per pathway, PHQ-9 change, readmissions.", "VTX needs measures at the start and the end of a pathway, and does not collect them yet."),
    { id: "tasks", title: "Tasks and cover", who: "Hub lead, MDT coordinator", body: "All work given to the care team.", added: true, none: tasks.length ? null : "There are no tasks.", stats: [...work(tasks), { label: "With nobody to do it now", value: String(tasks.filter((t) => t.status === "NO_COVER").length) }] },
    wards, mdt,
  ] };
}
