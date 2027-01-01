import { WARD_TASKS } from "@vtx/mod-01-mdt/caseload-model";
import { useEffect, useState } from "react";
import type { Alert, Queues as BaseQueues, QueuedTask } from "@vtx/mod-01-mdt";
import { laterThanStandard, STANDARD, TIERS } from "@vtx/mod-01-mdt/limits";
import { HOLD_ROLES } from "@vtx/mod-01-mdt/readiness";
import { PATHWAYS, TEAM_ROLES, type PathwayKey, type TeamRole } from "@vtx/mod-01-mdt/roles";
import { post, type Me } from "../api";
import { Button, Card, Chip, Loading, Note, Title, useGet } from "../ui";
import { Field, field, inHours, named, NoteForm, OpenRow, patientLink, Rows, ukTime, UNAVAILABLE, useAction, type Listed } from "./shared";

export type QueueData = BaseQueues & { alerts: Alert[]; names: Record<string, string> };
type Act = ReturnType<typeof useAction>;
type Form = "complete" | "hand-back" | "cancel" | "assign" | null;

/** The alert, the reading, and the plan it was judged against, together (E3.2). */
function AlertDetail({ a }: { a: Alert }) {
  const e = a.evaluation;
  const reading = (r: typeof e) => r.telemetry ? `SpO2 ${r.telemetry.spo2 ?? "missing"}${r.telemetry.spo2 === null ? "" : "%"} · respiratory rate ${r.telemetry.rr ?? "missing"} · heart rate ${r.telemetry.hr ?? "missing"}` : "Readings not supplied";
  const used = e.effectiveThresholds;
  return (
    <div className="mt-2 space-y-1 rounded-lg border border-line bg-plum-25 p-3 text-sm">
      <p><b>{reading(e)}</b> · {ukTime(e.evaluatedAtUtc)}</p>
      {used && <p>Judged against: SpO2 red at {used.spo2Red}% or below, respiratory rate amber at {used.rrAmber} or above. {laterThanStandard(used) && <b>Later than the standard {STANDARD.spo2Red}% and {STANDARD.rrAmber}.</b>}</p>}
      <p>{a.planVersion ? <a className="text-plum-600 underline" href="#/plans">Escalation plan version {a.planVersion}</a> : <b>No escalation plan for this patient. Default contacts used.</b>}</p>
      <p>Contacts: {a.contacts.map((c, i) => <span key={i}>{i > 0 && ", then "}{i === a.step ? <b>{TEAM_ROLES[c.role].label} ({c.responseSlaMinutes} min, asked now)</b> : `${TEAM_ROLES[c.role].label} (${c.responseSlaMinutes} min)`}</span>)}</p>
      {a.latest && <p>{a.repeats} more {a.repeats === 1 ? "reading" : "readings"} since. Latest: <b>{a.latest.tier === "GREEN_STABLE" ? "Green" : TIERS[a.latest.tier].label}</b>, {reading(a.latest)}</p>}
      {(a.latest ?? e).cautions?.map((c) => <p key={c} className="text-warn">! {c}</p>)}
      <p className="text-xs text-soft">Rule {e.ruleId} v{e.semanticVersion}. An alert is not a diagnosis.</p>
    </div>
  );
}

export function TaskRow({ t, names, alert, mine, coordinator, team, act }: { t: QueuedTask; names: Record<string, string>; alert: Alert | undefined; mine: boolean; coordinator: boolean; team: Listed[]; act: Act }) {
  const [form, setForm] = useState<Form>(null);
  const [to, setTo] = useState("");
  const onPatientPage = window.location.hash === patientLink(t.patientRef);
  const url = `/mdt/tasks/${t.taskId}`;
  const send = (path: string, body: object = {}) => act.run(() => post(`${url}/${path}`, body)).then((ok) => { if (ok) setForm(null); });
  const able = team.filter((m) => m.onDuty && m.userId && m.memberId !== t.ownerId && m.roles.includes(t.role) && m.pathways.includes(t.pathway) && ["CLEAR", "NOT_NEEDED"].includes(m.registrationState));
  const hold = !!t.caseId && HOLD_ROLES.some((r) => r === t.role); // closes itself when the results are in
  const onWard = WARD_TASKS.includes(t.title) && ["Monitoring ward", "Episode plan"].includes(t.createdBy.name); // closes itself when the review is recorded
  const note = { busy: act.busy, onClose: () => setForm(null) };
  const accept = mine && t.status === "OFFERED" ? "Accept" : t.canTake ? "Take" : null;
  const owner = !t.ownerName ? "No owner" : t.status === "ACCEPTED" ? (mine ? "Accepted by you" : `With ${t.ownerName}`) : `Offered to ${mine ? "you" : t.ownerName}`;
  return (
    <OpenRow title={t.title} sub={onPatientPage ? TEAM_ROLES[t.role].label : `${named(names, t.patientRef)} · ${TEAM_ROLES[t.role].label}`} startOpen={mine && !!alert}
      status={<>
        {t.priority === "URGENT" && <Chip tone="bad">▲ Urgent</Chip>}
        {t.attention.includes("OVERDUE") && <Chip tone="bad">! Overdue</Chip>}
        {t.attention.includes("NOT_ACCEPTED_IN_TIME") && <Chip tone="bad">! Nobody accepted in time</Chip>}
        {t.attention.includes("NO_COVER") && <Chip tone="warn">? No cover</Chip>}
        {t.ownerUnavailable && <Chip tone="warn">! Owner {UNAVAILABLE[t.ownerUnavailable]}</Chip>}
      </>}
      meta={<><span className="block">Due {ukTime(t.dueAtUtc)}</span><span className="block text-soft">{owner}</span></>}
      action={accept && <Button kind="primary" disabled={act.busy} onClick={() => void send("accept")}>{accept}</Button>}>
      <p className="text-soft">{t.episodeRef} · {PATHWAYS[t.pathway]} · {t.routingReason}</p>
      {onWard && <p><a className="text-plum-600 underline underline-offset-2" href={`#/wards/${encodeURIComponent(t.patientRef)}`}>Record this on the Monitoring wards page</a></p>}
      {t.loopStep && <p><a className="text-plum-600 underline underline-offset-2" href={patientLink(t.patientRef)}>Do this step on the patient's page</a></p>}
      {!t.loopStep && names[t.patientRef] && !onPatientPage && <p><a className="text-plum-600 underline underline-offset-2" href={patientLink(t.patientRef)}>Open {names[t.patientRef]}'s page</a></p>}
      {t.notes.map((n) => <p key={n.atUtc}>{n.kind === "MOVED" ? "Moved" : n.kind === "HANDOVER" ? "Handover" : "Handed back"} by {n.by}: {n.text}</p>)}
      {alert && <AlertDetail a={alert} />}
      {t.caseId && <p><a className="text-plum-600 underline underline-offset-2" href={`#/mdt/${t.caseId}`}>{hold ? "Record the results on the case" : "Open the case"}</a>{hold && ". This task then closes by itself."}</p>}
      <div className="flex flex-wrap gap-2">
        {mine && t.status === "ACCEPTED" && !hold && !t.loopStep && !onWard && <Button kind="primary" onClick={() => setForm("complete")}>Complete</Button>}
        {mine && <Button onClick={() => setForm("hand-back")}>Hand back</Button>}
        {coordinator && <Button onClick={() => setForm("assign")}>Give to someone</Button>}
        {coordinator && !t.alertId && !hold && !t.loopStep && !onWard && <Button onClick={() => setForm("cancel")}>Cancel task</Button>}
      </div>
      {form === "complete" && <NoteForm {...note} label="What was done?" action="Mark as done" onSubmit={(n) => void send("complete", { note: n })} />}
      {form === "hand-back" && <NoteForm {...note} label="Why are you handing this back?" action="Hand back" onSubmit={(n) => void send("hand-back", { note: n })} />}
      {form === "cancel" && <NoteForm {...note} label="Why is this being cancelled?" action="Cancel task" onSubmit={(n) => void send("cancel", { note: n })} />}
      {form === "assign" && (able.length
        ? <NoteForm {...note} label="Reason" action="Give task" onSubmit={(n) => void send("assign", { memberId: to, note: n })}>
            <Field label="Person"><select required className={field} value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose…</option>{able.map((m) => <option key={m.memberId} value={m.memberId}>{m.name}</option>)}</select></Field>
          </NoteForm>
        : <div className="mt-3"><Note tone="warn">Nobody else with this role is on duty with a clear register check. Change that in the <a className="underline" href="#/team">team directory</a>.</Note></div>)}
    </OpenRow>
  );
}

/** On or off duty decides whether new work is offered, so every work page starts with it. */
export function Duty({ me, act }: { me: QueueData["me"]; act: Act }) {
  if (!me) return <Note tone="warn">You are not in the team directory, so no work can be offered to you. Ask the MDT coordinator to add you.</Note>;
  const onDuty = me.onDutyUntilUtc && new Date(me.onDutyUntilUtc) > new Date() ? me.onDutyUntilUtc : null;
  const duty = (until: string | null) => void act.run(() => post(`/mdt/team/${me.memberId}/duty`, { until }));
  return (
    <Card className="flex flex-wrap items-center gap-3">
      <p className="mr-auto text-sm">{onDuty ? <>You are <b>on duty</b> until {ukTime(onDuty)}.</> : <>You are <b>off duty</b>. New work will not be offered to you.</>}</p>
      {onDuty ? <Button disabled={act.busy} onClick={() => duty(null)}>Go off duty</Button>
        : [8, 12].map((h) => <Button key={h} kind="primary" disabled={act.busy} onClick={() => duty(inHours(h))}>On duty for {h} hours</Button>)}
    </Card>
  );
}

const List = ({ heading, sub, items, empty, ...row }: { heading: string; sub?: string; items: QueuedTask[]; empty: string; me: string | undefined; coordinator: boolean; team: Listed[]; act: Act; alerts: Alert[]; names: Record<string, string> }) => (
  <Rows heading={heading} count={items.length} empty={empty} {...(sub ? { sub } : {})}>
    {items.map((t) => <TaskRow key={t.taskId} t={t} names={row.names} alert={row.alerts.find((a) => a.taskId === t.taskId)} mine={!!row.me && t.ownerId === row.me} coordinator={row.coordinator} team={row.team} act={row.act} />)}
  </Rows>
);

const NEW = { patientRef: "", episodeRef: "", title: "", role: "" as TeamRole | "", pathway: "" as PathwayKey | "", priority: "" as "URGENT" | "ROUTINE" | "", dueAt: "" };
/** `start` is given when the next step of an episode is passed on: the patient and episode are then fixed. */
export function NewTask({ act, onClose, start }: { act: Act; onClose: () => void; start?: Partial<typeof NEW> }) {
  const [f, set] = useState({ ...NEW, ...start });
  const on = (k: keyof typeof f) => (e: { target: { value: string } }) => set({ ...f, [k]: e.target.value });
  const submit = () => act.run(() => post("/mdt/tasks", { ...f, dueAt: new Date(f.dueAt).toISOString() })).then((ok) => { if (ok) onClose(); });
  return (
    <Card><h2 className="font-semibold">{start ? "Pass to the next person" : "New task"}</h2>
      <form className="mt-3 grid gap-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {!start && <>
        <Field label="Patient reference (made-up patients only)"><input required className={field} maxLength={60} value={f.patientRef} onChange={on("patientRef")} /></Field>
        <Field label="Episode reference"><input required className={field} maxLength={60} value={f.episodeRef} onChange={on("episodeRef")} /></Field>
        </>}
        <div className="md:col-span-2"><Field label="What is needed?"><input required className={field} maxLength={300} value={f.title} onChange={on("title")} /></Field></div>
        <Field label="Role that should do it"><select required className={field} value={f.role} onChange={on("role")}><option value="">Choose…</option>{Object.entries(TEAM_ROLES).map(([id, r]) => <option key={id} value={id}>{r.label}</option>)}</select></Field>
        <Field label="Pathway"><select required className={field} value={f.pathway} onChange={on("pathway")}><option value="">Choose…</option>{Object.entries(PATHWAYS).map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select></Field>
        <Field label="Priority"><select required className={field} value={f.priority} onChange={on("priority")}><option value="">Choose…</option><option value="URGENT">Urgent</option><option value="ROUTINE">Routine</option></select></Field>
        <Field label="Due (this computer's time)"><input required type="datetime-local" className={field} value={f.dueAt} onChange={on("dueAt")} /></Field>
        <div className="flex gap-2 md:col-span-2"><Button kind="primary" type="submit" disabled={act.busy}>{start ? "Pass it on" : "Add and route"}</Button><Button onClick={onClose}>Close</Button></div>
      </form>
    </Card>
  );
}

export function Queues({ me }: { me: Me }) {
  const { data, error, reload } = useGet<QueueData>("/mdt/queues");
  const team = useGet<Listed[]>("/mdt/team");
  const act = useAction(() => Promise.all([reload(), team.reload()]));
  const [adding, setAdding] = useState(false);
  // New work and expired duty show up without a refresh.
  useEffect(() => { const id = setInterval(() => void reload(), 30_000); return () => clearInterval(id); }, [reload]);
  if (!data) return <Loading error={error} />;
  const row = { me: data.me?.memberId, coordinator: me.permissions.includes("task:coordinate"), team: team.data ?? [], act, alerts: data.alerts, names: data.names };
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Title>My queue</Title>
        <Button onClick={() => setAdding(true)}>New task</Button>
      </div>
      {error && <Note tone="bad">This list may be out of date. {error}</Note>}
      {act.problem}
      <Duty me={data.me} act={act} />
      {adding && <NewTask act={act} onClose={() => setAdding(false)} />}
      <List {...row} heading="Needs you" items={[...data.mine, ...data.roleQueue.filter((t) => t.canTake)]} empty="Nothing is waiting for you." />
      {data.needsAttention && <List {...row} heading="Needs someone to step in" sub="No cover, not accepted in time, overdue, or the owner cannot do it now." items={data.needsAttention} empty="Everything has an owner and is on time." />}
      <List {...row} heading="With others" sub="Open work for your roles that a colleague has." items={data.roleQueue.filter((t) => !t.canTake)} empty="Nothing else is open for your roles." />
    </div>
  );
}
