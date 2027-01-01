import { useState } from "react";
import type { Advice, CaseDetail, MdtDecision } from "@vtx/mod-01-mdt";
import { CHECK_CODES, CHECKS, QUALITY, ukDate, usable, type CheckCode, type Quality, type Result } from "@vtx/mod-01-mdt/readiness";
import { TEAM_ROLES } from "@vtx/mod-01-mdt/roles";
import { ASSESSMENT_FIELDS, TRACK_IDS, TRACKS, type Answers, type Track } from "@vtx/mod-01-mdt/tracks";
import { post, type Me } from "../api";
import { Button, Card, Loading, Note, useGet } from "../ui";
import { Field, field, NoteForm, patientLink, ukDay, ukTime, useAction } from "./shared";

type Act = ReturnType<typeof useAction>;
const day = (d: string) => ukDay(`${d}T12:00:00Z`);
const shown = (r: Result) => usable(r) !== null ? `${r.value} ${CHECKS[r.code].unit}` : QUALITY[r.quality];
const trackName = (t: Track | null) => t ? `Track ${t}, ${TRACKS[t]}` : "Bring back to the next meeting";

function ResultForm({ caseId, history, first, act, onClose }: { caseId: string; history: CaseDetail["history"]; first: CheckCode; act: Act; onClose: () => void }) {
  const [code, setCode] = useState<CheckCode>(first);
  const [value, setValue] = useState("");
  const [quality, setQuality] = useState<Quality>("USABLE");
  const [takenOn, setTakenOn] = useState("");
  const [correction, setCorrection] = useState(false);
  const old = history[code]?.[0];
  const older = !!old && !!takenOn && takenOn < old.takenOn;
  const submit = () => act.run(() => post(`/mdt/cases/${caseId}/results`, { code, value: value === "" ? null : Number(value), quality, takenOn, correction: older && correction })).then((ok) => { if (ok) onClose(); });
  return (
    <form className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Field label="Result"><select className={field} value={code} onChange={(e) => { setCode(e.target.value as CheckCode); setValue(""); }}>{CHECK_CODES.map((c) => <option key={c} value={c}>{CHECKS[c].label}</option>)}</select></Field>
      <Field label={`Value (${CHECKS[code].unit})`}><input type="number" step="any" inputMode="decimal" min={CHECKS[code].min} max={CHECKS[code].max} required={quality === "USABLE"} className={field} value={value} onChange={(e) => setValue(e.target.value)} /></Field>
      <Field label="Quality"><select className={field} value={quality} onChange={(e) => setQuality(e.target.value as Quality)}>{Object.entries(QUALITY).map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select></Field>
      <Field label="Date of the test"><input type="date" required max={ukDate(new Date())} className={field} value={takenOn} onChange={(e) => setTakenOn(e.target.value)} /></Field>
      {older && <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-2 lg:col-span-4"><input type="checkbox" required className="size-4 accent-plum-600" checked={correction} onChange={(e) => setCorrection(e.target.checked)} />This is older than the result on file. I am correcting a mistake.</label>}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-4"><Button kind="primary" type="submit" disabled={act.busy}>Save result</Button><Button onClick={onClose}>Close</Button></div>
    </form>
  );
}

function Results({ d, canEdit, act }: { d: CaseDetail; canEdit: boolean; act: Act }) {
  const [adding, setAdding] = useState(false);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Results</h2>{canEdit && !adding && <Button onClick={() => setAdding(true)}>Record a result</Button>}</div>
      <ul className="mt-3 grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
        {d.readiness.checks.map((c) => {
          const missing = c.state === "MISSING" || c.state === "NOT_USABLE";
          const before = d.history[c.code]?.[1];
          return (
            <li key={c.code} className="border-t border-line py-3">
              <p className="text-sm text-soft">{CHECKS[c.code].label}</p>
              <p className="text-lg font-semibold">{missing ? <span className="text-warn">! {c.result ? shown(c.result) : "Missing"}</span> : c.result ? shown(c.result) : <span className="font-normal text-soft">{c.state === "NEEDS_BMI" ? "Record BMI first" : "Not needed"}</span>}</p>
              <p className="text-xs text-soft">{c.result && day(c.result.takenOn)}{before && ` · before: ${shown(before)}, ${day(before.takenOn)}`}{missing && `${c.result ? " · " : ""}With the ${TEAM_ROLES[CHECKS[c.code].hold].label.toLowerCase()}`}</p>
              {missing && c.why && <p className="text-xs text-soft">{c.why}</p>}
              {d.changedSince.includes(c.code) && <p className="text-xs font-medium text-warn">! Recorded after the list was locked{d.atLock?.[c.code] && `. It was ${shown(d.atLock[c.code]!)}`}</p>}
            </li>
          );
        })}
      </ul>
      {adding && <ResultForm caseId={d.case.caseId} history={d.history} first={d.readiness.missing[0] ?? "bmi"} act={act} onClose={() => setAdding(false)} />}
    </Card>
  );
}

function AssessmentForm({ d, act, onClose }: { d: CaseDetail; act: Act; onClose: () => void }) {
  // Text as typed. "" is unanswered and "?" is not known, so nothing is filled in as normal by default.
  const [v, set] = useState<Record<string, string>>(() => Object.fromEntries(ASSESSMENT_FIELDS.map((f) => { const a = d.assessment?.answers[f.path]; return [f.path, a === undefined ? "" : a === null ? "?" : String(a)]; })));
  const save = () => {
    const answers: Answers = Object.fromEntries(ASSESSMENT_FIELDS.map((f) => { const x = v[f.path]!; return [f.path, x === "?" ? null : f.kind === "number" ? Number(x) : f.kind === "boolean" ? x === "true" : x]; }));
    void act.run(() => post(`/mdt/cases/${d.case.caseId}/assessment`, { answers })).then((ok) => { if (ok) onClose(); });
  };
  return (
    <form className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
      {ASSESSMENT_FIELDS.map((f) => {
        const on = (x: string) => set({ ...v, [f.path]: x });
        const label = `${f.label}${f.unit ? ` (${f.unit})` : ""}`;
        return f.kind === "number" ? (
          <div key={f.path}>
            <Field label={label}><input type="number" step={f.step ?? 1} min={f.min} max={f.max} required={v[f.path] !== "?"} disabled={v[f.path] === "?"} className={field} value={v[f.path] === "?" ? "" : v[f.path]} onChange={(e) => on(e.target.value)} /></Field>
            <label className="flex min-h-11 items-center gap-2 text-sm text-soft"><input type="checkbox" aria-label={`${f.label} not known`} className="size-4 accent-plum-600" checked={v[f.path] === "?"} onChange={(e) => on(e.target.checked ? "?" : "")} />Not known</label>
          </div>
        ) : (
          <Field key={f.path} label={label}><select required className={field} value={v[f.path]} onChange={(e) => on(e.target.value)}>
            <option value="">Choose…</option>
            {f.kind === "boolean" ? <><option value="false">No</option><option value="true">Yes</option></> : f.options.map((o) => <option key={o} value={o}>{o}</option>)}
            <option value="?">Not known</option>
          </select></Field>
        );
      })}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-3"><Button kind="primary" type="submit" disabled={act.busy}>Save assessment</Button><Button onClick={onClose}>Close</Button></div>
    </form>
  );
}

function Assessment({ d, canEdit, act }: { d: CaseDetail; canEdit: boolean; act: Act }) {
  const [editing, setEditing] = useState(false);
  const a = d.assessment;
  const say = (x: Answers[string] | undefined) => x === null || x === undefined ? "Not known" : typeof x === "boolean" ? (x ? "Yes" : "No") : String(x);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Assessment</h2>{canEdit && !editing && <Button onClick={() => setEditing(true)}>{a ? "Change" : "Record assessment"}</Button>}</div>
      {editing ? <AssessmentForm d={d} act={act} onClose={() => setEditing(false)} /> : a ? <>
        <dl className="mt-3 grid gap-x-6 text-sm sm:grid-cols-2 lg:grid-cols-3">{ASSESSMENT_FIELDS.map((f) => <div key={f.path} className="flex justify-between gap-3 border-t border-line py-2"><dt className="text-soft">{f.label}</dt><dd className={`text-right font-medium ${a.answers[f.path] === null ? "text-warn" : ""}`}>{say(a.answers[f.path])}</dd></div>)}</dl>
        <p className="mt-2 text-xs text-soft">Recorded by {a.recordedBy}, {ukTime(a.recordedAtUtc)}</p>
      </> : <p className="mt-2 text-sm">Not recorded. The rule needs it to recommend a track.</p>}
    </Card>
  );
}

function Recommendation({ a }: { a: Advice }) {
  return (
    <div className="space-y-2 text-sm">
      <p className="text-lg font-semibold">{a.track ? trackName(a.track) : a.label}</p>
      <p>{a.action}</p>
      {a.sla && <p className="text-soft">{a.sla}</p>}
      {a.cautions.map((c) => <p key={c} className="font-medium text-bad">! {c}</p>)}
      {a.source === "DRAFT" && <p className="font-medium text-warn">! From a draft rule that is not signed. For made-up patients only.</p>}
      <details><summary className="cursor-pointer py-2 text-soft">Why</summary>
        <ul className="space-y-1">{a.details.map((x) => <li key={x.label}><span className="text-soft">{x.label}:</span> {x.value}</li>)}</ul>
        {a.semanticVersion && <p className="mt-1 break-all text-xs text-soft">Rule {a.ruleId} v{a.semanticVersion}, {a.jdmGraphSha256}</p>}</details>
    </div>
  );
}

const DecisionLine = ({ x }: { x: MdtDecision }) => (
  <div className="text-sm">
    <p className="text-lg font-semibold">{x.track ? trackName(x.track) : "Brought back to the next meeting"}</p>
    <p>{x.agreed ? "Agrees with the recommendation." : x.recommended?.track ? `The recommendation was ${trackName(x.recommended.track)}.` : "There was no recommended track."}{x.rationale && <> Reason: {x.rationale}</>}</p>
    <p className="text-soft">{x.decidedBy.name} ({x.decidedBy.registration}), {ukTime(x.decidedAtUtc)}</p>
  </div>
);

function DecisionPanel({ d, act }: { d: CaseDetail; act: Act }) {
  const [form, setForm] = useState<"track" | "back" | null>(null);
  const [pick, setPick] = useState("");
  const { advice, decision } = d;
  const send = (track: Track | null, rationale: string) => void act.run(() => post(`/mdt/cases/${d.case.caseId}/decision`, { adviceId: advice?.adviceId ?? null, track, rationale, basedOnVersion: decision?.version ?? 0 })).then((ok) => { if (ok) setForm(null); });
  const open = !d.canDecide && (!decision || decision.track !== null);
  return (
    <Card>
      <h2 className="font-semibold">MDT decision</h2>
      <div className="mt-2 space-y-3">
        {decision ? <DecisionLine x={decision} /> : <p className="text-sm">Not decided yet.</p>}
        {decision && d.adviceChanged && <Note tone="warn">The records or the recommendation changed after this decision. Check that it still holds.</Note>}
        {d.canDecide && !decision && <p className="text-sm text-soft">{d.canDecide}</p>}
        {open && !form && <div className="flex flex-wrap gap-2">
          {!decision && advice?.track && <Button kind="primary" disabled={act.busy} onClick={() => send(advice.track, "")}>Agree with Track {advice.track}</Button>}
          <Button onClick={() => setForm("track")}>{decision ? "Change the decision" : advice?.track ? "Choose another track" : "Choose a track"}</Button>
          {!decision && <Button onClick={() => setForm("back")}>Bring back next Tuesday</Button>}
        </div>}
        {form === "track" && <NoteForm label="Reason" action="Record decision" busy={act.busy || !pick} onClose={() => setForm(null)} onSubmit={(n) => send(Number(pick) as Track, n)}>
          <fieldset className="text-sm"><legend className="font-medium">Track</legend>{TRACK_IDS.filter((t) => decision ? t !== decision.track : t !== advice?.track).map((t) => <label key={t} className="flex min-h-11 items-center gap-2"><input type="radio" name="track" required className="size-4 accent-plum-600" checked={pick === String(t)} onChange={() => setPick(String(t))} />{trackName(t)}</label>)}</fieldset>
        </NoteForm>}
        {form === "back" && <NoteForm label="Why is it coming back?" action="Bring back" busy={act.busy} onClose={() => setForm(null)} onSubmit={(n) => send(null, n)} />}
        {d.decisions.length > 1 && <details className="text-sm"><summary className="cursor-pointer py-2 text-soft">Earlier decisions ({d.decisions.length - 1})</summary><div className="space-y-3">{d.decisions.slice(1).map((x) => <DecisionLine key={x.decisionId} x={x} />)}</div></details>}
      </div>
    </Card>
  );
}

export function MdtCase({ id, me }: { id: string; me: Me }) {
  const { data: d, error, reload } = useGet<CaseDetail & { patientName: string | null }>(`/mdt/cases/${id}`);
  const team = useGet<{ userId: string | null; active: boolean; pathways: string[] }[]>("/mdt/team");
  const act = useAction(reload);
  const [form, setForm] = useState<"urgent" | "withdraw" | null>(null);
  const listed = !!d?.case.listedLockUtc;
  const back = <a className="inline-flex min-h-11 items-center text-sm text-plum-600 underline underline-offset-2" href={d && !listed ? "#/mdt/next" : "#/mdt"}>Back to the list</a>;
  if (!d) return <div>{back}<Loading error={error} /></div>;
  const canEdit = !!team.data?.some((m) => m.userId === me.userId && m.active && m.pathways.includes("sleep"));
  const send = (path: string, note: string) => act.run(() => post(`/mdt/cases/${id}/${path}`, { note }));
  return (
    <div className="space-y-5">
      <div>{back}
        <h1 className="text-2xl font-semibold text-plum-900">{d.patientName ?? d.case.patientRef}</h1>
        <p className="mt-1">{d.case.question}</p>
        <p className="mt-1 text-sm text-soft"><a className="text-plum-600 underline underline-offset-2" href={patientLink(d.case.patientRef)}>Patient page</a> · {d.case.patientRef} · {d.case.episodeRef} · added by {d.case.addedBy.name}, {ukTime(d.case.addedAtUtc)} · {listed ? `on the list of ${ukTime(d.case.listedLockUtc!)}` : d.readiness.ready ? "complete, waiting for the next lock" : "on hold until the missing results are in"}</p>
      </div>
      {act.problem}
      {d.urgentReviewOpen ? <Note tone="warn">An urgent review is open with a sleep physician.</Note> : d.urgentPrompt && !d.decision && <Note tone="bad">▲ {d.urgentPrompt} Ask for an urgent review if nobody has seen this patient.</Note>}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card><h2 className="font-semibold">Recommendation</h2><div className="mt-2">{d.advice ? <Recommendation a={d.advice} /> : <p className="text-sm">{d.assessment ? "The rule could not run. Try again shortly." : "None yet. Record the assessment first."}</p>}</div></Card>
        {listed ? <DecisionPanel d={d} act={act} /> : <Card><h2 className="font-semibold">MDT decision</h2><p className="mt-2 text-sm">The MDT decides after the list is locked on Tuesday at 12:00.</p></Card>}
      </div>
      <Results d={d} canEdit={canEdit} act={act} />
      <Assessment d={d} canEdit={canEdit} act={act} />
      {form === "urgent" ? <NoteForm label="Why can this not wait?" action="Ask for urgent review" busy={act.busy} onClose={() => setForm(null)} onSubmit={(n) => void send("urgent-review", n.slice(0, 250)).then((ok) => { if (ok) setForm(null); })} />
        : form === "withdraw" ? <NoteForm label="Why is this case being withdrawn?" action="Withdraw case" busy={act.busy} onClose={() => setForm(null)} onSubmit={(n) => void send("withdraw", n).then((ok) => { if (ok) window.location.hash = "#/mdt/next"; })} />
        : <div className="flex flex-wrap gap-2">
            {!d.urgentReviewOpen && <Button kind={d.urgentPrompt && !d.decision ? "danger" : "quiet"} onClick={() => setForm("urgent")}>Ask for urgent review</Button>}
            {!listed && me.permissions.includes("task:coordinate") && <Button onClick={() => setForm("withdraw")}>Withdraw case</Button>}
          </div>}
    </div>
  );
}
