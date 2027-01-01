import { useEffect, useState, type ReactNode } from "react";
import type { CaseSummary, LockedList, MdtList as BaseList } from "@vtx/mod-01-mdt";
import { CHECKS, type CheckCode } from "@vtx/mod-01-mdt/readiness";
import { TRACKS } from "@vtx/mod-01-mdt/tracks";
import { post, type Me } from "../api";
import { Button, Card, Chip, Loading, Note, Title, useGet } from "../ui";
import { MdtCase } from "./MdtCase";
import { Field, field, named, Rows, ukTime, useAction } from "./shared";

type Data = BaseList & { names: Record<string, string> };
type Act = ReturnType<typeof useAction>;
const names = (codes: CheckCode[]) => codes.map((c) => CHECKS[c].label).join(", ");
const recommended = (s: CaseSummary) => s.advice?.track ? `Track ${s.advice.track}, ${TRACKS[s.advice.track]}` : s.advice?.label ?? (s.assessed ? "No recommendation" : "Assessment not recorded");
const decided = (s: CaseSummary) => !s.decision ? "" : s.decision.track ? `Track ${s.decision.track}, ${TRACKS[s.decision.track]}` : "Brought back";
const isUrgent = (s: CaseSummary) => !!s.urgentPrompt && !s.decision;
const urgentFirst = <T extends CaseSummary & { addedAtUtc: string }>(items: T[]) =>
  [...items].sort((a, b) => Number(isUrgent(b)) - Number(isUrgent(a)) || a.addedAtUtc.localeCompare(b.addedAtUtc));

function span(ms: number) {
  const min = Math.max(0, Math.floor(ms / 60_000));
  const [d, h] = [Math.floor(min / 1440), Math.floor((min % 1440) / 60)];
  return d ? `${d} d ${h} h` : h ? `${h} h ${min % 60} min` : `${min} min`;
}

const CaseLine = ({ id, patient, question, status, meta }: { id: string; patient: string; question: string; status?: ReactNode; meta: ReactNode }) => (
  <li><a href={`#/mdt/${id}`} className="grid min-h-11 items-center gap-x-4 gap-y-1 py-3 hover:bg-plum-25 md:grid-cols-[minmax(0,1fr)_auto_15rem]">
    <span><span className="block font-semibold">{patient}</span><span className="block text-sm text-soft">{question}</span></span>
    <span className="flex flex-wrap gap-1.5 md:justify-end">{status}</span>
    <span className="text-sm">{meta}</span>
  </a></li>
);

function Meeting({ l, names: people }: { l: LockedList; names: Data["names"] }) {
  const listed = l.entries.filter((e) => e.outcome === "LISTED");
  const [todo, done, held] = [urgentFirst(listed.filter((e) => !e.decision)), listed.filter((e) => e.decision), l.entries.filter((e) => e.outcome === "HELD")];
  return (
    <>
      <Rows heading="To decide" count={todo.length} empty="Every listed case has a decision.">
        {todo.map((e) => <CaseLine key={e.caseId} id={e.caseId} patient={named(people, e.patientRef)} question={e.question}
          status={<>{isUrgent(e) && <Chip tone="bad">▲ Urgent</Chip>}{e.changedSince.length > 0 && <Chip tone="warn">! New results</Chip>}</>}
          meta={<><span className="block">{recommended(e)}</span><span className="block text-soft">Waiting {span(Date.now() - Date.parse(e.addedAtUtc))}</span></>} />)}
      </Rows>
      <Rows heading="Decided" count={done.length} empty="No decisions yet.">
        {done.map((e) => <CaseLine key={e.caseId} id={e.caseId} patient={named(people, e.patientRef)} question={e.question}
          meta={<><span className="block">{decided(e)}</span><span className="block text-soft">{e.decision!.decidedBy.name}</span></>} />)}
      </Rows>
      {held.length > 0 && <p className="text-sm text-soft">Not listed, results missing at the lock: {held.map((e) => `${named(people, e.patientRef)} (${names(e.missing)})`).join("; ")}.</p>}
    </>
  );
}

function NewCase({ act, onClose }: { act: Act; onClose: () => void }) {
  const [f, set] = useState({ patientRef: "", episodeRef: "", question: "" });
  const on = (k: keyof typeof f) => (e: { target: { value: string } }) => set({ ...f, [k]: e.target.value });
  return (
    <Card><h2 className="font-semibold">Add a case</h2>
      <form className="mt-3 grid gap-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void act.run(() => post("/mdt/cases", f)).then((ok) => { if (ok) onClose(); }); }}>
        <Field label="Patient reference (made-up patients only)"><input required className={field} maxLength={60} value={f.patientRef} onChange={on("patientRef")} /></Field>
        <Field label="Episode reference"><input required className={field} maxLength={60} value={f.episodeRef} onChange={on("episodeRef")} /></Field>
        <div className="md:col-span-2"><Field label="Question for the MDT"><input required className={field} maxLength={500} value={f.question} onChange={on("question")} /></Field></div>
        <div className="flex gap-2 md:col-span-2"><Button kind="primary" type="submit" disabled={act.busy}>Add case</Button><Button onClick={onClose}>Close</Button></div>
      </form>
    </Card>
  );
}

function List({ me, next }: { me: Me; next: boolean }) {
  const { data, error, reload } = useGet<Data>("/mdt/list");
  const team = useGet<{ userId: string | null; active: boolean; pathways: string[] }[]>("/mdt/team");
  const act = useAction(reload);
  const [adding, setAdding] = useState(false);
  const [lockAt, setLockAt] = useState("");
  useEffect(() => { const id = setInterval(() => void reload(), 30_000); return () => clearInterval(id); }, [reload]);
  if (!data) return <Loading error={error} />;
  const canEdit = !!team.data?.some((m) => m.userId === me.userId && m.active && m.pathways.includes("sleep"));
  const list = data.lists.find((l) => l.lockAtUtc === lockAt) ?? data.lists[0];
  const waiting = urgentFirst(data.cases);
  const [held, ready] = [waiting.filter((c) => !c.ready), waiting.filter((c) => c.ready)];
  const showNext = next || !list;
  const tab = (href: string, on: boolean, label: string, alert = false) =>
    <a href={href} aria-current={on ? "page" : undefined} className={`-mb-px flex min-h-11 items-center border-b-2 px-1 text-sm ${on ? "border-plum-600 font-semibold text-plum-600" : "border-transparent text-soft hover:text-ink"}`}>{label}{alert && <span className="ml-2 text-bad">▲ Urgent</span>}</a>;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3"><Title>Sleep MDT</Title>{canEdit && showNext && <Button kind="primary" onClick={() => setAdding(true)}>Add a case</Button>}</div>
      <nav aria-label="Meetings" className="flex flex-wrap gap-x-6 border-b border-line">
        {list && tab("#/mdt", !showNext, `Meeting, locked ${ukTime(data.lists[0]!.lockAtUtc)}`, data.lists[0]!.entries.some((e) => e.outcome === "LISTED" && isUrgent(e)))}
        {tab("#/mdt/next", showNext, `Next lock ${ukTime(data.nextLockUtc)}`, waiting.some(isUrgent))}
      </nav>
      {error && <Note tone="bad">This list may be out of date. {error}</Note>}
      {act.problem}
      {!showNext && list ? <>
        {data.lists.length > 1 && <div className="max-w-xs"><Field label="List"><select className={field} value={list.lockAtUtc} onChange={(e) => setLockAt(e.target.value)}>{data.lists.map((l) => <option key={l.lockAtUtc} value={l.lockAtUtc}>{ukTime(l.lockAtUtc)}</option>)}</select></Field></div>}
        <Meeting key={list.lockAtUtc} l={list} names={data.names} />
      </> : <>
        <p className="text-sm text-soft">Locks in {span(Date.parse(data.nextLockUtc) - Date.now())}. Only complete cases are listed.</p>
        {adding && <NewCase act={act} onClose={() => setAdding(false)} />}
        <Rows heading="On hold" count={held.length} empty="Nothing is on hold.">
          {held.map((c) => <CaseLine key={c.caseId} id={c.caseId} patient={named(data.names, c.patientRef)} question={c.question}
            status={<>{isUrgent(c) && <Chip tone="bad">▲ Urgent</Chip>}{c.timesHeld > 0 && <Chip tone="warn">! Held before</Chip>}</>}
            meta={<><span className="block">Missing</span><span className="block text-soft">{names(c.missing)}</span></>} />)}
        </Rows>
        <Rows heading="Complete" count={ready.length} sub="All results are there. It does not mean they are normal." empty="No case is complete yet.">
          {ready.map((c) => <CaseLine key={c.caseId} id={c.caseId} patient={named(data.names, c.patientRef)} question={c.question} status={isUrgent(c) && <Chip tone="bad">▲ Urgent</Chip>} meta={recommended(c)} />)}
        </Rows>
      </>}
    </div>
  );
}

/** #/mdt is the latest meeting, #/mdt/next the cases for the next one, and #/mdt/<case> one case. */
export function MdtList({ me }: { me: Me }) {
  const rest = /^#\/mdt\/([^/]+)/.exec(window.location.hash)?.[1];
  return rest?.startsWith("cas-") ? <MdtCase key={rest} id={rest} me={me} /> : <List me={me} next={rest === "next"} />;
}
