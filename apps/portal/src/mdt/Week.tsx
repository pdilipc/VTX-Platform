/** #/week: what is booked for each day, as in "My week" of the V3.1 prototype. Booking, moving and recording a visit or a recoveriX session happen here. */
import { useEffect, useState } from "react";
import type { PatientRow } from "@vtx/mod-01-mdt";
import { BOOKING_KINDS, KIT, MINUTES, PLACES, SESSION_CONFIRM, SESSION_OPTIONS, type BookingKind, type Kit, type Place, type SessionChoice, type Week as Data, type WeekItem } from "@vtx/mod-01-mdt/bookings-model";
import { addDays, ukClock, ukInstant } from "@vtx/mod-01-mdt/meeting-model";
import { ukDate } from "@vtx/mod-01-mdt/readiness";
import { cautions, READINESS_RANGES } from "@vtx/mod-01-mdt/rehab-model";
import { PATHWAYS } from "@vtx/mod-01-mdt/roles";
import { post } from "../api";
import { Button, Card, Chip, Loading, Note, Title, useGet } from "../ui";
import { Area, Choice, clock, Confirm, Form, Go, isNumber, link, Num } from "./CareLoop";
import { Checks, Field, field, NoteForm, OpenRow, patientLink, Rows, ukTime, useAction } from "./shared";

type Act = ReturnType<typeof useAction>;
type Unbooked = Data["unbooked"][number];
const dayName = (d: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/London" }).format(new Date(`${d}T12:00:00Z`));
const minutesOf = (i: WeekItem) => (Date.parse(i.endsAtUtc) - Date.parse(i.startsAtUtc)) / 60_000;
const where = (i: WeekItem) => [i.place, ...i.kit].join(", ");

/** Day and time in the UK, whatever clock this computer has. */
function When({ v, set }: { v: { date: string; time: string; minutes: string }; set: (v: { date: string; time: string; minutes: string }) => void }) {
  return <div className="grid gap-4 sm:grid-cols-3">
    <Field label="Day"><input type="date" required className={field} value={v.date} onChange={(e) => set({ ...v, date: e.target.value })} /></Field>
    <Field label="Start"><input type="time" required className={field} value={v.time} onChange={(e) => set({ ...v, time: e.target.value })} /></Field>
    <Num label="Minutes" value={v.minutes} onChange={(minutes) => set({ ...v, minutes })} />
  </div>;
}
const whenMissing = (v: { date: string; time: string; minutes: string }) => !v.date || !v.time ? "Choose a day and a time" : !(/^\d+$/.test(v.minutes) && Number(v.minutes) >= MINUTES.min && Number(v.minutes) <= MINUTES.max) && `Enter ${MINUTES.min} to ${MINUTES.max} minutes`;
const slot = (v: { date: string; time: string; minutes: string }) => ({ startsAt: ukInstant(v.date, v.time).toISOString(), minutes: Number(v.minutes) });

/** With a task: only the time, the place and the equipment are still open. */
function Book({ w, task, act, onClose }: { w: Data; task: Unbooked | null; act: Act; onClose: (day?: string) => void }) {
  const patients = useGet<PatientRow[]>("/mdt/patients");
  const [type, setType] = useState<BookingKind>("VISIT"), [ref, setRef] = useState(""), [pathway, setPathway] = useState(""), [what, setWhat] = useState(""), [member, setMember] = useState("");
  const [when, setWhen] = useState({ date: w.today, time: "", minutes: "30" }), [place, setPlace] = useState<Place>("HOME"), [kit, setKit] = useState<Kit[]>([]);
  const on = patients.data?.find((p) => p.patientRef === ref)?.card?.pathways ?? [], path = on.some((x) => x.pathway === pathway) ? pathway : on[0]?.pathway ?? "";
  const people = w.people.filter((p) => p.kinds.includes(type) && (!path || p.pathways.includes(path))), chosen = people.some((p) => p.memberId === member) ? member : "";
  const missing = (!task && (!ref ? "Choose a patient" : !what.trim() ? "Say what it is for" : !chosen && "Choose a person")) || whenMissing(when);
  const send = () => void act.run(() => post("/mdt/bookings", { type, patientRef: task?.patientRef ?? ref, pathway: path || "neurorehab", what: task?.title ?? what, memberId: task?.ownerId ?? chosen, place, kit, taskId: task?.taskId ?? null, ...slot(when) })).then((ok) => { if (ok) onClose(when.date); });
  return (
    <Card>
      <h2 className="font-semibold">{task ? `Set a time: ${task.title}` : "Book a visit or session"}</h2>
      <p className="mt-1 text-sm text-soft">{task ? `${task.name}, with ${task.owner}. Due ${ukTime(task.dueAtUtc)}.` : "The person, the patient, the place and the equipment are held together. VTX refuses a time when one of them is taken."}</p>
      <Form onSubmit={send}>
        {!task && <>
          <Choice legend="What kind?" options={(Object.keys(BOOKING_KINDS) as BookingKind[]).map((id) => ({ id, title: BOOKING_KINDS[id].label, sub: `Usually ${BOOKING_KINDS[id].minutes} minutes` }))} value={type} onChange={(k) => { setType(k); setWhen({ ...when, minutes: String(BOOKING_KINDS[k].minutes) }); }} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Patient"><select className={field} value={ref} onChange={(e) => setRef(e.target.value)}><option value="">Choose…</option>{patients.data?.filter((p) => p.card).map((p) => <option key={p.patientRef} value={p.patientRef}>{p.card!.name} · {p.patientRef}</option>)}</select></Field>
            {on.length > 1 && <Field label="Pathway"><select className={field} value={path} onChange={(e) => setPathway(e.target.value)}>{on.map((x) => <option key={x.pathway} value={x.pathway}>{PATHWAYS[x.pathway]}</option>)}</select></Field>}
            <Field label="What is it for?"><input className={field} maxLength={200} placeholder={type === "RECOVERIX" ? "recoveriX, session 7 of 25" : "Blood pressure cuff set-up"} value={what} onChange={(e) => setWhat(e.target.value)} /></Field>
            <Field label="Person"><select className={field} value={chosen} onChange={(e) => setMember(e.target.value)}><option value="">Choose…</option>{people.map((p) => <option key={p.memberId} value={p.memberId}>{p.name}</option>)}</select></Field>
          </div>
          {ref && !people.length && <p className="text-sm text-warn">! Nobody in the team directory can do this on that pathway.</p>}
        </>}
        <When v={when} set={setWhen} />
        <Field label="Place"><select className={field} value={place} onChange={(e) => setPlace(e.target.value as Place)}>{(Object.keys(PLACES) as Place[]).map((k) => <option key={k} value={k}>{PLACES[k].label}</option>)}</select></Field>
        {type === "RECOVERIX" && !task ? <p className="text-sm text-soft">The recoveriX kit is booked with the session.</p> : <Checks legend="Equipment to take" options={(Object.keys(KIT) as Kit[]).map((k) => [k, KIT[k].label] as const)} value={kit} onChange={setKit} />}
        {act.problem}
        <div className="flex flex-wrap items-end gap-2"><Go label={task ? "Set the time" : "Book"} busy={act.busy} missing={missing} /><Button onClick={() => onClose()}>Close</Button></div>
      </Form>
    </Card>
  );
}

function Move({ i, w, act, onClose }: { i: WeekItem; w: Data; act: Act; onClose: () => void }) {
  const [when, setWhen] = useState({ date: ukDate(new Date(i.startsAtUtc)), time: ukClock(new Date(i.startsAtUtc)), minutes: String(minutesOf(i)) }), [member, setMember] = useState(i.memberId ?? ""), [why, setWhy] = useState("");
  return (
    <Form onSubmit={() => void act.run(() => post(`/mdt/bookings/${i.id}/MOVE`, { seen: i.seen, memberId: member, why, ...slot(when) })).then((ok) => { if (ok) onClose(); })}>
      <When v={when} set={setWhen} />
      {i.taskId ? <p className="text-sm text-soft">This visit goes with its task. To change the person, give the task to someone else.</p>
        : <Field label="Person"><select className={field} value={member} onChange={(e) => setMember(e.target.value)}>{w.people.filter((p) => p.kinds.includes(i.type!)).map((p) => <option key={p.memberId} value={p.memberId}>{p.name}</option>)}</select></Field>}
      <Area label="Why, and has the patient been told?" rows={2} value={why} onChange={setWhy} />
      <div className="flex flex-wrap items-end gap-2"><Go label="Move it" busy={act.busy} missing={whenMissing(when) || (!why.trim() && "Write the reason")} /><Button onClick={onClose}>Close</Button></div>
    </Form>
  );
}

const READINGS = { temperature: "Temperature (°C)", fatigue: "Fatigue (0 to 10)", systolic: "Blood pressure, upper", diastolic: "Blood pressure, lower" } as const;
type Reading = keyof typeof READINGS;
function Session({ i, act, onClose }: { i: WeekItem; act: Act; onClose: () => void }) {
  const keys = Object.keys(READINGS) as Reading[];
  const [n, setN] = useState<Record<Reading, string>>({ temperature: "", fatigue: "", systolic: "", diastolic: "" }), [confirmed, setConfirmed] = useState<string[]>([]), [decision, setDecision] = useState<SessionChoice | null>(null);
  const [minutes, setMinutes] = useState(""), [accuracy, setAccuracy] = useState(""), [note, setNote] = useState("");
  const all = keys.every((k) => isNumber(n[k]) && Number(n[k]) >= READINESS_RANGES[k][0] && Number(n[k]) <= READINESS_RANGES[k][1]), x = Object.fromEntries(keys.map((k) => [k, Number(n[k])])) as Record<Reading, number>;
  const look = all ? cautions(x) : [], defer = decision === "DEFER", run = !!decision && !defer;
  const missing = !all ? "Enter every reading" : !decision ? "Choose a decision" : run && confirmed.length < SESSION_CONFIRM.length ? "Confirm both checks" : run && !isNumber(minutes) ? "Enter the minutes" : run && !!accuracy.trim() && !isNumber(accuracy) ? "Accuracy must be a number" : (defer || look.length > 0) && !note.trim() && "Write the reason";
  return (
    <Form onSubmit={() => void act.run(() => post(`/mdt/bookings/${i.id}/SESSION`, { seen: i.seen, ...x, confirmed, decision, minutes: run ? Number(minutes) : null, accuracy: run && accuracy.trim() ? Number(accuracy) : null, note })).then((ok) => { if (ok) onClose(); })}>
      <h3 className="font-semibold">Before you start</h3>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">{keys.map((k) => <Num key={k} label={READINGS[k]} value={n[k]} onChange={(v) => setN({ ...n, [k]: v })} />)}</div>
      {look.length > 0 && <div role="note" aria-live="polite" className="rounded-lg border border-line p-3 text-sm text-warn">{look.map((c) => <p key={c}>! {c}.</p>)}<p className="text-soft">The clinical lead has not confirmed these limits yet, so the choice is yours. Write why if the session goes ahead.</p></div>}
      <Confirm legend="Checked" items={SESSION_CONFIRM} value={confirmed} onChange={setConfirmed} />
      <Choice legend="Session" options={(Object.keys(SESSION_OPTIONS) as SessionChoice[]).filter((id) => !i.hold || id === "DEFER").map((id) => ({ id, ...SESSION_OPTIONS[id] }))} value={decision} onChange={(d) => { setDecision(d); setMinutes(d === "PROCEED" ? "45" : d === "MODIFY" ? "30" : ""); }} />
      {run && <div className="grid grid-cols-2 gap-4"><Num label="Minutes done" value={minutes} onChange={setMinutes} /><Num label="Max accuracy, % (from the device)" value={accuracy} onChange={setAccuracy} /></div>}
      <Area label={defer || look.length ? "Reason, for the pathway lead" : "Note for the pathway lead (optional)"} rows={2} value={note} onChange={setNote} />
      <div className="flex flex-wrap items-end gap-2"><Go label="Send the report to the lead" busy={act.busy} missing={missing} /><Button onClick={onClose}>Close</Button></div>
    </Form>
  );
}

function Item({ i, w, act, showPerson }: { i: WeekItem; w: Data; act: Act; showPerson: boolean }) {
  const [form, setForm] = useState<"record" | "move" | "cancel" | null>(null), close = () => setForm(null);
  const booking = i.source === "BOOKING" && i.open, due = ukDate(new Date(i.startsAtUtc)) <= w.today, record = booking && i.mine && due && !i.onPage;
  const sent = (kind: string, body: object) => void act.run(() => post(`/mdt/bookings/${i.id}/${kind}`, { seen: i.seen, ...body })).then((ok) => { if (ok) close(); });
  return (
    <OpenRow title={`${clock(i.startsAtUtc)} ${i.name}`} sub={showPerson && i.source !== "MEETING" ? `${i.what}. ${i.person}` : i.what} status={<>{i.clash && <Chip tone="bad">! Two things at once</Chip>}<Chip tone={i.status.tone} wrap>{i.status.text}</Chip></>} meta={<>{where(i)}<span className="block text-soft">Until {clock(i.endsAtUtc)}</span></>}>
      {i.address && <p>{i.address}</p>}
      {i.hold && <p className="text-warn">! {i.hold}.</p>}{i.clash && <p className="text-bad">! {i.clash}. Move one of them.</p>}
      {i.note && <p>{i.note}</p>}
      {i.source === "MEETING" ? <p><a className={link} href={`#/meetings`}>Open the MDT meetings</a></p> : <p><a className={link} href={patientLink(i.patientRef!)}>{i.source === "REHAB" ? `Record this on ${i.name}'s page, under Session` : i.onPage && i.open ? `Record this step on ${i.name}'s page` : `Open ${i.name}'s page`}</a>{!w.canBook && !due && ". It opens on the day of the visit"}</p>}
      {booking && !form && <div className="flex flex-wrap gap-2">
        {record && <Button kind="primary" onClick={() => setForm("record")}>{i.type === "RECOVERIX" ? "Record the session" : "Record the visit"}</Button>}
        {w.canBook && <><Button onClick={() => setForm("move")}>Move</Button><Button onClick={() => setForm("cancel")}>Cancel booking</Button></>}
      </div>}
      {form && act.problem}
      {form === "record" && (i.type === "RECOVERIX" ? <Session i={i} act={act} onClose={close} /> : <NoteForm label="What was done?" action="Mark as done" busy={act.busy} onClose={close} onSubmit={(note) => sent("DONE", { note })} />)}
      {form === "move" && <Move i={i} w={w} act={act} onClose={close} />}
      {form === "cancel" && <NoteForm label="Why, and has the patient been told?" action="Cancel booking" busy={act.busy} onClose={close} onSubmit={(why) => sent("CANCEL", { why })} />}
    </OpenRow>
  );
}

export function Week() {
  const [from, setFrom] = useState(() => ukDate(new Date())), [who, setWho] = useState<string | null>(null), [booking, setBooking] = useState<Unbooked | "new" | null>(null);
  const { data: w, error, reload } = useGet<Data>(`/mdt/week?from=${from}`);
  const act = useAction(reload);
  useEffect(() => { const id = setInterval(() => void reload(), 30_000); return () => clearInterval(id); }, [reload]);
  if (!w) return <Loading error={error} />;
  const visits = !w.canBook || w.people.some((p) => p.memberId === w.myMemberId && p.kinds.length > 0), person = who ?? (visits ? w.myMemberId ?? "" : ""), mine = person === w.myMemberId;
  // An MDT has a line for each person in it. For everyone together one is enough.
  const items = person ? w.items.filter((i) => i.memberId === person) : w.items.filter((i, n) => i.source !== "MEETING" || w.items.findIndex((x) => x.source === "MEETING" && x.name === i.name && x.startsAtUtc === i.startsAtUtc) === n);
  const waiting = w.unbooked.filter((t) => !person || t.ownerId === person), quiet = w.days.filter((d) => d !== w.today && !items.some((i) => ukDate(new Date(i.startsAtUtc)) === d));
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto"><Title sub={`${dayName(w.days[0]!)} to ${dayName(w.days.at(-1)!)}`}>{mine ? "My week" : person ? `Week of ${w.people.find((p) => p.memberId === person)?.name}` : "Everyone's week"}</Title></div>
        {w.canBook && <label className="text-sm font-medium">Show<select className={`${field} min-w-44`} value={person} onChange={(e) => setWho(e.target.value)}><option value="">Everyone</option>{w.people.filter((p) => p.kinds.length || p.memberId === w.myMemberId).map((p) => <option key={p.memberId} value={p.memberId}>{p.memberId === w.myMemberId ? `${p.name} (you)` : p.name}</option>)}</select></label>}
        <Button onClick={() => setFrom(addDays(from, -7))}>Earlier</Button><Button onClick={() => setFrom(addDays(from, 7))}>Later</Button>
        {w.canBook && booking === null && <Button kind="primary" onClick={() => setBooking("new")}>Book a visit</Button>}
      </div>
      {error && <Note tone="bad">This page may be out of date. {error}</Note>}
      {booking === null && act.problem}
      {booking && <Book key={booking === "new" ? "new" : booking.taskId} w={w} task={booking === "new" ? null : booking} act={act} onClose={(d) => { setBooking(null); if (d && !w.days.includes(d)) setFrom(d); }} />}
      {waiting.length > 0 && <Rows heading="No time set yet" count={waiting.length} empty="">{waiting.map((t) => <li key={t.taskId} className="grid items-center gap-x-4 gap-y-1 py-3 text-sm md:grid-cols-[minmax(0,1fr)_16rem_auto]">
        <span><b className="font-semibold">{t.name}</b><span className="block">{t.title}</span></span><span className="text-soft">{person ? "" : `${t.owner}. `}Due {ukTime(t.dueAtUtc)}</span>{w.canBook && <Button aria-label={`Set a time: ${t.title}, ${t.name}`} onClick={() => { setBooking(t); window.scrollTo(0, 0); }}>Set a time</Button>}</li>)}</Rows>}
      {w.days.filter((d) => !quiet.includes(d)).map((d) => { const here = items.filter((i) => ukDate(new Date(i.startsAtUtc)) === d); return <Rows key={d} heading={d === w.today ? `Today, ${dayName(d)}` : dayName(d)} count={here.length} empty="Nothing is booked today.">{here.map((i) => <Item key={i.id} i={i} w={w} act={act} showPerson={!person} />)}</Rows>; })}
      {quiet.length > 0 && <p className="text-sm text-soft">Nothing booked on {quiet.map(dayName).join(", ")}.</p>}
    </div>
  );
}

const Line = ({ i, day, showPerson }: { i: WeekItem; day: boolean; showPerson?: boolean }) => (
  <li className={`grid ${day ? "grid-cols-[7.5rem_minmax(0,1fr)_auto]" : "grid-cols-[3rem_minmax(0,1fr)_auto]"} items-start gap-x-3 py-3 text-sm`}><b className="font-semibold">{day ? ukTime(i.startsAtUtc) : clock(i.startsAtUtc)}</b>
    <span>{showPerson ? i.what : <><b className="font-semibold">{i.name}</b><span className="block">{i.what}</span></>}<span className="block text-soft">{showPerson ? `${i.person}. ` : ""}{i.place}</span>{!i.open && i.note && <span className="block text-soft">{i.note}</span>}</span><Chip tone={i.status.tone} wrap>{i.status.text}</Chip></li>
);
/** What this person has booked today, for the Today page. */
export function BookedToday() {
  const { data: w } = useGet<Data>("/mdt/week"), mine = w?.items.filter((i) => i.mine && ukDate(new Date(i.startsAtUtc)) === w.today) ?? [];
  if (!mine.length) return null;
  return <Rows heading="Booked today" count={mine.length} empty="">{mine.map((i) => <Line key={i.id} i={i} day={false} />)}<li className="pt-3 text-sm"><a className={link} href="#/week">Open my week</a></li></Rows>;
}
export function BookedFor({ patientRef }: { patientRef: string }) {
  const { data: w } = useGet<Data>(`/mdt/week?patient=${encodeURIComponent(patientRef)}`);
  if (!w?.items.length) return null;
  return <Rows heading="Visits and sessions" count={w.items.length} empty="">{w.items.map((i) => <Line key={i.id} i={i} day showPerson />)}<li className="pt-3 text-sm"><a className={link} href="#/week">Open the week</a></li></Rows>;
}
