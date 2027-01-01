/** The first page for anyone with work of their own: what needs them now, then later today, then after. */
import { useEffect, useState, type ReactNode } from "react";
import type { MdtList, Meetings, PatientRow, QueuedTask } from "@vtx/mod-01-mdt";
import { ageOn, LEVELS } from "@vtx/mod-01-mdt/patient-card";
import { ukDate } from "@vtx/mod-01-mdt/readiness";
import { PATHWAY_IDS, PATHWAYS } from "@vtx/mod-01-mdt/roles";
import { post, type Me } from "../api";
import { Button, Card, Chip, Loading, Note, Title, useGet } from "../ui";
import { BookedToday } from "./Week";
import { Duty, TaskRow, type QueueData } from "./Queues";
import { Field, field, named, patientLink, Rows, ukTime, useAction, type Listed } from "./shared";

const london = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...o, timeZone: "Europe/London" }).format(d);
const day = (d: Date) => london(d, { dateStyle: "short" });
const byTime = (a: QueuedTask, b: QueuedTask) => a.dueAtUtc.localeCompare(b.dueAtUtc);
const link = "font-semibold text-plum-600 underline underline-offset-2";

/** Work not yet accepted, urgent, or late comes first. The rest is split by the day it is due in the UK. */
export function sortToday(tasks: QueuedTask[], now: Date) {
  const urgent = (t: QueuedTask) => t.status === "OFFERED" || t.priority === "URGENT" || t.attention.length > 0;
  const rest = tasks.filter((t) => !urgent(t)).sort(byTime);
  const today = (t: QueuedTask) => day(new Date(t.dueAtUtc)) === day(now);
  return {
    now: tasks.filter(urgent).sort((a, b) => Number(b.priority === "URGENT") - Number(a.priority === "URGENT") || byTime(a, b)),
    later: rest.filter(today), after: rest.filter((t) => !today(t)),
  };
}

function SleepMdt() {
  const { data, error } = useGet<MdtList>("/mdt/list");
  const missing = data?.cases.filter((c) => c.missing.length > 0).length ?? 0;
  return (
    <Card>
      <h2 className="font-semibold">Sleep MDT</h2>
      {data
        ? <p className="mt-1 text-sm">The next list closes {ukTime(data.nextLockUtc)}. {data.cases.length} {data.cases.length === 1 ? "case is" : "cases are"} waiting{missing > 0 && <>, and <b>{missing} {missing === 1 ? "has" : "have"} results missing</b></>}. <a className={link} href="#/mdt">Open the list</a></p>
        : <p className="mt-1 text-sm text-soft">{error ? `The list could not be loaded. ${error}` : "Loading…"}</p>}
    </Card>
  );
}

/** The MDT meetings this person is part of, and the patients that wait for their input. */
function MyMeetings() {
  const { data } = useGet<Meetings>("/mdt/meetings");
  const mine = data?.meetings.filter((m) => m.mine && m.items.some((i) => !i.outcome)) ?? [];
  if (!mine.length) return null;
  return (
    <Card><h2 className="font-semibold">Your MDT meetings</h2>
      <ul className="mt-2 divide-y divide-line text-sm">{mine.map((m) => {
        const asked = m.items.filter((i) => !i.outcome && i.needs.some((n) => n.mine && !n.inputs.length)), open = m.items.filter((i) => !i.outcome).length;
        return <li key={m.meetingId} className="py-3"><a className={link} href={`#/meetings/${m.items.find((i) => !i.outcome)!.itemId}`}>{PATHWAYS[m.pathway]}</a>, {ukTime(m.startsAtUtc)}<span className="block text-soft">{open} {open === 1 ? "patient" : "patients"} to decide{m.isChair && ". You are the chair"}</span>
          {asked.length > 0 && <span className="block text-warn">! Your input is needed for {asked.map((i) => i.name ?? i.patientRef).join(", ")}</span>}</li>;
      })}</ul></Card>
  );
}

const clock = (iso: string) => london(new Date(iso), { hour: "2-digit", minute: "2-digit" });
/** A time today, or the day as well when it is another day. */
const due = (iso: string, now: Date) => (day(new Date(iso)) === day(now) ? clock(iso) : ukTime(iso));
type Act = ReturnType<typeof useAction>;

const Tile = ({ n, label, to }: { n: number; label: string; to: string }) => <a href={to} className="block rounded-xl hover:bg-plum-25"><Card className="h-full !bg-transparent !py-3"><b className="block text-2xl font-semibold">{n}</b><span className="text-sm text-soft">{label}</span></Card></a>;

/** One patient to look at. The whole row opens their page. */
function Attention({ p, right, sub }: { p: PatientRow; right: ReactNode; sub: string }) {
  const l = LEVELS[p.level];
  return (
    <li><a href={patientLink(p.patientRef)} className="grid items-center gap-x-4 gap-y-1 py-3 hover:bg-plum-25 sm:grid-cols-[6rem_minmax(0,1fr)_auto]">
      <span><Chip tone={l.tone}>{l.icon} {l.label}</Chip></span>
      <span className="min-w-0"><b className="font-semibold">{p.card?.name ?? p.patientRef}</b>{p.card && <span className="text-sm text-soft"> {ageOn(p.card.bornOn, ukDate(new Date()))} · {p.card.pathways.map((x) => PATHWAYS[x.pathway]).join(", ")}</span>}<span className="block text-sm">{sub}</span></span>
      <span className="text-sm sm:text-right">{right}</span>
    </a></li>
  );
}

/** Work passes to one named person who is on duty, each item with a note. */
function Handover({ data, act, until }: { data: QueueData; act: Act; until: string | null }) {
  const [open, setOpen] = useState(false);
  const team = useGet<Listed[]>("/mdt/team");
  const [to, setTo] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const can = (m: Listed, t: QueuedTask) => m.onDuty && !!m.userId && m.active && m.roles.includes(t.role) && m.pathways.includes(t.pathway) && ["CLEAR", "NOT_NEEDED"].includes(m.registrationState);
  const people = (team.data ?? []).filter((m) => m.memberId !== data.me?.memberId && data.mine.some((t) => can(m, t)));
  const person = people.find((m) => m.memberId === to);
  const items = person ? data.mine.filter((t) => can(person, t)) : [];
  const ready = items.filter((t) => notes[t.taskId]?.trim());
  const send = () => void act.run(() => post("/mdt/handover", { to, items: ready.map((t) => ({ taskId: t.taskId, note: notes[t.taskId] })) })).then((ok) => { if (ok) { setOpen(false); setNotes({}); setTo(""); } });
  return (
    <Card>
      <h2 className="font-semibold">{until ? `Handover at ${clock(until)}` : "Handover"}</h2>
      <p className="mt-1 text-sm text-soft">Pass the items you still own to the next person, with what was done and what is next.</p>
      {!data.mine.length ? <p className="mt-2 text-sm">You have nothing to hand over.</p>
        : !open ? <Button className="mt-3" onClick={() => { void team.reload(); setOpen(true); }}>Hand over {data.mine.length} {data.mine.length === 1 ? "item" : "items"}</Button>
        : <form className="mt-3 space-y-4" onSubmit={(e) => { e.preventDefault(); send(); }}>
            {team.error && <Note tone="bad">{team.error}</Note>}
            {team.data && !people.length && <Note tone="warn">Nobody who can take your work is on duty. The next person goes on duty first. If nobody is coming, tell the MDT coordinator.</Note>}
            {people.length > 0 && <Field label="Who is taking over?"><select required className={field} value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose…</option>{people.map((m) => <option key={m.memberId} value={m.memberId}>{m.name}</option>)}</select></Field>}
            {items.map((t) => <Field key={t.taskId} label={`${named(data.names, t.patientRef)}: ${t.title}`}><textarea rows={2} maxLength={2000} placeholder="What was done, and what is next" className={`${field} py-2`} value={notes[t.taskId] ?? ""} onChange={(e) => setNotes({ ...notes, [t.taskId]: e.target.value })} /></Field>)}
            {person && <p className="text-sm text-soft">{data.mine.length - ready.length > 0 ? `${data.mine.length - ready.length} of ${data.mine.length} stay with you: no note, or not work ${person.name} can do.` : `Everything goes to ${person.name}.`}</p>}
            <div className="flex gap-2"><Button kind="primary" type="submit" disabled={act.busy || !ready.length}>Hand over{ready.length ? ` ${ready.length}` : ""}</Button><Button onClick={() => setOpen(false)}>Close</Button></div>
          </form>}
    </Card>
  );
}

/** For staff who see the whole list. Layout of the V3.1 prototype. Every number is counted from the records. */
function TeamToday({ data, patients, act, now }: { data: QueueData; patients: PatientRow[]; act: Act; now: Date }) {
  const mineOn = data.me?.pathways ?? [];
  const mine = patients.filter((p) => p.card?.pathways.some((x) => mineOn.includes(x.pathway)));
  const work = [...data.mine, ...data.roleQueue.filter((t) => t.canTake)];
  const flagged = patients.filter((p) => p.level !== "NONE");
  const needsYou = flagged.flatMap((p) => { const t = work.filter((x) => x.patientRef === p.patientRef).sort(byTime)[0]; return t ? [{ p, t }] : []; });
  const others = flagged.filter((p) => mine.includes(p) && !needsYou.some((n) => n.p === p));
  const end = (t: QueuedTask) => new Date(t.dueAtUtc) <= now || day(new Date(t.dueAtUtc)) === day(now);
  const today = data.mine.filter(end).sort(byTime), after = data.mine.length - today.length;
  const late = mine.filter((p) => p.next?.dueAtUtc && new Date(p.next.dueAtUtc) <= now).length;
  return <>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Tile n={mine.length} label="patients on your pathways" to="#/alerts/all" /><Tile n={mine.filter((p) => p.level === "URGENT" || p.level === "REVIEW").length} label="urgent or to review" to="#/alerts/action" />
      <Tile n={mine.filter((p) => p.level === "NO_DATA").length} label="with no data" to="#/alerts/no-data" /><Tile n={late} label="with overdue work" to="#/alerts/overdue" />
    </div>
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
      <div className="space-y-5">
        <Rows heading="Needs you" count={needsYou.length} sub="You own the next step." empty="No patient is waiting for you.">{needsYou.map(({ p, t }) => <Attention key={p.patientRef} p={p} sub={p.why || t.title}
          right={<><b className={`block font-semibold ${new Date(t.dueAtUtc) <= now ? "text-bad" : ""}`}>{new Date(t.dueAtUtc) <= now ? "! Overdue, " : "Due "}{due(t.dueAtUtc, now)}</b><span className="block text-soft">{t.canTake ? "No owner now" : t.status === "OFFERED" ? "You, not accepted yet" : "You"}</span></>} />)}</Rows>
        <Rows heading="With others" count={others.length} sub="Someone else owns the next step. Watch the time." empty="Nobody else is working on an alert on your pathways.">{others.map((p) => <Attention key={p.patientRef} p={p} sub={p.why || p.next?.title || ""}
          right={p.next ? <>{p.next.dueAtUtc && <b className={`block font-semibold ${new Date(p.next.dueAtUtc) <= now ? "text-bad" : ""}`}>{new Date(p.next.dueAtUtc) <= now ? "! Overdue, " : "Due "}{due(p.next.dueAtUtc, now)}</b>}<span className="block text-soft">{p.next.owner ?? (p.next.dueAtUtc ? "! Nobody" : p.next.title)}</span></> : <span className="text-warn">! No next step</span>} />)}</Rows>
      </div>
      <div className="space-y-5">
        <BookedToday />
        <Card><h2 className="font-semibold">Your tasks today ({today.length})</h2>
          {today.length ? <ul className="mt-2 divide-y divide-line text-sm">{today.map((t) => (
            <li key={t.taskId} className="grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-start gap-x-2 py-3"><b className={`font-semibold ${new Date(t.dueAtUtc) <= now ? "text-bad" : ""}`}>{clock(t.dueAtUtc)}{new Date(t.dueAtUtc) <= now && <span className="block text-xs">! Overdue</span>}</b>
              <span><a href={patientLink(t.patientRef)} className="hover:underline">{t.title}</a><span className="block text-soft">{data.names[t.patientRef] ?? t.patientRef}</span></span>
              {t.status === "OFFERED" ? <Button disabled={act.busy} aria-label={`Accept ${t.title}`} onClick={() => void act.run(() => post(`/mdt/tasks/${t.taskId}/accept`))}>Accept</Button> : <span className="text-soft">Accepted</span>}</li>
          ))}</ul> : <p className="mt-2 text-sm">Nothing is due today.</p>}
          {after > 0 && <p className="mt-2 text-sm"><a className={link} href="#/queue">{after} more after today</a></p>}</Card>
        <Handover data={data} act={act} until={data.me?.onDutyUntilUtc && new Date(data.me.onDutyUntilUtc) > now ? data.me.onDutyUntilUtc : null} />
        <MyMeetings />
      </div>
    </div>
  </>;
}

export function Today({ me }: { me: Me }) {
  return me.permissions.includes("task:work") ? <WholeTeam /> : <Visits />;
}

function WholeTeam() {
  const { data, error, reload } = useGet<QueueData>("/mdt/queues");
  const patients = useGet<PatientRow[]>("/mdt/patients");
  const all = patients.reload;
  const act = useAction(() => Promise.all([reload(), all()]));
  useEffect(() => { const id = setInterval(() => { void reload(); void all(); }, 30_000); return () => clearInterval(id); }, [reload, all]);
  if (!data || !patients.data) return <Loading error={error ?? patients.error} />;
  const now = new Date(), on = data.me?.pathways ?? [];
  const problem = error ?? patients.error;
  const onDuty = !!data.me?.onDutyUntilUtc && new Date(data.me.onDutyUntilUtc) > now;
  return (
    <div className="space-y-5">
      <Title sub={`${london(now, { weekday: "long", day: "numeric", month: "long" })}${on.length ? ` · ${on.length === PATHWAY_IDS.length ? "all pathways" : on.map((p) => PATHWAYS[p]).join(", ")}` : ""}`}>Today</Title>
      {problem && <Note tone="bad">This page may be out of date. {problem}</Note>}
      {act.problem}
      {/* Off duty, this is the first thing to sort out. On duty, it can wait at the foot. */}
      {!onDuty && <Duty me={data.me} act={act} />}
      <TeamToday data={data} patients={patients.data} act={act} now={now} />
      {data.needsAttention && data.needsAttention.length > 0 && (
        <Card><h2 className="font-semibold">Needs someone to step in ({data.needsAttention.length})</h2>
          <p className="mt-1 text-sm">Work in the team with no cover, or that is late. <a className={link} href="#/queue">Open the queue</a></p></Card>
      )}
      {on.includes("sleep") && <SleepMdt />}
      {onDuty && <Duty me={data.me} act={act} />}
    </div>
  );
}

/** Healthcare assistants and community nurses work from their own visits. */
function Visits() {
  const { data, error, reload } = useGet<QueueData>("/mdt/queues");
  const act = useAction(reload);
  useEffect(() => { const id = setInterval(() => void reload(), 30_000); return () => clearInterval(id); }, [reload]);
  if (!data) return <Loading error={error} />;
  const now = new Date();
  const lists = sortToday(data.mine, now);
  const rows = (items: QueuedTask[]) => items.map((t) => (
    <TaskRow key={t.taskId} t={t} names={data.names} alert={data.alerts.find((a) => a.taskId === t.taskId)} mine coordinator={false} team={[]} act={act} />
  ));
  return (
    <div className="space-y-5">
      <Title sub={london(now, { weekday: "long", day: "numeric", month: "long" })}>Today</Title>
      {error && <Note tone="bad">This page may be out of date. {error}</Note>}
      {act.problem}
      <Duty me={data.me} act={act} />
      <p className="text-sm text-soft">Record readings in the VTX HCA app, which checks the patient's barcode. Here you accept your visits and say what was done.</p>
      <BookedToday />
      <Rows heading="Needs you now" count={lists.now.length} empty="Nothing is waiting for you right now.">{rows(lists.now)}</Rows>
      <Rows heading="Later today" count={lists.later.length} empty="Nothing else is due today.">{rows(lists.later)}</Rows>
      {lists.after.length > 0 && <Rows heading="After today" count={lists.after.length} empty="">{rows(lists.after)}</Rows>}
    </div>
  );
}
