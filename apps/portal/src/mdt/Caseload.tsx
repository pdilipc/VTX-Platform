/** Pathways and services, as in the V3.1 prototype: an overview card for each pathway, then its worklist, cycle and ward stays. */
import { useState, type ReactNode } from "react";
import type { Caseload, CycleStage, PatientRow, WardStay } from "@vtx/mod-01-mdt";
import { CYCLE_PATHWAYS, PATHWAY_INFO, SERVICE_IDS, SERVICES, STAGE_IDS, STAGES, WARDS, type Service, type Stage } from "@vtx/mod-01-mdt/caseload-model";
import { ageOn, LEVELS, type PatientLevel } from "@vtx/mod-01-mdt/patient-card";
import { CHECKS, ukDate, usable } from "@vtx/mod-01-mdt/readiness";
import { PATHWAY_IDS, PATHWAYS, type PathwayKey } from "@vtx/mod-01-mdt/roles";
import { post } from "../api";
import { Button, Card, Chip, Loading, Note, Title, useGet } from "../ui";
import { Field, field, NoteForm, patientLink, Rows, ukDay, ukTime, useAction } from "./shared";

export type CaseloadData = Caseload & { /** null: this person cannot see the rules, which is not the same as there being none. */ rules: Partial<Record<PathwayKey, { ruleId: string; semanticVersion: string; signedBy: string | null; signedAtUtc: string | null }>> | null };
type Act = ReturnType<typeof useAction>;
export const pathwayLink = (k: PathwayKey) => `#/patients/pathway/${k}`;
const link = "text-plum-600 underline underline-offset-2";
const on = (p: PatientRow, k: PathwayKey) => !!p.card?.pathways.some((x) => x.pathway === k);
const LEVEL_IDS: PatientLevel[] = ["URGENT", "REVIEW", "NO_DATA", "NONE"];

const Level = ({ p }: { p: PatientRow }) => p.level === "NONE" ? <span className="whitespace-nowrap text-soft">{LEVELS.NONE.label}</span> : <Chip tone={LEVELS[p.level].tone}>{LEVELS[p.level].icon} {LEVELS[p.level].label}</Chip>;
const Name = ({ p }: { p: PatientRow }) => <><a href={patientLink(p.patientRef)} className="inline-flex min-h-11 items-center text-[15px] font-semibold whitespace-nowrap text-plum-600 hover:underline md:min-h-0">{p.card?.name ?? p.patientRef}</a><span className="block text-soft">{p.card ? `${ageOn(p.card.bornOn, ukDate(new Date()))} years` : "Details not added yet"}</span></>;

/** Rows become blocks with their column names on a phone. */
export function Worktable({ heads, rows }: { heads: string[]; rows: { key: string; cells: ReactNode[] }[] }) {
  return (
    <table className="w-full text-left text-sm">
      <thead className="hidden md:table-header-group"><tr className="text-soft">{heads.map((h) => <th key={h} scope="col" className="pr-4 pb-2 font-normal">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r) => <tr key={r.key} className="block border-t border-line py-3 md:table-row md:py-0">{r.cells.map((c, i) => (
        <td key={heads[i]} className="block py-0.5 pr-4 align-top md:table-cell md:py-3">{i > 1 && <span className="text-soft md:hidden">{heads[i]}: </span>}{c}</td>
      ))}</tr>)}</tbody>
    </table>
  );
}

const Next = ({ p }: { p: PatientRow }) => p.next ? <><span className="block">{p.next.title}</span>{p.next.dueAtUtc && <span className="block text-soft">{p.next.owner ?? "! Nobody"}, due {ukTime(p.next.dueAtUtc)}</span>}</> : <span className="text-soft">Nothing open</span>;
const Measures = ({ title, items }: { title: string; items: readonly string[] }) => <details className="text-sm"><summary className="min-h-6 cursor-pointer font-medium">{title} ({items.length})</summary><p className="mt-1 max-w-3xl text-soft">{items.join(" · ")}</p></details>;

// Overview ------------------------------------------------------------------

export function Overview({ c, patients, act }: { c: CaseloadData; patients: PatientRow[]; act: Act }) {
  const assigned = PATHWAY_IDS.filter((k) => c.myPathways.includes(k)), some = assigned.length > 0 && assigned.length < PATHWAY_IDS.length;
  const [all, setAll] = useState(false);
  const shown = some && !all ? assigned : PATHWAY_IDS;
  return <>
    <div className="flex flex-wrap items-center gap-3"><h2 className="mr-auto text-lg font-semibold">{some && !all ? "Your pathways" : "All pathways"}</h2>{some && <Button onClick={() => setAll(!all)}>{all ? "Show your pathways" : `Show all pathways (${PATHWAY_IDS.length})`}</Button>}</div>
    <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{shown.map((k) => {
      const theirs = patients.filter((p) => on(p, k));
      return <li key={k}><a href={pathwayLink(k)} className="flex h-full flex-col gap-2 rounded-lg border border-line bg-white p-5 hover:border-plum-600">
        <span className="flex items-baseline gap-3"><b className="mr-auto font-semibold text-plum-600">{PATHWAYS[k]}</b><span className="text-sm text-soft">{theirs.length} {theirs.length === 1 ? "patient" : "patients"}</span></span>
        <span className="text-sm">{PATHWAY_INFO[k].conditions}</span>
        <span className="mt-auto flex flex-wrap gap-1.5 pt-1 text-sm">{LEVEL_IDS.map((l) => { const n = theirs.filter((p) => p.level === l).length; return n === 0 ? null : l === "NONE" ? <span key={l} className="py-0.5 text-soft">{n} with no open alert</span> : <Chip key={l} tone={LEVELS[l].tone}>{LEVELS[l].icon} {n} {LEVELS[l].label}</Chip>; })}</span>
      </a></li>;
    })}</ul>
    <OnWard stays={c.stays.filter((s) => shown.includes(s.from))} patients={patients} act={act} showFrom />
  </>;
}

// Monitoring wards ----------------------------------------------------------

export function OnWard({ stays, patients, act, showFrom }: { stays: WardStay[]; patients: PatientRow[]; act: Act; showFrom?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!stays.length) return null;
  const name = (s: WardStay) => patients.find((p) => p.patientRef === s.patientRef)?.card?.name ?? s.patientRef;
  const sorted = [...stays].sort((a, b) => Number(!!b.steppedDown) - Number(!!a.steppedDown) || a.day - b.day);
  return (
    <Rows heading="On a monitoring ward" count={stays.length} sub="Patients stay where they live. The ward lead owns the episode until the pathway accepts them back." empty="">
      {sorted.map((s) => <li key={s.patientRef} className="py-3 text-sm">
        <div className="grid items-center gap-x-4 gap-y-1 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1.4fr)_13rem]">
          <div><a href={patientLink(s.patientRef)} className="text-[15px] font-semibold text-plum-600 hover:underline">{name(s)}</a><span className="block text-soft">{WARDS[s.ward].label}, lead {s.lead}{showFrom && `. From ${PATHWAYS[s.from]}`}</span></div>
          <div>{s.why}<span className="block text-soft">Day {s.day} of {s.days}{s.steppedDown ? ". Ready to return" : s.day > s.days ? "" : `. Returns by day ${s.days}`}</span>{s.day > s.days && !s.steppedDown && <span className="block text-warn">! Past the longest stay. The ward lead needs to decide.</span>}{s.steppedDown && <span className="block">✓ Stepped down by {s.steppedDown.by}, {ukTime(s.steppedDown.atUtc)}. {s.steppedDown.note}</span>}</div>
          <div className="md:text-right">{s.canAccept ? <Button kind="primary" disabled={act.busy} aria-label={`Accept back to pathway: ${name(s)}`} onClick={() => void act.run(() => post(`/mdt/patients/${encodeURIComponent(s.patientRef)}/accept-back`))}>Accept back to pathway</Button>
            : s.canStepDown ? <Button aria-expanded={open === s.patientRef} onClick={() => setOpen(open === s.patientRef ? null : s.patientRef)}>Step down</Button>
            : <span className="text-soft">{s.steppedDown ? "Waiting for the pathway team" : "On the ward"}</span>}</div>
        </div>
        {open === s.patientRef && s.canStepDown && <NoteForm label="Summary for the pathway team: how the patient is now, and what is still to do" action="Step down" busy={act.busy} onClose={() => setOpen(null)} onSubmit={(note) => void act.run(() => post(`/mdt/patients/${encodeURIComponent(s.patientRef)}/step-down`, { note })).then((ok) => { if (ok) setOpen(null); })} />}
      </li>)}
    </Rows>
  );
}

// One pathway ---------------------------------------------------------------

function StageForm({ s, patientRef, pathway, act, onClose }: { s: CycleStage | undefined; patientRef: string; pathway: PathwayKey; act: Act; onClose: () => void }) {
  const [stage, setStage] = useState<Stage | "">("");
  return <NoteForm label="Why is the patient moving?" action="Move" busy={act.busy || !stage} onClose={onClose} onSubmit={(note) => void act.run(() => post(`/mdt/patients/${encodeURIComponent(patientRef)}/stage`, { pathway, stage, note })).then((ok) => { if (ok) onClose(); })}>
    <Field label="New stage"><select required className={field} value={stage} onChange={(e) => setStage(e.target.value as Stage)}><option value="">Choose…</option>{STAGE_IDS.filter((k) => k !== s?.stage).map((k) => <option key={k} value={k}>{STAGES[k]}</option>)}</select></Field>
  </NoteForm>;
}

function Cycle({ k, c, patients, act, picked, onPick }: { k: PathwayKey; c: CaseloadData; patients: PatientRow[]; act: Act; picked: Stage | "NONE" | null; onPick: (s: Stage | "NONE" | null) => void }) {
  const [moving, setMoving] = useState<string | null>(null);
  const stageOf = (p: PatientRow) => c.stages.find((s) => s.patientRef === p.patientRef && s.pathway === k);
  const at = (s: Stage | "NONE") => patients.filter((p) => (stageOf(p)?.stage ?? "NONE") === s);
  const tiles = [...STAGE_IDS, ...(at("NONE").length ? ["NONE" as const] : [])];
  return (
    <Card>
      <h3 className="font-semibold">12-week cycles</h3><p className="text-sm text-soft">Where each of the {patients.length} patients is. Press a stage to see who is there.</p>
      <div role="group" aria-label="Stage" className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">{tiles.map((s) => <button key={s} type="button" aria-pressed={picked === s} onClick={() => { setMoving(null); onPick(picked === s ? null : s); }} className={`min-h-11 rounded-lg border px-3 py-2 text-left ${picked === s ? "border-plum-600" : "border-line hover:border-plum-600"}`}><b className="block text-lg font-semibold">{at(s).length}</b><span className={`text-sm ${picked === s ? "font-semibold text-plum-600" : "text-soft"}`}>{s === "NONE" ? "Not set" : STAGES[s]}</span></button>)}</div>
      {picked && <ul className="mt-3 divide-y divide-line text-sm">{at(picked).map((p) => { const s = stageOf(p); return <li key={p.patientRef} className="py-3"><div className="flex flex-wrap items-center gap-x-4 gap-y-1"><span className="mr-auto"><b className="font-semibold">{p.card?.name}</b>{s?.week && ` · week ${s.week} of 12`}<span className="block text-soft">{s ? `${s.note} ${s.by}, ${ukDay(s.atUtc)}` : "Nobody has set a stage yet."}</span></span>{c.canSetStage.includes(k) && <Button aria-expanded={moving === p.patientRef} onClick={() => setMoving(moving === p.patientRef ? null : p.patientRef)}>{s ? "Move" : "Set the stage"}</Button>}</div>
        {moving === p.patientRef && <StageForm s={s} patientRef={p.patientRef} pathway={k} act={act} onClose={() => setMoving(null)} />}</li>; })}{!at(picked).length && <li className="py-3">Nobody is at this stage.</li>}</ul>}
    </Card>
  );
}

function Rules({ k, c }: { k: PathwayKey; c: CaseloadData }) {
  if (!c.rules) return null;
  const r = c.rules[k];
  return <p className="text-sm">{r ? <><b className="font-semibold">✓ Signed rules in use:</b> version {r.semanticVersion}{r.signedBy && `, signed by ${r.signedBy}`}{r.signedAtUtc && ` on ${ukDay(r.signedAtUtc)}`}. <a className={link} href={`#/pathways/${encodeURIComponent(r.ruleId)}/${encodeURIComponent(r.semanticVersion)}`}>Open the pathway configuration</a></>
    : <><b className="font-semibold">No signed rules yet.</b> Clinicians decide everything on this pathway. <a className={link} href="#/pathways">See pathway configuration</a></>}</p>;
}

export function PathwayDetail({ k, c, patients, act }: { k: PathwayKey; c: CaseloadData; patients: PatientRow[]; act: Act }) {
  const info = PATHWAY_INFO[k], theirs = patients.filter((p) => on(p, k)), [stage, setStage] = useState<Stage | "NONE" | null>(null);
  const cycle = CYCLE_PATHWAYS.includes(k), lines = c.rows.filter((r) => r.on === k);
  const columns = lines[0]?.columns ?? (theirs.some((p) => p.measures.length) ? ["Key results"] : []);
  const shown = stage ? theirs.filter((p) => (c.stages.find((s) => s.patientRef === p.patientRef && s.pathway === k)?.stage ?? "NONE") === stage) : theirs;
  const cells = (p: PatientRow): ReactNode[] => {
    const line = lines.find((r) => r.patientRef === p.patientRef);
    if (!lines.length) return columns.length ? [p.measures.length ? p.measures.map((r) => <span key={r.code} className="block">{CHECKS[r.code].label}: {usable(r) === null ? "not usable" : `${r.value}${CHECKS[r.code].unit === "%" ? "%" : ""}`}</span>) : <span className="text-soft">None yet</span>] : [];
    return columns.map((h) => line?.values[line.columns.indexOf(h)] ?? <span className="text-soft">Not recorded</span>);
  };
  return <>
    <div className="space-y-2"><div><h2 className="text-lg font-semibold">{PATHWAYS[k]}</h2><p className="text-sm text-soft">{info.team}. {info.conditions}.</p></div><Rules k={k} c={c} /><Measures title="Measures this pathway tracks" items={info.measures} /></div>
    {cycle && <Cycle k={k} c={c} patients={theirs} act={act} picked={stage} onPick={setStage} />}
    <OnWard stays={c.stays.filter((s) => s.from === k)} patients={patients} act={act} />
    <Card><h3 className="mb-3 font-semibold">{cycle ? "Therapy worklist, today" : "Worklist"} ({shown.length}{stage && ` of ${theirs.length}`})</h3>
      {shown.length ? <Worktable heads={["Patient", "Now", "Condition", ...columns, "Open work"]} rows={shown.map((p) => ({ key: p.patientRef, cells: [<Name p={p} />, <Level p={p} />, p.card!.pathways.find((x) => x.pathway === k)!.condition, ...cells(p), <Next p={p} />] }))} /> : <p className="text-sm">{theirs.length ? "Nobody is at this stage." : "No patients on this pathway."}</p>}
    </Card>
  </>;
}

/** #/services: work that runs across every pathway. */
export function Services({ service }: { service: Service }) {
  const { data: c, error, reload } = useGet<CaseloadData>("/mdt/caseload");
  const patients = useGet<PatientRow[]>("/mdt/patients");
  void reload;
  if (!c || !patients.data) return <Loading error={error ?? patients.error} />;
  const info = SERVICES[service], rows = (k: Service) => patients.data!.flatMap((p) => { const r = c.rows.find((x) => x.on === k && x.patientRef === p.patientRef); return r ? [{ p, r }] : []; });
  const mine = rows(service), columns = mine[0]?.r.columns ?? [];
  return (
    <div className="space-y-5">
      <Title>Services</Title>
      {(error ?? patients.error) && <Note tone="bad">This list may be out of date. {error ?? patients.error}</Note>}
      <Tabs label="Service" items={SERVICE_IDS.map((k) => ({ href: `#/services/${k}`, label: `${SERVICES[k].label} (${rows(k).length})`, current: k === service }))} />
      <div className="space-y-2"><div><h2 className="text-lg font-semibold">{info.label}</h2><p className="text-sm text-soft">{info.who}</p></div><Measures title="What this service tracks" items={info.measures} /></div>
      <Card><h3 className="mb-3 font-semibold">{info.list} ({mine.length})</h3>
        <Worktable heads={["Patient", "Now", ...columns]} rows={mine.map(({ p, r }) => ({ key: p.patientRef, cells: [<Name p={p} />, <Level p={p} />, ...columns.map((h) => r.values[r.columns.indexOf(h)] ?? "")] }))} /></Card>
    </div>
  );
}

export const Tabs = ({ label, items }: { label: string; items: { href: string; label: string; current: boolean }[] }) => (
  <nav aria-label={label} className="flex flex-wrap gap-x-6 border-b border-line">{items.map((t) => <a key={t.href} href={t.href} aria-current={t.current ? "page" : undefined} className={`-mb-px inline-flex min-h-11 items-center border-b-2 text-sm ${t.current ? "border-plum-600 font-semibold text-plum-600" : "border-transparent text-soft hover:text-ink"}`}>{t.label}</a>)}</nav>
);
