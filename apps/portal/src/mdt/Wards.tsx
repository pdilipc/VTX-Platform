/** Monitoring wards, as in the V3.1 prototype: the four wards, who is on them, and one patient's stay in full. */
import { useEffect, useState } from "react";
import type { PatientRow, WardEpisode } from "@vtx/mod-01-mdt";
import { ADMISSION_REVIEW, WARD_IDS, WARDS, type Criterion, type Ward } from "@vtx/mod-01-mdt/caseload-model";
import { LEVELS } from "@vtx/mod-01-mdt/patient-card";
import { PATHWAYS, type PathwayKey } from "@vtx/mod-01-mdt/roles";
import { post } from "../api";
import { Button, Card, Chip, Loading, Note, Title, useGet } from "../ui";
import { Area, Choice, Form, link, Small } from "./CareLoop";
import { Field, field, NoteForm, patientLink, ukTime, useAction } from "./shared";

type Act = ReturnType<typeof useAction>;
type Open = "review" | "plan" | "down" | null;
const urlOf = (s: WardEpisode) => `/mdt/patients/${encodeURIComponent(s.patientRef)}`;
const plural = (n: number) => `${n} ${n === 1 ? "patient" : "patients"}`;
const HOW = [{ id: "VIDEO", title: "Video" }, { id: "PHONE", title: "Phone" }, { id: "VISIT", title: "Home visit" }] as const;
const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => <div><Small>{label}</Small><div>{children}</div></div>;
const Met = ({ met, label, onChange }: { met: boolean; label: string; onChange: (met: boolean) => void }) => <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-4 accent-plum-600" aria-label={label} checked={met} onChange={(e) => onChange(e.target.checked)} />Met</label>;

function Review({ s, act, onClose }: { s: WardEpisode; act: Act; onClose: () => void }) {
  const [how, setHow] = useState<(typeof HOW)[number]["id"] | null>(null), [score, setScore] = useState(""), [note, setNote] = useState("");
  const [criteria, set] = useState(s.plan!.criteria.map((c) => ({ what: c.what, before: c, value: "", met: false })));
  // Starts empty on purpose: yesterday's answer must not become today's by itself.
  const missing = !how ? "Choose how you reviewed the patient" : !note.trim() ? "Write what you found and decided" : criteria.some((c) => !c.met && !c.value.trim()) ? "Say how each return criterion is today" : null;
  return (
    <Form onSubmit={() => void act.run(() => post(`${urlOf(s)}/ward/REVIEW`, { seen: s.seen, how, score, note, criteria: criteria.map(({ value, met }) => ({ value, met })) })).then((ok) => { if (ok) onClose(); })}>
      <Choice legend="How did you review the patient?" options={[...HOW]} value={how} onChange={setHow} />
      <Field label="Score now, for example NEWS2 2 (optional)"><input className={field} maxLength={300} value={score} onChange={(e) => setScore(e.target.value)} /></Field>
      <Area label="What you found and decided" value={note} onChange={setNote} />
      <fieldset><legend className="text-sm font-medium">Back to pathway: how is each one today?</legend>
        {criteria.map((c, i) => <div key={c.what} className="mt-2 grid items-center gap-x-4 gap-y-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_5rem]"><span>{c.what}{(c.before.value || c.before.met) && <span className="block text-soft">Before: {[c.before.value, c.before.met && "met"].filter(Boolean).join(", ")}</span>}</span><input aria-label={`${c.what}: how it is now`} className={field} maxLength={300} value={c.value} onChange={(e) => set(criteria.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} /><Met met={c.met} label={`${c.what}: met`} onChange={(met) => set(criteria.map((x, j) => (j === i ? { ...x, met } : x)))} /></div>)}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3"><Button kind="primary" type="submit" disabled={act.busy || !!missing}>Save review</Button><Button onClick={onClose}>Close</Button>{missing && <span className="text-soft">{missing}</span>}</div>
    </Form>
  );
}

function PlanForm({ s, act, onClose }: { s: WardEpisode; act: Act; onClose: () => void }) {
  const p = s.plan;
  const [f, set] = useState({ where: s.where, treatment: p?.treatment ?? "", monitoring: p?.monitoring ?? "", worse: p?.worse ?? "", score: p?.score ?? "" });
  const [criteria, setCriteria] = useState<Criterion[]>(p?.criteria ?? WARDS[s.ward].criteria.map((what) => ({ what, value: "", met: false })));
  const [checks, setChecks] = useState(p?.checks ?? [{ what: "", when: "" }]);
  const missing = !f.where.trim() ? "Say where the patient is staying" : !f.treatment.trim() ? "Write the treatment" : !f.monitoring.trim() ? "Write what is monitored" : !f.worse.trim() ? "Write what to do if it gets worse" : !criteria.some((c) => c.what.trim()) ? "Write at least one return criterion" : null;
  const text = (k: keyof typeof f, label: string) => <Area label={label} rows={2} value={f[k]} onChange={(v) => set({ ...f, [k]: v })} />;
  return (
    <Form onSubmit={() => void act.run(() => post(`${urlOf(s)}/ward/PLAN`, { seen: s.seen, plan: { ...f, checks, criteria } })).then((ok) => { if (ok) onClose(); })}>
      <div className="grid gap-4 md:grid-cols-2">{text("treatment", "Treatment")}{text("monitoring", "Monitoring")}{text("worse", "If it gets worse: what, and who to call")}{text("where", "Where the patient is staying")}</div>
      <fieldset><legend className="text-sm font-medium">What the nurse does, and when</legend>
        {checks.map((c, i) => <div key={i} className="mt-2 grid gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"><input aria-label={`Nurse check ${i + 1}`} className={field} maxLength={300} value={c.what} onChange={(e) => setChecks(checks.map((x, j) => (j === i ? { ...x, what: e.target.value } : x)))} /><input aria-label={`When, check ${i + 1}`} placeholder="When" className={field} maxLength={300} value={c.when} onChange={(e) => setChecks(checks.map((x, j) => (j === i ? { ...x, when: e.target.value } : x)))} /></div>)}
        {checks.length < 12 && <Button className="mt-2" onClick={() => setChecks([...checks, { what: "", when: "" }])}>Add a check</Button>}
      </fieldset>
      <fieldset><legend className="text-sm font-medium">What has to be true before the patient goes back</legend>
        {criteria.map((c, i) => <input key={i} aria-label={`Return criterion ${i + 1}`} className={`${field} mt-2`} maxLength={300} value={c.what} onChange={(e) => setCriteria(criteria.map((x, j) => (j === i ? { ...x, what: e.target.value } : x)))} />)}
        {criteria.length < 12 && <Button className="mt-2" onClick={() => setCriteria([...criteria, { what: "", value: "", met: false }])}>Add a criterion</Button>}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3"><Button kind="primary" type="submit" disabled={act.busy || !!missing}>Save ward plan</Button><Button onClick={onClose}>Close</Button>{missing && <span className="text-soft">{missing}</span>}</div>
    </Form>
  );
}

function Checks({ s, act }: { s: WardEpisode; act: Act }) {
  const [not, setNot] = useState<string | null>(null);
  const send = (what: string, done: boolean, note: string) => act.run(() => post(`${urlOf(s)}/ward/CHECK`, { seen: s.seen, what, done, note }));
  return <ul className="mt-1 divide-y divide-line">{s.checks.map((c) => (
    <li key={c.what} className="py-2"><div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <div className="min-w-0 flex-1 basis-60">{c.what}<span className="block text-soft">{c.when}</span>{c.last && <span className={`block ${c.last.done ? "text-ok" : "text-warn"}`}>{c.last.done ? "✓ Done" : "! Not done"}, {ukTime(c.last.atUtc)}, {c.last.by}{c.last.note && `. ${c.last.note}`}</span>}</div>
      {s.canCheck && <div className="flex gap-2"><Button disabled={act.busy} aria-label={`Done: ${c.what}`} onClick={() => void send(c.what, true, "")}>Done</Button><Button aria-expanded={not === c.what} aria-label={`Not done: ${c.what}`} onClick={() => setNot(not === c.what ? null : c.what)}>Not done</Button></div>}
    </div>
    {not === c.what && <NoteForm label="Why was it not done, and what did you do instead?" action="Save" busy={act.busy} onClose={() => setNot(null)} onSubmit={(note) => void send(c.what, false, note).then((ok) => { if (ok) setNot(null); })} />}</li>))}</ul>;
}

/** One stay in full. Also on the patient's own page. */
export function Episode({ s, name, level, act, onPage = false }: { s: WardEpisode; name: string; level?: PatientRow["level"]; act: Act; onPage?: boolean }) {
  const [open, setOpen] = useState<Open>(null);
  const w = WARDS[s.ward], p = s.plan, met = p?.criteria.filter((c) => c.met).length ?? 0, all = !!p && met === p.criteria.length, close = () => setOpen(null);
  const main: Open = !p ? "plan" : all ? "down" : "review", act1 = (id: Exclude<Open, null>, label: string) => <Button kind={main === id && !open ? "primary" : "quiet"} aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>{label}</Button>;
  return (
    <section id="ward-stay" aria-label="Ward stay" className="scroll-mt-4 divide-y divide-line rounded-lg border border-line bg-white px-5 text-sm [&>*]:py-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><h2 className="text-lg font-semibold">{onPage ? `${w.label} monitoring ward` : name}</h2>{level && level !== "NONE" && <Chip tone={LEVELS[level].tone}>{LEVELS[level].icon} {LEVELS[level].label}</Chip>}
        {!onPage && <a className={`ml-auto ${link}`} href={patientLink(s.patientRef)}>Open {name}'s page</a>}
        <p className="basis-full text-soft">{!onPage && `${w.label} monitoring ward · `}Day {s.day} of {s.days} · lead {s.lead}{s.score && ` · ${s.score}`}</p>
        {s.day > s.days && !s.steppedDown && <p className="basis-full text-warn">! Past the longest stay. The ward lead needs to decide.</p>}
      </div>
      <div>
        {s.steppedDown ? <><b className="font-semibold">✓ Stepped down by {s.steppedDown.by}, {ukTime(s.steppedDown.atUtc)}.</b> Waiting for {PATHWAYS[s.from]} to accept.
          {s.canAccept && <p className="mt-3"><Button kind="primary" disabled={act.busy} onClick={() => void act.run(() => post(`${urlOf(s)}/accept-back`))}>Accept back to pathway</Button></p>}</>
          : <><Small>Next</Small><p>{!p && <><b className="font-semibold">Ward plan from {s.lead}</b>. </>}{s.reviewOverdue ? <span className="text-warn">! Review was due {ukTime(s.nextReviewUtc!)}</span> : <>Next review {ukTime(s.nextReviewUtc!)}</>}, {s.lead}</p>
            {(s.canPlan || s.canStepDown) && <div className="mt-3 flex flex-wrap gap-2">{p && s.canPlan && act1("review", "Record review")}{s.canStepDown && p && act1("down", "Step down")}{s.canPlan && act1("plan", p ? "Change plan" : "Write the ward plan")}</div>}
            {open === "review" && <Review s={s} act={act} onClose={close} />}{open === "plan" && <PlanForm s={s} act={act} onClose={close} />}
            {open === "down" && <NoteForm label="Summary for the pathway team: how the patient is now, and what is still to do" action="Step down" busy={act.busy} onClose={close} onSubmit={(note) => void act.run(() => post(`${urlOf(s)}/step-down`, { note })).then((ok) => { if (ok) close(); })}>{!all && <p className="text-warn">! {met} of {p!.criteria.length} return criteria met. Say why the patient can still go back.</p>}</NoteForm>}</>}
      </div>
      <div className="space-y-3"><h3 className="font-semibold">Referral</h3><div className="grid gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-4"><Fact label="Where">{s.where || "Not written yet"}</Fact><Fact label="From pathway">{PATHWAYS[s.from]}</Fact><Fact label="Referred by">{s.admittedBy}<span className="block text-soft">{ukTime(s.admittedAtUtc)}</span></Fact><Fact label="Accepted by">{s.acceptedBy || "Waiting for the ward lead"}</Fact></div><Fact label="Reason">{s.why}</Fact></div>
      {p && <div className="grid gap-x-6 gap-y-3 md:grid-cols-2"><Fact label="Treatment">{p.treatment}</Fact><Fact label="Monitoring">{p.monitoring}</Fact></div>}
      {s.checks.length > 0 && <div><h3 className="font-semibold">Nurse's part</h3><Checks s={s} act={act} /></div>}
      {s.tasks.length > 0 && <div><h3 className="font-semibold">Plan actions</h3><ul className="mt-1 divide-y divide-line">{s.tasks.map((t) => <li key={t.title + t.dueAtUtc} className="flex flex-wrap gap-x-4 py-2"><span className="min-w-0 flex-1 basis-60">{t.title}<span className="block text-soft">{t.owner ?? "! Nobody yet"}</span></span><span>{t.status === "DONE" ? <span className="text-ok">✓ Done</span> : Date.parse(t.dueAtUtc) < Date.now() ? <span className="text-warn">! Overdue since {ukTime(t.dueAtUtc)}</span> : `Due ${ukTime(t.dueAtUtc)}`}</span></li>)}</ul></div>}
      {p && <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
        <div><h3 className="font-semibold">Back to pathway: {met} of {p.criteria.length} met</h3><ul className="mt-1 space-y-1">{p.criteria.map((c) => <li key={c.what}><span className={c.met ? "text-ok" : "text-soft"}>{c.met ? "✓ Met." : "○ Not yet."}</span> {c.what}{c.value && <span className="text-soft">: {c.value}</span>}</li>)}</ul></div>
        <div><h3 className="font-semibold">If it gets worse</h3><p className="mt-1">{p.worse}</p></div></div>}
      {s.log.length > 0 && <div><h3 className="font-semibold">Daily review notes</h3><ol className="mt-1 divide-y divide-line">{s.log.map((l) => <li key={l.atUtc + l.what} className="grid gap-x-4 py-2 md:grid-cols-[9rem_minmax(0,1fr)]"><span className="text-soft">{ukTime(l.atUtc)}</span><span><b className="font-semibold">{l.by}</b>, {l.what.toLowerCase()}. {l.note}</span></li>)}</ol></div>}
    </section>
  );
}

function Admit({ patients, patientRef, act, count, onClose }: { patients: PatientRow[]; patientRef: string; act: Act; count: (w: Ward) => number; onClose: () => void }) {
  const [f, set] = useState({ patientRef, ward: null as Ward | null, from: "" as PathwayKey | "", where: "", why: "", criteriaMet: false });
  const all = patients.filter((p) => p.card).sort((a, b) => a.card!.name.localeCompare(b.card!.name)), from = [...new Set(all.find((p) => p.patientRef === f.patientRef)?.card!.pathways.map((x) => x.pathway))];
  const pathway = f.from && from.includes(f.from) ? f.from : from.length === 1 ? from[0]! : "", w = f.ward && WARDS[f.ward];
  const missing = !f.patientRef ? "Choose a patient" : !pathway ? "Choose the pathway" : !w ? "Choose a ward" : !f.criteriaMet ? "Check the entry criteria" : !f.where.trim() ? "Say where the patient is staying" : !f.why.trim() ? "Write the reason" : null;
  return (
    <Card><h2 className="font-semibold">Admit a patient</h2><p className="mt-1 text-sm text-soft">The patient stays where they live. The ward lead is asked now, and has one hour to review and write the plan. If the patient is in danger, call 999 first.</p>
      <Form onSubmit={() => void act.run(() => post(`/mdt/patients/${encodeURIComponent(f.patientRef)}/ward-admit`, { ward: f.ward, from: pathway, where: f.where, why: f.why, criteriaMet: f.criteriaMet })).then((ok) => { if (ok) { window.location.hash = `/wards/${f.patientRef}`; onClose(); } })}>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Patient"><select className={field} value={f.patientRef} onChange={(e) => set({ ...f, patientRef: e.target.value, from: "" })}><option value="">Choose…</option>{all.map((p) => <option key={p.patientRef} value={p.patientRef}>{p.card!.name}, {p.patientRef}</option>)}</select></Field>
          <Field label="From pathway"><select className={field} value={pathway} onChange={(e) => set({ ...f, from: e.target.value as PathwayKey })}><option value="">Choose…</option>{from.map((k) => <option key={k} value={k}>{PATHWAYS[k]}</option>)}</select></Field>
        </div>
        <Choice legend="Ward" options={WARD_IDS.map((id) => ({ id, title: WARDS[id].label, sub: WARDS[id].covers }))} value={f.ward} onChange={(ward) => set({ ...f, ward, criteriaMet: false })} />
        {w && <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-plum-600" checked={f.criteriaMet} onChange={(e) => set({ ...f, criteriaMet: e.target.checked })} /><span><b className="font-semibold">Entry criteria met.</b> {w.admit}</span></label>}
        {f.ward && count(f.ward) >= WARDS[f.ward].limit && <p className="text-sm text-warn">! This ward is at its limit of {WARDS[f.ward].limit}. Speak to the ward lead before you admit.</p>}
        <Field label="Where the patient is staying, and who is with them"><input className={field} maxLength={300} value={f.where} onChange={(e) => set({ ...f, where: e.target.value })} /></Field>
        <Area label="Reason: what changed, with the readings" rows={2} value={f.why} onChange={(why) => set({ ...f, why })} />
        <div className="flex flex-wrap items-center gap-3"><Button kind="primary" type="submit" disabled={act.busy || !!missing}>Admit to ward</Button><Button onClick={onClose}>Close</Button>{missing && <span className="text-sm text-soft">{missing}</span>}</div>
      </Form>
    </Card>
  );
}

/** #/wards, #/wards/<patient>, and #/wards/admit/<patient>. */
export function Wards({ rest }: { rest: string }) {
  const { data, error, reload } = useGet<WardEpisode[]>("/mdt/wards"), patients = useGet<PatientRow[]>("/mdt/patients"), again = patients.reload;
  const act = useAction(() => Promise.all([reload(), again()]));
  const [ward, setWard] = useState<Ward | "all">("all");
  useEffect(() => { const id = setInterval(() => void reload(), 30_000); return () => clearInterval(id); }, [reload]);
  if (!data || !patients.data) return <Loading error={error ?? patients.error} />;
  const adding = rest === "admit" || rest.startsWith("admit/"), wanted = decodeURIComponent(rest), count = (w: Ward) => data.filter((s) => s.ward === w).length;
  const row = (s: WardEpisode) => patients.data!.find((p) => p.patientRef === s.patientRef), name = (s: WardEpisode) => row(s)?.card?.name ?? s.patientRef;
  const shown = data.filter((s) => ward === "all" || s.ward === ward).sort((a, b) => Number(b.reviewOverdue) - Number(a.reviewOverdue) || WARD_IDS.indexOf(a.ward) - WARD_IDS.indexOf(b.ward) || a.day - b.day);
  const s = shown.find((x) => x.patientRef === wanted) ?? shown[0], w = ward === "all" ? null : WARDS[ward];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3"><Title sub="Patients stay where they live. The team reviews them by video, phone and device readings, and visits only when the plan or an alert needs it.">Monitoring wards</Title>{!adding && <Button kind="primary" onClick={() => { window.location.hash = "/wards/admit"; }}>Admit a patient</Button>}</div>
      {error && <Note tone="bad">This list may be out of date. {error}</Note>}{act.problem}
      {adding && <Admit key={rest} patients={patients.data} patientRef={decodeURIComponent(rest.slice(6))} act={act} count={count} onClose={() => { if (window.location.hash.startsWith("#/wards/admit")) window.location.hash = "/wards"; }} />}
      {!adding && <><div role="group" aria-label="Ward" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{WARD_IDS.map((k) => <button key={k} type="button" aria-pressed={ward === k} onClick={() => setWard(ward === k ? "all" : k)} className={`rounded-lg border bg-white p-4 text-left text-sm ${ward === k ? "border-plum-600" : "border-line hover:border-plum-600"}`}>
        <b className="block text-[15px] font-semibold">{WARDS[k].label}</b><span className="block">{count(k) >= WARDS[k].limit ? <span className="text-warn">! {plural(count(k))}, at the limit of {WARDS[k].limit}</span> : `${plural(count(k))}, limit ${WARDS[k].limit}`}</span><span className="block text-soft">{WARDS[k].round}</span></button>)}</div>
      {w && <Card className="grid gap-x-6 gap-y-3 text-sm md:grid-cols-3"><Fact label="Admit when">{w.admit}</Fact><Fact label="Back to pathway when">{w.back}</Fact><Fact label="Reviews">{w.round}, by video or phone. Up to {w.days} days</Fact></Card>}
      {!s ? <Card><p className="text-sm">Nobody is on {w ? "this ward" : "a monitoring ward"}.</p></Card> : <div className="grid items-start gap-4 lg:grid-cols-[minmax(15rem,1fr)_minmax(0,2fr)]">
        <nav aria-label="Patients on the ward" className="overflow-hidden rounded-lg border border-line bg-white"><ul className="divide-y divide-line">{shown.map((x) => { const l = row(x)?.level; return <li key={x.stayRef}><a href={`#/wards/${encodeURIComponent(x.patientRef)}`} aria-current={x === s ? "true" : undefined} className={`flex items-start gap-3 px-4 py-3 text-sm ${x === s ? "bg-plum-50" : "hover:bg-plum-25"}`}>
          <span className="min-w-0 flex-1"><b className="text-[15px] font-semibold">{name(x)}</b><span className="block text-soft">{WARDS[x.ward].label}, day {x.day} of {x.days}</span><span className="block text-soft">{x.where}</span>{x.steppedDown ? <span className="block">✓ Ready to return</span> : x.tasks.some((t) => t.title === ADMISSION_REVIEW && t.status !== "DONE") ? <span className="block text-warn">! Waiting for the ward plan</span> : x.reviewOverdue && <span className="block text-warn">! Review overdue</span>}</span>
          {l && l !== "NONE" && <Chip tone={LEVELS[l].tone}>{LEVELS[l].icon} {LEVELS[l].label}</Chip>}</a></li>; })}</ul></nav>
        <Episode key={s.stayRef} s={s} name={name(s)} level={row(s)?.level} act={act} />
      </div>}</>}
    </div>
  );
}
