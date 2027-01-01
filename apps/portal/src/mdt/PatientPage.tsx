/** #/patients/<reference>: one patient. Layout follows the patient page of the V3.1 prototype; everything shown is a stored record. */
import { useEffect, useState, type ReactNode } from "react";
import type { Alert, NextHolder, PatientCase, PatientEvent, PatientPage as Page } from "@vtx/mod-01-mdt";
import { WARDS } from "@vtx/mod-01-mdt/caseload-model";
import { TIERS } from "@vtx/mod-01-mdt/limits";
import { ageOn, CARD_LABELS, LEVELS, noAllergy, showNhs } from "@vtx/mod-01-mdt/patient-card";
import { CHECKS, ukDate, usable } from "@vtx/mod-01-mdt/readiness";
import { RECORD_TABS, type RecordTab } from "@vtx/mod-01-mdt/record";
import { PATHWAYS, TEAM_ROLES, type TeamRole } from "@vtx/mod-01-mdt/roles";
import { TRACKS } from "@vtx/mod-01-mdt/tracks";
import type { Me } from "../api";
import { Button, Card, Chip, Loading, Note, useGet } from "../ui";
import { CareLoop, DemoNext } from "./CareLoop";
import { Episode } from "./Wards";
import { BookedFor } from "./Week";
import { WalkBar } from "./Walkthrough";
import { Rehab } from "./Rehab";
import { PatientForm } from "./PatientForm";
import { Custody } from "./Custody";
import { PROTOCOL_OF } from "@vtx/mod-01-mdt/protocols-model";
import { ProtocolChecks } from "./Protocols";
import { ExamplePlan, Tables, Trend } from "./Record";
import { PlanCard, PlanForm, StandardPlan, type PlanData } from "./Plans";
import { TaskRow } from "./Queues";
import { Rows, ukDay, ukTime, useAction, type Listed } from "./shared";

const link = "text-plum-600 underline underline-offset-2";
const day = (d: string) => ukDay(`${d}T12:00:00Z`);

const EVENTS: Record<string, string> = {
  MDT_MEETING_LISTED: "Put on an MDT agenda", MDT_MEETING_QUESTION: "Added a question for an MDT", MDT_MEETING_INPUT: "Gave input for an MDT", MDT_MEETING_READY: "Marked something as ready for an MDT", MDT_MEETING_OUTCOME: "MDT outcome recorded",
  REHAB_LOOP_STEP: "Did a step of the rehab decision", CARE_LOOP_STEP: "Did a step of the care loop", CARE_LOOP_MESSAGE: "Wrote to the team on an episode",
  BOOKING_BOOKED: "Booked a visit or session", BOOKING_MOVE: "Moved a booking", BOOKING_CANCEL: "Cancelled a booking", BOOKING_DONE: "Recorded a visit", BOOKING_SESSION: "Recorded a recoveriX session",
  PATIENT_VIEWED: "Opened this page", PATIENT_RECORD_SAVED: "Record loaded", EPISODE_ENDED: "Ended an episode", PATIENT_ADDED: "Added the patient", PATIENT_CHANGED: "Changed the details",
  MDT_TASK_CREATED: "Added a task", MDT_TASK_ROUTED: "Task offered to someone", MDT_TASK_NO_COVER: "Nobody could take a task", MDT_TASK_ACCEPTED: "Accepted a task",
  MDT_TASK_HANDED_BACK: "Handed a task back", MDT_TASK_DONE: "Finished a task", MDT_TASK_CANCELLED: "Task cancelled", MDT_TASK_REASSIGNED: "Gave a task to someone else",
  MDT_TASK_HANDED_OVER: "Handed a task over at the end of a shift",
  WARD_ADMITTED: "Admitted to a monitoring ward", WARD_STEPPED_DOWN: "Stepped down from the monitoring ward", WARD_ACCEPTED_BACK: "Accepted back to the pathway", WARD_PLAN: "Ward plan written", WARD_REVIEW: "Ward review recorded", WARD_CHECK: "Ward check recorded", WARD_STOPPED: "Ward stay ended: example started again", PATHWAY_STAGE_SET: "Moved to another stage of the pathway",
  PATIENT_ALERT_RAISED: "Alert raised", PATIENT_ALERT_ESCALATED: "Alert passed to the next contact", ESCALATION_PLAN_SET: "Saved an escalation plan", ESCALATION_PLAN_BLOCKED: "Plan refused: outside the safety limits",
};
const eventName = (e: PatientEvent) => EVENTS[e.type] ?? e.type.replace(/^MDT_/, "").replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());

const Fact = ({ label, children }: { label: string; children: ReactNode }) => <div><dt className="text-xs text-soft">{label}</dt><dd className="mt-0.5 text-sm">{children}</dd></div>;
const consent = (v: boolean | null) => (v === null ? "not asked yet" : v ? "yes" : "no");
const or = (s: string) => s || <span className="text-soft">Not recorded</span>;

function Header({ d, onEdit }: { d: Page; onEdit: (() => void) | null }) {
  const [more, setMore] = useState(d.limited);
  const c = d.card;
  if (!c) return (
    <Card className="flex flex-wrap items-center gap-3"><div className="mr-auto"><h1 className="text-2xl font-semibold text-plum-900">{d.patientRef}</h1><p className="mt-1 text-sm">This patient has records but no name or details yet.</p></div>
      {onEdit && <Button kind="primary" onClick={onEdit}>Add details</Button>}</Card>
  );
  const plan = d.plans.find((p) => p.status === "ACTIVE");
  const ward = c.pathways.some((p) => p.pathway === "virtual-ward");
  const roleOf = (roles: string[]) => roles.map((r) => TEAM_ROLES[r as TeamRole].label.toLowerCase()).join(", ");
  return (
    <Card>
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="mr-auto">
          <h1 className="text-2xl font-semibold text-plum-900">{c.name}</h1>
          <p className="mt-1 text-sm text-soft">{ageOn(c.bornOn, ukDate(new Date()))} years · {c.sex.toLowerCase()} · NHS {showNhs(c.nhsNumber)} · {d.patientRef}</p>
        </div>
        <div className="space-y-1.5 text-sm md:text-right">
          <p>{noAllergy(c) ? "No known allergies" : <Chip tone="bad" wrap>! Allergy: {c.allergies}</Chip>}</p>
          {c.respect && <p><b className="font-semibold">ReSPECT:</b> {c.respect}</p>}
        </div>
      </div>
      <dl className="mt-4 grid gap-x-6 gap-y-4 border-t border-line pt-4 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="Pathways">{c.pathways.map((p) => <span key={p.pathway} className="block"><b className="font-semibold">{PATHWAYS[p.pathway]}</b> {p.condition}</span>)}</Fact>
        <Fact label="Born">{day(c.bornOn)}</Fact>
        <Fact label="Care team">{d.careTeam.length ? d.careTeam.map((m) => <span key={m.memberId} className="block"><b className="font-semibold">{m.name}</b> {roleOf(m.roles)}</span>) : or("")}</Fact>
        {d.stay ? <Fact label="Monitoring ward"><b className="font-semibold">{WARDS[d.stay.ward].label}</b>, day {d.stay.day} of {d.stay.days}<br />Lead {d.stay.lead}{d.stay.steppedDown && <><br />Stepped down, waiting for the pathway to accept</>}<br /><a className={link} href={`#/wards/${encodeURIComponent(d.patientRef)}`}>See all wards</a></Fact>
          : d.loop?.admitted && d.loop.phase !== "CLOSED" && <Fact label="Monitoring ward"><b className="font-semibold">Infection</b>, admitted by the nurse</Fact>}
        {!d.limited && !d.stay && c && (!d.loop || d.loop.phase === "CLOSED") && <Fact label="Monitoring ward">Not on a ward. <a className={link} href={`#/wards/admit/${encodeURIComponent(d.patientRef)}`}>Admit</a></Fact>}
        {!d.limited && <Fact label="Escalation plan">{plan ? <>Version {plan.plan.version}, review by {ukDay(plan.plan.reviewDueUtc)}</> : d.record?.examplePlan ? "Version 2 from the prototype, not in force yet" : ward ? "No own plan. The standard ward limits apply." : "None. Not monitored by VTX."}</Fact>}
        {more && <>
          {(["phone", "address", "access", "communication", "nextOfKin", "gp"] as const).map((k) => <Fact key={k} label={CARD_LABELS[k]}>{or(c[k])}</Fact>)}
          <Fact label="Consent">Monitoring: {consent(c.consentMonitoring)}<br />Sharing with the GP: {consent(c.consentGpSharing)}</Fact>
        </>}
      </dl>
      <div className="mt-4 flex flex-wrap gap-2">
        {!d.limited && <Button aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Fewer details" : "More details"}</Button>}
        {onEdit && <Button onClick={onEdit}>Change details</Button>}
      </div>
    </Card>
  );
}

function Readings({ alerts }: { alerts: Alert[] }) {
  if (!alerts.length) return null;
  return (
    <Card><h2 className="font-semibold">Readings that raised an alert</h2>
      <ul className="mt-2 divide-y divide-line text-sm">{alerts.map((a) => {
        const e = a.latest ?? a.evaluation;
        const t = e.telemetry;
        return <li key={a.alertId} className="py-3"><b className="font-semibold">{TIERS[a.tier].label}</b>, {ukTime(e.evaluatedAtUtc)}<span className="block">SpO2 {t?.spo2 ?? "missing"}{t?.spo2 == null ? "" : "%"} · respiratory rate {t?.rr ?? "missing"} · heart rate {t?.hr ?? "missing"}</span>{e.cautions?.map((x) => <span key={x} className="block text-soft">{x}</span>)}</li>;
      })}</ul>
    </Card>
  );
}

function Results({ cases }: { cases: PatientCase[] }) {
  const shown = cases[0]?.readiness.checks.filter((c) => c.result || c.state === "MISSING") ?? [];
  if (!shown.length) return null;
  return (
    <Card><h2 className="font-semibold">Latest results</h2>
      <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">{shown.map(({ code, result: r }) => (
        <div key={code}><dt className="text-xs text-soft">{CHECKS[code].label}</dt><dd className="font-semibold">{!r ? <span className="text-warn">! Missing</span> : usable(r) === null ? <span className="text-warn">! Not usable</span> : `${r.value} ${CHECKS[code].unit}`}</dd>{r && <dd className="text-xs text-soft">{day(r.takenOn)}</dd>}</div>
      ))}</dl>
    </Card>
  );
}

function Cases({ cases, heading = "Sleep MDT cases" }: { cases: PatientCase[]; heading?: string }) {
  return (
    <Rows heading={heading} count={cases.length} empty="This patient has no sleep MDT case.">
      {cases.map((c) => <li key={c.caseId}><a href={`#/mdt/${c.caseId}`} className="grid min-h-11 gap-x-4 gap-y-1 py-3 hover:bg-plum-25 md:grid-cols-[minmax(0,1fr)_20rem]">
        <span><span className="block font-semibold">{c.question}</span><span className="block text-sm text-soft">Added {ukTime(c.addedAtUtc)}</span></span>
        <span className="text-sm">{c.decision ? <>{c.decision.track ? `Decided: Track ${c.decision.track}, ${TRACKS[c.decision.track]}` : "Brought back to the next meeting"}<span className="block text-soft">{c.decision.decidedBy.name}</span></>
          : c.listedLockUtc ? "On the list, waiting for a decision" : c.readiness.ready ? "Complete, waiting for the next list" : `On hold. Missing: ${c.readiness.missing.map((m) => CHECKS[m].label).join(", ")}`}</span>
      </a></li>)}
    </Rows>
  );
}

function Agendas({ d }: { d: Page }) {
  const open = d.agenda.filter((a) => !a.outcome).length;
  return (
    <Rows heading="On MDT agendas" count={d.agenda.length} sub={open > 1 ? "More than one meeting will discuss this patient." : undefined} empty="Not on an MDT agenda.">
      {d.agenda.map((a) => <li key={a.itemId}><a href={`#/meetings/${a.itemId}`} className="grid min-h-11 gap-x-4 gap-y-1 py-3 text-sm hover:bg-plum-25 md:grid-cols-[14rem_minmax(0,1fr)_14rem]">
        <span><b className="font-semibold">{PATHWAYS[a.pathway]}</b><span className="block text-soft">{ukTime(a.startsAtUtc)}. Chair {a.chair}</span></span>
        <span>{a.question}<span className="block text-soft">{a.by}</span></span>
        <span>{a.outcome ? <span className="text-ok">✓ {a.outcome}</span> : a.missing.length ? <span className="text-warn">! Still missing: {a.missing.join(", ")}</span> : "Ready for the meeting"}</span>
      </a></li>)}
    </Rows>
  );
}

/** The plan page's own card and form, for this patient only. */
function Plan({ d, me, onSaved }: { d: Page; me: Me; onSaved: () => Promise<unknown> }) {
  const rules = useGet<PlanData>("/mdt/plans");
  const team = useGet<Listed[]>("/mdt/team");
  const act = useAction(onSaved);
  const [editing, setEditing] = useState(false);
  if (!rules.data || !team.data) return <Loading error={rules.error ?? team.error} />;
  const canSet = team.data.some((m) => m.userId === me.userId && m.roles.includes("VIRTUAL_WARD_MD"));
  const active = d.plans.filter((p) => p.status === "ACTIVE");
  const ward = !!d.card?.pathways.some((p) => p.pathway === "virtual-ward");
  return (
    <div className="space-y-5">
      {act.problem}
      {editing && active[0] && <PlanForm from={active[0]} limits={rules.data.limits} team={team.data} act={act} onClose={() => setEditing(false)} />}
      {d.record?.examplePlan && <ExamplePlan p={d.record.examplePlan} />}
      {!active.length && !d.record?.examplePlan && (ward ? <StandardPlan /> : (
        <Card className="space-y-2">
          <h2 className="font-semibold">No escalation plan</h2>
          <p><b>! VTX is not monitoring this patient.</b> No readings are checked and no alert will be raised.</p>
          <p className="text-sm text-soft">Escalation plans cover the virtual ward only for now. Urgent concerns reach the team as tasks, and through the sleep MDT.</p>
        </Card>
      ))}
      {active.length > 0 && <Rows heading="Plan in force" count={active.length} empty="">
        {active.map((s) => <PlanCard key={s.planId} s={s} rule={rules.data!} name={d.card?.name} startOpen older={d.plans.filter((o) => o.status === "SUPERSEDED" && o.plan.episodeId === s.plan.episodeId)} team={team.data!} canSet={canSet} onChange={() => setEditing(true)} />)}
      </Rows>}
      {!active.length && ward && canSet && <p className="text-sm"><a className={link} href="#/plans">Write a plan on the Escalation plans page</a></p>}
    </div>
  );
}

type Tab = "summary" | "plan" | "mdt" | "activity" | Exclude<RecordTab, "readings">;
const TABS: Record<Tab, string> = { summary: "Summary", plan: "Escalation plan", session: RECORD_TABS.session, care: RECORD_TABS.care, medicines: RECORD_TABS.medicines, "mental-health": RECORD_TABS["mental-health"], rehab: RECORD_TABS.rehab, mdt: "Sleep MDT", activity: "Activity" };
/** A tab with nothing behind it is not shown. */
const hasTab = (d: Page, t: Tab) => (t === "mdt" ? d.cases.length > 0 : t === "session" && d.loop?.rehab ? true : t in RECORD_TABS ? !!d.record?.tabs[t as RecordTab] : true);

export function PatientPage({ patientRef, me }: { patientRef: string; me: Me }) {
  const { data: d, error, reload } = useGet<Page>(`/mdt/patients/${encodeURIComponent(patientRef)}`);
  const act = useAction(reload);
  const [chosen, setTab] = useState<Tab | null>(null);
  const [editing, setEditing] = useState(false);
  const [sent, setSent] = useState<NextHolder | null>(null);
  useEffect(() => { const id = setInterval(() => void reload(), 30_000); return () => clearInterval(id); }, [reload]);
  // Whoever has the next step of the rehab decision starts on it. Decided once, so the page never jumps.
  useEffect(() => { if (d) setTab((t) => t ?? (d.loop?.phase === "CLOSED" && d.loop.rehab?.holder?.mine ? "session" : "summary")); }, [d]);
  const tab = chosen ?? "summary";
  const visiting = !me.permissions.includes("task:work");
  const back = <a className={`inline-flex min-h-11 items-center text-sm ${link}`} href={visiting ? "#/today" : "#/patients"}>{visiting ? "Back to Today" : "All patients"}</a>;
  const recorded = sent && (error || !d?.loop?.holder?.mine) && <Note tone="ok"><span className="flex flex-wrap items-center gap-3">✓ Recorded. {sent.name ? `Now with ${sent.name}.` : "! Nobody can take the next step. Tell the MDT coordinator."}{!d?.loop || error ? <DemoNext next={sent} /> : null}</span></Note>;
  // Visiting staff may not read the page once their visit is sent.
  if (visiting && sent && error) return <div className="space-y-3">{back}{recorded}</div>;
  if (!d) return <div>{back}<Loading error={error} /></div>;
  const names = d.card ? { [d.patientRef]: d.card.name } : {};
  const level = LEVELS[d.level];
  // The care loop shows its own step, so the list has only the rest.
  const tasks = d.tasks.filter((t) => !t.loopStep || !d.loop);
  const waiting = d.cases.filter((c) => !c.decision);
  return (
    <div className="space-y-5">
      <div>{back}{editing
        ? <PatientForm patientRef={d.patientRef} version={d.version} card={d.card} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void reload(); }} />
        : <Header d={d} onEdit={d.limited ? null : () => setEditing(true)} />}</div>
      {error && <Note tone="bad">This page may be out of date. {error}</Note>}
      {act.problem}
      {!d.limited && !editing && <div role="group" aria-label="Parts of the record" className="flex flex-wrap gap-x-6 border-b border-line">
        {(Object.keys(TABS) as Tab[]).filter((t) => hasTab(d, t)).map((t) => <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}
          className={`-mb-px min-h-11 border-b-2 text-sm ${tab === t ? "border-plum-600 font-semibold text-plum-600" : "border-transparent text-soft hover:text-ink"}`}>{TABS[t]}</button>)}
      </div>}
      {!editing && tab === "summary" && <>
        {recorded}
        {d.loop && <CareLoop d={d} act={act} onSent={setSent} onTab={setTab} />}
        {d.stay && <Episode s={d.stay} name={d.card?.name ?? d.patientRef} act={act} onPage />}
        {d.level !== "NONE" && (!d.loop || d.loop.phase === "CLOSED") && <Note tone={level.tone}><b>{level.icon} {level.label}.</b> {d.why}</Note>}
        <Rows heading={d.limited ? "Your visits" : d.loop ? "Other work for this patient" : "Needs action"} count={tasks.length} empty={waiting.length ? "No tasks are open for this patient." : "Nothing is open for this patient."}>
          {tasks.map((t) => <TaskRow key={t.taskId} t={t} names={names} alert={d.alerts.find((a) => a.taskId === t.taskId)} mine={d.myMemberId !== null && t.ownerId === d.myMemberId} coordinator={false} team={[]} act={act} />)}
        </Rows>
        <BookedFor patientRef={d.patientRef} />
        {waiting.length > 0 && <Cases cases={waiting} heading="Waiting for the sleep MDT" />}
        {!d.limited && d.card && <><Agendas d={d} /><p className="text-sm"><a className={link} href={`#/meetings/add/${encodeURIComponent(d.patientRef)}`}>Put {d.card.name} on an MDT agenda</a></p></>}
        {d.custody.some((c) => !c.outcome && !c.now.length) && <Note tone="warn"><b>! Nobody is responsible for the next step.</b> <button type="button" className={link} onClick={() => setTab("activity")}>See who did what</button></Note>}
        {!!d.record?.facts.length && <Card><dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">{d.record.facts.map((f) => <Fact key={f.label} label={f.label}>{f.text}</Fact>)}</dl></Card>}
        <Readings alerts={d.alerts} />
        {d.record?.trend && <Trend t={d.record.trend} />}
        <Tables list={d.record?.tabs.readings} />
        <Results cases={d.cases} />
        {d.done.length > 0 && <Rows heading="Done" count={d.done.length} empty="">{d.done.map((t) => <li key={t.taskId} className="py-3 text-sm"><b className="font-semibold">{t.title}</b><span className="block">{t.closingNote}</span><span className="block text-soft">{ukTime(t.closedAtUtc!)}</span></li>)}</Rows>}
      </>}
      {!editing && tab === "session" && d.loop?.rehab && <Rehab r={d.loop.rehab} patientRef={d.patientRef} act={act} />}
      {/* The rehab decision lists the same sessions, with what happens to each. */}
      {!editing && PROTOCOL_OF[tab as RecordTab] && <ProtocolChecks key={tab} d={d} id={PROTOCOL_OF[tab as RecordTab]!} />}
      {!editing && tab in RECORD_TABS && <Tables list={d.record?.tabs[tab as RecordTab]?.filter((t) => !(tab === "session" && d.loop?.rehab && t.title === "Sessions"))} />}
      {!editing && tab === "plan" && <Plan d={d} me={me} onSaved={reload} />}
      {!editing && tab === "mdt" && <Cases cases={d.cases} />}
      {!editing && tab === "activity" && <><Custody d={d} act={act} /><Card><h2 className="font-semibold">Activity</h2><p className="mt-1 text-sm text-soft">The newest 50 events, including who opened this page.</p>
        <ul className="mt-2 divide-y divide-line text-sm">{d.activity.map((e, i) => <li key={i} className="grid gap-x-4 py-2 sm:grid-cols-[11rem_minmax(0,1fr)_14rem]"><span className="text-soft">{ukTime(e.atUtc)}</span><span>{eventName(e)}</span><span className="text-soft">{e.by}</span></li>)}</ul></Card></>}
      <WalkBar d={d} who={`${me.name}, ${me.jobTitle}`} />
    </div>
  );
}
