/** Pathway MDT meetings: the agenda, the questions, the input needed and the chair's outcome. Layout follows the V3.1 prototype. */
import { useEffect, useState } from "react";
import type { ItemView, Meetings as Data, MeetingView, PatientRow } from "@vtx/mod-01-mdt";
import { addDays, MEETING_DECISIONS, MEETING_PATHWAYS, NEED_IDS, NEEDS, type MeetingAction, type MeetingDecision, type Need } from "@vtx/mod-01-mdt/meeting-model";
import { LEVELS } from "@vtx/mod-01-mdt/patient-card";
import { ukDate } from "@vtx/mod-01-mdt/readiness";
import { PATHWAYS, type PathwayKey } from "@vtx/mod-01-mdt/roles";
import { post } from "../api";
import { Button, Card, Chip, Loading, Note, Title, useGet } from "../ui";
import { Area, Choice, clock, Form, link, Small } from "./CareLoop";
import { Checks, Field, field, OpenRow, patientLink, Rows, ukDay, ukTime, useAction } from "./shared";

type Act = ReturnType<typeof useAction>;
const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/London" }).format(new Date(iso));
const onDay = (d: string) => day(`${d}T12:00:00Z`);
const said = (x: { by: string; role: string; atUtc: string }) => [x.by, x.role, day(x.atUtc)].filter(Boolean).join(" · ");
/** The meeting to look at first: the soonest one that still has a patient to decide, otherwise the next one. */
const current = (all: MeetingView[]) => all.find((m) => m.items.some((i) => !i.outcome)) ?? all.find((m) => !m.over) ?? all.at(-1);

function Write({ label, button, busy, chips = [], onSend }: { label: string; button: string; busy: boolean; chips?: string[]; onSend: (text: string) => Promise<boolean> }) {
  const [text, set] = useState("");
  return (
    <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); void onSend(text).then((ok) => { if (ok) set(""); }); }}>
      <Area label={label} rows={2} value={text} onChange={set} />
      {chips.filter((c) => !text.includes(c)).map((c) => <button key={c} type="button" className={`block text-left text-sm ${link}`} onClick={() => set(text.trim() ? `${text.trim()}. ${c}` : c)}>+ {c}</button>)}
      <Button type="submit" disabled={busy || !text.trim()}>{button}</Button>
    </form>
  );
}

function Outcome({ i, m, people, act }: { i: ItemView; m: MeetingView; people: Data["people"]; act: Act }) {
  const today = ukDate(new Date());
  const [decision, setDecision] = useState<MeetingDecision | null>(null);
  const [why, setWhy] = useState("");
  const [actions, setActions] = useState<MeetingAction[]>([]);
  const [next, setNext] = useState({ what: "", ownerId: "", dueOn: "" });
  const nameOf = (id: string) => people.find((p) => p.memberId === id)?.name ?? "someone";
  const suggested = (i.example?.actions ?? []).filter((a) => !actions.some((x) => x.what === a.what));
  const owners = people.filter((p) => p.pathways.includes(m.pathway) || m.attending.some((a) => a.name === p.name));
  const half = next.what.trim() !== "";
  const missing = !decision ? "Choose a decision" : !why.trim() ? "Write the reason" : half ? "Add or clear the action you are writing" : !actions.length ? "Add at least one action" : null;
  const send = () => void act.run(() => post(`/mdt/meetings/items/${i.itemId}/OUTCOME`, { seen: i.seen, decision, why, actions }));
  return (
    <Form onSubmit={send}>
      {!m.over && new Date(m.startsAtUtc) > new Date() && <p className="text-sm text-soft">The meeting is on {ukTime(m.startsAtUtc)}. Anything you record now is stored with today's time.</p>}
      <Choice legend="Your decision as chair" options={i.decisions.map((id) => ({ id, title: MEETING_DECISIONS[id] }))} value={decision} onChange={setDecision} />
      <Area label="Reason, as it will appear in the record" value={why} onChange={setWhy} />
      <fieldset><legend className="text-sm font-medium">Actions. Each one goes to its owner as a task.</legend>
        {actions.length > 0 && <ul className="mt-2 divide-y divide-line border-y border-line text-sm">{actions.map((a) => <li key={a.what} className="flex flex-wrap items-center gap-x-4 py-2"><span className="min-w-0 flex-1">{a.what}</span><span className="text-soft">{nameOf(a.ownerId)} · by {onDay(a.dueOn)}</span>
          <Button aria-label={`Remove ${a.what}`} onClick={() => setActions(actions.filter((x) => x !== a))}>Remove</Button></li>)}</ul>}
        {suggested.length > 0 && <div className="mt-2 space-y-1"><Small>Suggested in your prototype</Small>{suggested.map((a) => <button key={a.what} type="button" className={`block text-left text-sm ${link}`} onClick={() => setActions([...actions, a])}>+ {a.what}, {nameOf(a.ownerId)}, {onDay(a.dueOn)}</button>)}</div>}
        <div className="mt-3 grid items-end gap-3 md:grid-cols-[minmax(0,1fr)_14rem_10rem_auto]">
          <Field label="New action"><input className={field} maxLength={300} value={next.what} onChange={(e) => setNext({ ...next, what: e.target.value })} /></Field>
          <Field label="Owner"><select className={field} value={next.ownerId} onChange={(e) => setNext({ ...next, ownerId: e.target.value })}><option value="">Choose…</option>{owners.map((p) => <option key={p.memberId} value={p.memberId}>{p.name}, {p.role.toLowerCase()}</option>)}</select></Field>
          <Field label="Due"><input type="date" className={field} min={addDays(today, 1)} value={next.dueOn} onChange={(e) => setNext({ ...next, dueOn: e.target.value })} /></Field>
          <Button disabled={!half || !next.ownerId || !next.dueOn} onClick={() => { setActions([...actions, { ...next, what: next.what.trim() }]); setNext({ what: "", ownerId: "", dueOn: "" }); }}>Add action</Button>
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3"><Button kind="primary" type="submit" disabled={act.busy || !!missing}>Record outcome and create tasks</Button>{missing && <span className="text-sm text-soft">{missing}</span>}</div>
    </Form>
  );
}

function Item({ i, no, m, people, act, open }: { i: ItemView; no: number; m: MeetingView; people: Data["people"]; act: Act; open: boolean }) {
  const l = LEVELS[i.level], url = `/mdt/meetings/items/${i.itemId}`, name = i.name ?? i.patientRef, o = i.outcome;
  const send = (kind: string, body: object) => act.run(() => post(`${url}/${kind}`, body));
  const askMe = i.needs.filter((n) => n.mine && !n.inputs.length);
  return (
    <OpenRow title={`${no}. ${name}`} sub={i.questions[0]!.text} startOpen={open}
      status={<>{i.level !== "NONE" && <Chip tone={l.tone}>{l.icon} {l.label}</Chip>}{askMe.length > 0 && <Chip tone="warn">! Your input needed</Chip>}</>}
      meta={o ? <><span className="block font-semibold text-ok">✓ {MEETING_DECISIONS[o.decision]}</span><span className="block text-soft">{o.actions.length} {o.actions.length === 1 ? "action" : "actions"}</span></>
        : i.missing.length ? <span className="text-warn">! {i.missing.length} {i.missing.length === 1 ? "thing" : "things"} still missing</span> : <span className="text-ok">✓ Ready for the meeting</span>}>
      <p><a className={link} href={patientLink(i.patientRef)}>Open {name}'s page</a> <span className="text-soft">· {i.source}, listed by {i.listed.by}</span></p>
      {i.evidence && <p><b className="font-semibold">Evidence.</b> {i.evidence}</p>}
      {i.episode && <p><b className="font-semibold">Latest alert.</b> {i.episode}.</p>}
      {i.deferredFrom && <p className="text-soft">Deferred from the meeting on {ukTime(i.deferredFrom.startsAtUtc)}.</p>}
      {i.elsewhere.map((e) => <p key={e.itemId} className="text-warn">! Also on the {PATHWAYS[e.pathway]} agenda, {ukTime(e.startsAtUtc)}. <a className={link} href={`#/meetings/${e.itemId}`}>See that question</a></p>)}
      <div className="grid gap-x-8 gap-y-5 border-t border-line pt-3 lg:grid-cols-2">
        <section><h3 className="font-semibold">Questions for the MDT ({i.questions.length})</h3>
          <ul className="mt-2 space-y-3">{i.questions.map((q, k) => <li key={k}>{q.text}<span className="block text-soft">{said(q)}</span></li>)}</ul>
          {!o && <Write label="Add a question" button="Add question" busy={act.busy} onSend={(text) => send("QUESTION", { text })} />}
        </section>
        <section><h3 className="font-semibold">Before the meeting</h3>
          <ul className="mt-2 space-y-2">{i.prep.map((p, index) => <li key={p.text} className="flex flex-wrap items-center gap-x-3">{p.ready ? <span><span className="text-ok">✓ Ready.</span> {p.text}{!p.text.includes(p.ready.by) && <span className="text-soft"> · {p.ready.by}</span>}</span>
            : <><span><span className="text-warn">○ Not ready.</span> {p.text}</span>{!o && <Button aria-label={`Mark as ready: ${p.text}`} disabled={act.busy} onClick={() => void send("READY", { index })}>Mark as ready</Button>}</>}</li>)}</ul>
          <ul className="mt-3 space-y-3">{i.needs.map((n) => <li key={n.id}><b className="font-semibold">{NEEDS[n.id].label}</b>
            {n.inputs.map((x, k) => <p key={k}>{x.text}<span className="block text-soft">{said(x)}</span></p>)}
            {!n.inputs.length && !n.mine && <p className="text-warn">{o ? "No input was given" : "○ Waiting for input"}</p>}
            {n.mine && <Write label="Your input for the meeting" button="Add input" busy={act.busy} chips={i.example?.inputs?.[n.id]?.filter((c) => !n.inputs.some((x) => x.text.includes(c)))} onSend={(text) => send("INPUT", { need: n.id, text })} />}</li>)}</ul>
        </section>
      </div>
      <section className="border-t border-line pt-3">
        {o ? <>
          <h3 className="font-semibold">Outcome: {MEETING_DECISIONS[o.decision]}</h3><p className="mt-1">{o.why}</p><p className="text-soft">{o.by}, chair · {ukTime(o.atUtc)}</p>
          <ul className="mt-2 divide-y divide-line border-y border-line">{o.actions.map((a) => <li key={a.what} className="grid gap-x-4 py-2 md:grid-cols-[minmax(0,1fr)_16rem_14rem]"><span>{a.what}</span><span>{a.owner}, by {onDay(a.dueOn)}</span><span className={a.state.startsWith("!") ? "text-warn" : a.state.startsWith("✓") ? "text-ok" : "text-soft"}>{a.state}</span></li>)}</ul>
          {o.nextItemId && <p className="mt-2"><a className={link} href={`#/meetings/${o.nextItemId}`}>Open it on the next agenda</a></p>}
        </> : m.isChair ? <Outcome i={i} m={m} people={people} act={act} /> : <p className="text-soft">No outcome yet. The chair, {m.chair}, records it in the meeting.</p>}
      </section>
    </OpenRow>
  );
}

function ListPatient({ pathway, patientRef, act, onClose }: { pathway: PathwayKey; patientRef: string; act: Act; onClose: () => void }) {
  const patients = useGet<PatientRow[]>("/mdt/patients");
  const [f, set] = useState({ pathway, patientRef, question: "", evidence: "", needs: [] as Need[] });
  const all = (patients.data ?? []).filter((p) => p.card).sort((a, b) => a.card!.name.localeCompare(b.card!.name));
  return (
    <Card><h2 className="font-semibold">List a patient</h2>
      <p className="mt-1 text-sm text-soft">The patient goes on the next agenda that is still open. Something urgent does not wait for a meeting: tell the team now.</p>
      {patients.error && <Note tone="bad">{patients.error}</Note>}
      <form className="mt-3 space-y-4" onSubmit={(e) => { e.preventDefault(); void act.run(async () => { const r = await post<{ itemId: string }>("/mdt/meetings/list", f); window.location.hash = `#/meetings/${r.itemId}`; }).then((ok) => { if (ok) onClose(); }); }}>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Patient"><select key={all.length} required className={field} value={f.patientRef} onChange={(e) => set({ ...f, patientRef: e.target.value })}><option value="">{patients.data ? "Choose…" : "Loading patients…"}</option>{all.map((p) => <option key={p.patientRef} value={p.patientRef}>{p.card!.name}, {p.patientRef}</option>)}</select></Field>
          <Field label="Meeting"><select className={field} value={f.pathway} onChange={(e) => set({ ...f, pathway: e.target.value as PathwayKey })}>{MEETING_PATHWAYS.map((p) => <option key={p} value={p}>{PATHWAYS[p]} MDT</option>)}</select></Field>
        </div>
        <Area label="Question for the MDT" rows={2} value={f.question} onChange={(question) => set({ ...f, question })} />
        <Area label="Evidence (optional)" rows={2} value={f.evidence} onChange={(evidence) => set({ ...f, evidence })} />
        <Checks legend="Whose input is needed before the meeting?" options={NEED_IDS.map((n) => [n, NEEDS[n].label] as const)} value={f.needs} onChange={(needs) => set({ ...f, needs })} />
        <div className="flex gap-2"><Button kind="primary" type="submit" disabled={act.busy || !f.patientRef || !f.question.trim()}>Put on the agenda</Button><Button onClick={onClose}>Close</Button></div>
      </form>
    </Card>
  );
}

/** #/meetings, #/meetings/<item> opened at one patient, and #/meetings/add/<patient> to list someone. */
export function Meetings({ rest }: { rest: string }) {
  const { data, error, reload } = useGet<Data>("/mdt/meetings");
  const act = useAction(reload);
  const adding = rest === "add" || rest.startsWith("add/");
  const wanted = data?.meetings.find((m) => m.items.some((i) => i.itemId === rest));
  const [picked, setPicked] = useState<{ rest: string; meetingId: string } | null>(null);
  useEffect(() => { const id = setInterval(() => void reload(), 30_000); return () => clearInterval(id); }, [reload]);
  if (!data) return <Loading error={error} />;
  // The pathways this person works on, and any agenda they were sent to.
  const seen = data.meetings.filter((m) => m.mine || m === wanted), tabs = MEETING_PATHWAYS.filter((p) => (seen.length ? seen : data.meetings).some((m) => m.pathway === p));
  const of = (p: PathwayKey) => data.meetings.filter((m) => m.pathway === p);
  const m = data.meetings.find((x) => picked?.rest === rest && x.meetingId === picked.meetingId) ?? wanted ?? (tabs[0] && current(of(tabs[0])));
  const close = () => { if (adding) window.location.hash = "#/meetings"; };
  const other = m && data.meetings.filter((x) => !tabs.some((t) => t === x.pathway) && !x.over).flatMap((x) => x.items.map((i) => ({ x, i })));
  const todo = m?.items.filter((i) => !i.outcome) ?? [], done = m?.items.filter((i) => i.outcome) ?? [];
  const row = (i: ItemView) => <Item key={`${i.itemId} ${rest}`} i={i} no={m!.items.indexOf(i) + 1} m={m!} people={data.people} act={act} open={i.itemId === rest} />;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3"><Title>MDT meetings</Title>{!adding && m && <Button kind="primary" onClick={() => { window.location.hash = "#/meetings/add"; }}>List a patient</Button>}</div>
      {error && <Note tone="bad">This page may be out of date. {error}</Note>}
      {act.problem}
      {adding && <ListPatient pathway={m?.pathway ?? "neurorehab"} patientRef={decodeURIComponent(rest.slice(4))} act={act} onClose={close} />}
      {!m ? <Card><p className="text-sm">No MDT meeting is set up yet.</p></Card> : <>
        <div role="group" aria-label="Meetings" className="flex flex-wrap gap-x-6 border-b border-line">
          {tabs.map((p) => { const x = p === m.pathway ? m : current(of(p))!; return <button key={p} type="button" aria-pressed={p === m.pathway} onClick={() => setPicked({ rest, meetingId: x.meetingId })}
            className={`-mb-px min-h-11 border-b-2 text-sm ${p === m.pathway ? "border-plum-600 font-semibold text-plum-600" : "border-transparent text-soft hover:text-ink"}`}>{PATHWAYS[p]}, {day(x.startsAtUtc)} <span>({x.items.length})</span></button>; })}
        </div>
        <Card><div className="grid gap-x-8 gap-y-4 text-sm md:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)_minmax(0,2fr)]">
          <div><Small>Meeting</Small><b className="block text-base font-semibold">{PATHWAYS[m.pathway]} MDT</b>{day(m.startsAtUtc)}, {clock(m.startsAtUtc)} to {clock(m.endsAtUtc)}, {m.place}
            <span className="block text-soft">{m.over ? "This meeting is over" : m.closed ? "The agenda is closed. New patients go on the next one" : `Agenda closes ${ukTime(m.closesAtUtc)}`}</span>
            {of(m.pathway).length > 1 && <Field label="Other dates"><select className={field} value={m.meetingId} onChange={(e) => setPicked({ rest, meetingId: e.target.value })}>{of(m.pathway).map((x) => <option key={x.meetingId} value={x.meetingId}>{ukDay(x.startsAtUtc)}</option>)}</select></Field>}</div>
          <div><Small>Chair</Small><b className="block text-base font-semibold">{m.chair}</b>{m.isChair ? "You record the outcomes" : "Records the outcomes"}</div>
          <div><Small>Attending</Small><ul className="mt-1 grid gap-x-4 gap-y-1 sm:grid-cols-2">{m.attending.map((p) => <li key={p.name}><b className="font-semibold">{p.name}</b> <span className="text-soft">{p.role}{p.note && `, ${p.note}`}</span></li>)}</ul></div>
        </div></Card>
        <Rows heading="To decide" count={todo.length} empty={m.items.length ? "Every patient has an outcome." : "Nobody is on this agenda yet."}>{todo.map(row)}</Rows>
        {done.length > 0 && <Rows heading="Decided" count={done.length} empty="">{done.map(row)}</Rows>}
        {!!other?.length && <Rows heading="On other agendas" count={other.length} empty="">{other.map(({ x, i }) => <li key={i.itemId}><a href={`#/meetings/${i.itemId}`} className="grid min-h-11 gap-x-4 gap-y-1 py-3 text-sm hover:bg-plum-25 md:grid-cols-[10rem_minmax(0,1fr)_16rem]"><b className="font-semibold">{i.name ?? i.patientRef}</b><span>{i.questions[0]!.text}</span><span className="text-soft">{PATHWAYS[x.pathway]}, {day(x.startsAtUtc)}<span className="block">{i.outcome ? MEETING_DECISIONS[i.outcome.decision] : "No outcome yet"}</span></span></a></li>)}</Rows>}
      </>}
    </div>
  );
}
