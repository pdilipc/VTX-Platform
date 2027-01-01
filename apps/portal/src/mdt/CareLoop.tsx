/** The care loop: the ring, the next step, what has been done and the team's messages. Layout and wording follow the V3.1 prototype. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { LoopView, NextHolder, PatientPage as Page } from "@vtx/mod-01-mdt";
import {
  BLOOD_BANDS, BLOOD_TESTS, CALM_REASONS, CONFIRM, DEVICES, DISMISS_REASONS, GP_OUTCOMES, news2, NEWS2_LABELS, OUTCOMES, PHASES, STATION_IDS, STATIONS, vitalLine,
  type ActKind, type Bloods, type BloodTest, type CalmReason, type Device, type DismissReason, type LoopPlan, type Station, type Vitals,
} from "@vtx/mod-01-mdt/loop-model";
import { noAllergy } from "@vtx/mod-01-mdt/patient-card";
import { atHome, HOME_TEXT, RED_FLAG_NOTE, sbarDraft } from "@vtx/mod-01-mdt/walkthrough";
import { demoSignIn, post } from "../api";
import { Button, Card, Chip } from "../ui";
import { walking } from "./Walkthrough";
import { Field, field, NoteForm, ukTime, type useAction } from "./shared";

type Act = ReturnType<typeof useAction>;
type Send = (kind: ActKind, body: object) => void;
interface StepProps { v: LoopView; d: Page; send: Send; busy: boolean; onTab: (t: "plan" | "medicines" | "session") => void }

export const link = "text-plum-600 underline underline-offset-2";
export const clock = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }).format(new Date(iso));
/** Value for a date and time box, which works in this computer's time. */
const local = (hours: number) => { const t = new Date(Date.now() + hours * 3_600_000); return new Date(t.getTime() - t.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };
const ago = (iso: string) => { const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000)); return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} days`; };

/** Sign-in as the next person. The server offers the name only for a made-up example, and accepts it only on a demo. */
export const DemoNext = ({ next }: { next: NextHolder }) => next.demoUserId ? (
  <Button onClick={() => void demoSignIn(next.demoUserId!).then((show) => show())}>Demo: carry on as {next.name}</Button>
) : null;

// The ring ------------------------------------------------------------------

export const at = (i: number, r: number, of = 8) => { const a = (i / of) * 2 * Math.PI - Math.PI / 2; return [130 + r * Math.cos(a), 112 + r * Math.sin(a)] as const; };
export const arc = (i: number, of = 8) => { const [x, y] = at(i, 78, of), [X, Y] = at(i + 1, 78, of); return `M${x} ${y}A78 78 0 0 1 ${X} ${Y}`; };
const STATE_WORD = { DONE: "done", NOW: "now", TODO: "not started", SKIPPED: "not needed" } as const;

function Ring({ v, left, picked, onPick }: { v: LoopView; /** The ward stay from this alert has ended. */ left: boolean; picked: Station | null; onPick: (s: Station | null) => void }) {
  const state = (i: number) => v.stations[i % 8]!.state;
  const step = v.stations.findIndex((s) => s.state === "NOW") + 1;
  const closed = v.phase === "CLOSED", plan = closed && !left ? v.plan : null;
  const day = plan ? Math.min(plan.days, Math.floor((Date.now() - new Date(v.stations[7]!.atUtc!).getTime()) / 86_400_000) + 1) : 0;
  const centre = !closed ? [`Step ${step} of 8`, `since ${clock(v.signal.sinceUtc)}`] : [left ? "Back on pathway" : OUTCOMES[v.outcome!].centre, ...(plan ? [`Day ${day} of up to ${plan.days}`, plan.review] : ["Loop closed"])];
  const round = 2 * Math.PI * 52;
  return (
    <div className="flex flex-col items-center">
      <div className="relative w-[260px]">
        <svg viewBox="0 0 260 224" className="block w-full overflow-visible" role="img" aria-label={`Care loop. ${v.stations.map((s) => `${STATIONS[s.id].label}: ${STATE_WORD[s.state]}`).join(", ")}.`}>
          {STATION_IDS.map((id, i) => {
            const a = state(i), b = state(i + 1), green = a === "DONE" && b === "DONE" && (i < 7 || closed);
            return <path key={id} d={arc(i)} fill="none" strokeLinecap="round" stroke={green ? "var(--color-ok)" : b === "NOW" ? "var(--color-plum-600)" : "var(--color-line)"} strokeWidth={green || b === "NOW" ? 2.5 : 2} strokeDasharray={b === "NOW" || a === "SKIPPED" || b === "SKIPPED" ? "4 4" : undefined} />;
          })}
          {plan && <><circle cx="130" cy="112" r="52" fill="none" stroke="var(--color-line)" strokeWidth="5" />
            <circle cx="130" cy="112" r="52" fill="none" stroke="var(--color-plum-600)" strokeWidth="5" strokeLinecap="round" strokeDasharray={`${(round * day) / plan.days} ${round}`} transform="rotate(-90 130 112)" /></>}
          {v.stations.map((s, i) => {
            const [x, y] = at(i, 78), now = s.state === "NOW", done = s.state === "DONE";
            return <g key={s.id}>{now && <circle cx={x} cy={y} r="17" fill="var(--color-plum-600)" opacity=".18" />}
              <circle cx={x} cy={y} r="12" fill={done ? "var(--color-ok)" : now ? "var(--color-plum-600)" : "#fff"} stroke={done ? "var(--color-ok)" : now ? "var(--color-plum-600)" : "var(--color-soft)"} strokeWidth="1.2" strokeDasharray={s.state === "SKIPPED" ? "3 3" : undefined} />
              <text x={x} y={y + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill={done || now ? "#fff" : "var(--color-soft)"}>{s.state === "SKIPPED" ? "–" : STATIONS[s.id].letter}</text></g>;
          })}
        </svg>
        <p className="pointer-events-none absolute top-1/2 left-1/2 w-24 -translate-x-1/2 -translate-y-1/2 text-center text-xs leading-snug"><b className="block font-semibold">{centre[0]}</b>{centre.slice(1).map((c) => <span key={c} className="block text-[11px] text-soft">{c}</span>)}</p>
        {v.stations.map((s, i) => {
          const [x, y] = at(i, 97), side = i === 0 || i === 4 ? "-translate-x-1/2" : i > 4 ? "-translate-x-full" : "";
          const top = i === 0 ? y - 8 : i === 4 ? y + 8 : y;
          return <button key={s.id} type="button" aria-pressed={picked === s.id} title={`${STATIONS[s.id].what}: ${STATE_WORD[s.state]}`} onClick={() => onPick(picked === s.id ? null : s.id)}
            className={`absolute min-h-6 -translate-y-1/2 whitespace-nowrap rounded px-1 text-xs ${side} ${s.state === "NOW" ? "font-semibold text-plum-600" : ""} ${picked === s.id ? "underline underline-offset-4" : ""}`} style={{ left: `${(x / 260) * 100}%`, top: `${(top / 224) * 100}%` }}>{STATIONS[s.id].label}</button>;
        })}
      </div>
      {v.holder && v.phase !== "CLOSED" && <p className="mt-4 text-center text-sm"><b className="font-semibold">{PHASES[v.phase].now}</b> · {v.holder.name ?? <b className="text-bad">! Nobody can take this</b>} · due {clock(v.holder.dueAtUtc)}</p>}
    </div>
  );
}

// Messages ------------------------------------------------------------------

function Messages({ v, d, act, picked, onPick }: { v: LoopView; d: Page; act: Act; picked: Station | null; onPick: (s: Station | null) => void }) {
  const [to, setTo] = useState<string | null>(null);
  const [text, setText] = useState("");
  const shown = v.messages.filter((m) => !picked || m.station === picked);
  // The newest message is at the bottom, so start there.
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, [shown.length, picked]);
  const others = v.team.filter((m) => m.memberId !== d.myMemberId);
  const send = () => void act.run(() => post(`/mdt/patients/${encodeURIComponent(d.patientRef)}/loop-messages`, { episodeRef: v.episodeRef, to, text })).then((ok) => { if (ok) setText(""); });
  return (
    <div>
      <h2 className="font-semibold">Team messages</h2>
      {!v.limited && <p className="text-sm text-soft">This episode · {v.team.map((m) => m.name).join(" · ")}</p>}
      {picked && <p className="mt-2 flex items-center gap-3 text-sm">Showing {STATIONS[picked].label} messages<button type="button" className={`ml-auto min-h-6 ${link}`} onClick={() => onPick(null)}>Show all</button></p>}
      {shown.length ? <ul ref={list} className="mt-3 max-h-[28rem] space-y-3 overflow-y-auto text-sm">{shown.map((m, i) => (
        <li key={i}><p className="text-xs text-soft"><b className="font-semibold text-ink">{m.mine ? "You" : m.from}</b> to {m.to} · {ukTime(m.atUtc)}{m.station && ` · ${STATIONS[m.station].label}`}</p><p className="mt-1 rounded-lg border border-line px-3 py-2 whitespace-pre-wrap">{m.text}</p></li>
      ))}</ul> : <p className="mt-3 text-sm text-soft">No messages yet.</p>}
      <form className="mt-4 border-t border-line pt-3" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <div role="group" aria-label="Send to" className="mb-2 flex flex-wrap items-center gap-1.5 text-xs"><span className="font-medium">To</span>
          {[{ memberId: null, name: "Everyone" }, ...others].map((m) => <button key={m.name} type="button" aria-pressed={to === m.memberId} onClick={() => setTo(m.memberId)} className={`min-h-7 rounded-full border px-3 ${to === m.memberId ? "border-plum-600 font-semibold text-plum-600" : "border-line"}`}>{m.name}</button>)}</div>
        <div className="flex items-end gap-2"><textarea aria-label="Message" rows={2} maxLength={2000} placeholder="Write to the team on this episode" className={`${field} mt-0 py-2`} value={text} onChange={(e) => setText(e.target.value)} />
          <Button type="submit" disabled={act.busy || !text.trim()}>Send</Button></div>
      </form>
    </div>
  );
}

// Small parts of the forms --------------------------------------------------

export const Small = ({ children }: { children: ReactNode }) => <p className="text-xs font-medium text-soft">{children}</p>;
export function Choice<T extends string>({ legend, options, value, onChange }: { legend: string; options: { id: T; title: string; sub?: string }[]; value: T | null; onChange: (v: T) => void }) {
  return (
    <fieldset><legend className="text-sm font-medium">{legend}</legend>
      <div className="mt-1 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{options.map((o) => (
        <label key={o.id} className="flex min-h-11 cursor-pointer items-start gap-2 rounded-lg border border-line px-3 py-2 text-sm has-checked:border-plum-600">
          <input type="radio" name={legend} className="mt-0.5 size-4 shrink-0 accent-plum-600" checked={value === o.id} onChange={() => onChange(o.id)} /><span><b className="font-semibold">{o.title}</b>{o.sub && <span className="block text-xs text-soft">{o.sub}</span>}</span>
        </label>
      ))}</div>
    </fieldset>
  );
}
export const Confirm = ({ legend, items, value, onChange }: { legend: string; items: readonly string[]; value: string[]; onChange: (v: string[]) => void }) => (
  <fieldset className="text-sm"><legend className="font-medium">{legend}</legend>{items.map((x) => <label key={x} className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-4 shrink-0 accent-plum-600" checked={value.includes(x)} onChange={(e) => onChange(e.target.checked ? [...value, x] : value.filter((y) => y !== x))} />{x}</label>)}</fieldset>
);
export const Area = ({ label, value, onChange, rows = 3 }: { label: string; value: string; onChange: (v: string) => void; rows?: number }) => <Field label={label}><textarea rows={rows} maxLength={2000} className={`${field} py-2`} value={value} onChange={(e) => onChange(e.target.value)} /></Field>;
const Due = ({ label, value, onChange, hours }: { label: string; value: string; onChange: (v: string) => void; hours: number[] }) => (
  <div><Field label={label}><input type="datetime-local" className={field} value={value} onChange={(e) => onChange(e.target.value)} /></Field>
    <div className="mt-2 flex flex-wrap gap-2">{hours.map((h) => <button key={h} type="button" onClick={() => onChange(local(h))} className="min-h-7 rounded-full border border-line px-3 text-xs">In {h} h</button>)}</div></div>
);
/** The main action, and what is still missing before it can be pressed. */
export function Go({ label, missing, busy, example, children }: { label: string; missing: string | null | false; busy: boolean; example?: (() => void) | false | null; children?: ReactNode }) {
  // In a walk-through the form opens filled in, so people see what each person would send.
  useEffect(() => { if (example && walking()) example(); }, []);
  return <div className="flex flex-wrap items-center gap-3"><Button kind="primary" type="submit" disabled={busy || !!missing}>{label}</Button>{children}{missing && <span className="text-sm text-warn">{missing}</span>}
    {example && <Button className="ml-auto" onClick={example}>Fill in the example</Button>}</div>;
}
export const Form = ({ onSubmit, children }: { onSubmit: () => void; children: ReactNode }) => <form noValidate className="mt-4 space-y-4" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>{children}</form>;

const Checks = ({ plan, d, v }: { plan: LoopPlan; d?: Page; v?: LoopView }) => (
  <ul className="divide-y divide-line text-sm">{plan.checks.map((c) => {
    const task = v && d?.tasks.find((t) => t.episodeRef === `${v.episodeRef}-PLAN` && t.title === c.what);
    return <li key={c.what} className="grid gap-x-3 py-2 sm:grid-cols-[9rem_minmax(0,1fr)]"><b className="font-semibold">{c.when}</b><span>{c.what}<span className="block text-xs text-soft">{task?.ownerName ? `With ${task.ownerName}, due ${ukTime(task.dueAtUtc)}` : c.who}{!c.role && ". VTX does not track this one yet"}</span></span></li>;
  })}</ul>
);

// The eight steps -----------------------------------------------------------

function Decide({ send, busy, onTab }: StepProps) {
  const falseAlarm = walking() === "DISMISSED";
  const [dismissing, setDismissing] = useState(falseAlarm);
  const [reason, setReason] = useState<DismissReason | null>(falseAlarm ? "ARTEFACT" : null);
  const [note, setNote] = useState("");
  const needsNote = !!reason && DISMISS_REASONS[reason].note && !note.trim();
  const go = (decision: string) => send("DECIDE", { decision, reason: null, note: "" });
  return <>
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <Button kind="primary" disabled={busy} onClick={() => go("REVIEW")}>Act on Review</Button>
      <Button disabled={busy} onClick={() => go("URGENT")}>Escalate to Urgent</Button>
      <button type="button" aria-expanded={dismissing} className={`min-h-11 text-sm ${link}`} onClick={() => setDismissing(!dismissing)}>Dismiss with reason</button>
      <button type="button" className={`ml-auto min-h-11 text-sm ${link}`} onClick={() => onTab("plan")}>Escalation plan</button>
    </div>
    {dismissing && <Form onSubmit={() => send("DECIDE", { decision: "DISMISS", reason, note })}>
      <Choice legend="Why dismiss this alert?" options={(Object.keys(DISMISS_REASONS) as DismissReason[]).map((id) => ({ id, title: DISMISS_REASONS[id].label }))} value={reason} onChange={setReason} />
      <Area label={reason && DISMISS_REASONS[reason].note ? "Note" : "Note (optional)"} rows={2} value={note} onChange={setNote} />
      <Go label="Dismiss alert" busy={busy} missing={!reason ? "Choose a reason" : needsNote && "This reason needs a note"} />
    </Form>}
  </>;
}

function Assign({ v, send, busy, bloods }: StepProps & { bloods: boolean }) {
  const ex = v.signal.example;
  const [memberId, setMember] = useState<string | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [due, setDue] = useState("");
  const [note, setNote] = useState("");
  const missing = !bloods && !devices.length ? "Choose a device" : !memberId ? "Choose who will do it" : !due && "Choose when it is due";
  return (
    <Form onSubmit={() => send(bloods ? "ASSIGN_BLOODS" : "ASSIGN_CHECK", { memberId, dueAt: new Date(due).toISOString(), note, ...(bloods ? {} : { devices }) })}>
      {!bloods && <fieldset><legend className="text-sm font-medium">Devices to use</legend><div className="mt-1 grid gap-2 sm:grid-cols-2">{(Object.keys(DEVICES) as Device[]).map((k) => (
        <label key={k} className="flex min-h-11 cursor-pointer items-start gap-2 rounded-lg border border-line px-3 py-2 text-sm has-checked:border-plum-600"><input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-plum-600" checked={devices.includes(k)} onChange={(e) => setDevices(e.target.checked ? [...devices, k] : devices.filter((x) => x !== k))} /><span><b className="font-semibold">{DEVICES[k].label}</b><span className="block text-xs text-soft">{DEVICES[k].what}</span></span></label>
      ))}</div></fieldset>}
      {v.people.length ? <Choice legend="Assign to" options={v.people.map((p) => ({ id: p.memberId, title: p.name, sub: `${p.role}, on duty until ${clock(p.onDutyUntilUtc)}` }))} value={memberId} onChange={setMember} />
        : <p className="text-sm text-warn">! Nobody who can do this is on duty. Ask the MDT coordinator.</p>}
      <div className="grid gap-4 md:grid-cols-[14rem_minmax(0,1fr)]"><Due label="Due by" value={due} onChange={setDue} hours={bloods ? [1, 2] : [2, 4]} /><Area label={bloods ? "Instructions for the bloods" : "Instructions for the visit"} value={note} onChange={setNote} /></div>
      <Go label="Assign" busy={busy} missing={missing} example={ex && (() => { setDevices(["MOUTHLAB", "ECG", "URINE", "GLUCOSE"]); setMember((v.people.find((p) => p.name.startsWith(bloods ? "A. Reid" : "T. Brown")) ?? v.people[0])?.memberId ?? null); setDue(local(bloods ? 1 : 2)); setNote(bloods ? ex.bloodsNote : ex.checkNote); })} />
    </Form>
  );
}

const Asked = ({ v }: { v: LoopView }) => v.asked.note || v.asked.devices.length ? (
  <div className="mt-4 text-sm"><Small>What the nurse asked for</Small>{v.asked.devices.length > 0 && <p>{v.asked.devices.map((k) => DEVICES[k].label).join(", ")}</p>}{v.asked.note && <p className="whitespace-pre-wrap">{v.asked.note}</p>}</div>
) : null;

const NUMBERS = { rr: "Breathing rate (/min)", spo2: "SpO2 (%)", pulse: "Pulse (bpm)", systolic: "Blood pressure, upper", diastolic: "Blood pressure, lower", temperature: "Temperature (°C)" } as const;
type NumberKey = keyof typeof NUMBERS;
export const Num = ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) => <Field label={label}><input inputMode="decimal" className={field} value={value} onChange={(e) => onChange(e.target.value.replace(",", "."))} /></Field>;
export const isNumber = (s: string) => /^\d+(\.\d+)?$/.test(s.trim());

/** The boxes for a full set of observations, and the NEWS2 they give. */
function useVitals() {
  const keys = Object.keys(NUMBERS) as NumberKey[];
  const [n, setN] = useState<Record<NumberKey, string>>({ rr: "", spo2: "", pulse: "", systolic: "", diastolic: "", temperature: "" });
  const [oxygen, setOxygen] = useState<"air" | "oxygen" | "">("");
  const [aware, setAware] = useState<Vitals["consciousness"] | "">("");
  const [scale, setScale] = useState<1 | 2>(1);
  const vitals: Vitals | null = keys.every((k) => isNumber(n[k])) && oxygen && aware
    ? { ...(Object.fromEntries(keys.map((k) => [k, Number(n[k])])) as Record<NumberKey, number>), spo2Scale: scale, oxygen: oxygen === "oxygen", consciousness: aware } : null;
  const score = vitals && news2(vitals);
  const fill = (x: Vitals) => { setN(Object.fromEntries(keys.map((k) => [k, String(x[k])])) as Record<NumberKey, string>); setOxygen(x.oxygen ? "oxygen" : "air"); setAware(x.consciousness); setScale(x.spo2Scale); };
  return { vitals, fill, boxes: <>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        {keys.map((k) => <Num key={k} label={NUMBERS[k]} value={n[k]} onChange={(x) => setN({ ...n, [k]: x })} />)}
        <Field label="Breathing"><select className={field} value={oxygen} onChange={(e) => setOxygen(e.target.value as typeof oxygen)}><option value="">Choose…</option><option value="air">Air</option><option value="oxygen">Oxygen</option></select></Field>
        <Field label="Consciousness"><select className={field} value={aware} onChange={(e) => setAware(e.target.value as typeof aware)}><option value="">Choose…</option><option value="ALERT">Alert</option><option value="CVPU">New confusion, or not alert</option></select></Field>
        <Field label="SpO2 scale"><select className={field} value={scale} onChange={(e) => setScale(Number(e.target.value) as 1 | 2)}><option value={1}>Scale 1 (usual)</option><option value={2}>Scale 2 (prescribed 88 to 92% target)</option></select></Field>
      </div>
      {score && <div aria-live="polite" className="rounded-lg border border-line p-3 text-sm"><b className="font-semibold">NEWS2 {score.total}, {score.band.toLowerCase()}</b><p className="text-soft">{Object.entries(score.parts).filter(([, p]) => p > 0).map(([k, p]) => `${NEWS2_LABELS[k as keyof typeof NEWS2_LABELS]} ${p}`).join(", ") || "Every part scores 0"}</p></div>}
    </> };
}

function SpotCheck({ v, send, busy }: StepProps) {
  const ex = v.signal.example, { vitals, fill, boxes } = useVitals();
  const [results, setResults] = useState<Partial<Record<Device, string>>>({});
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const [note, setNote] = useState("");
  return <><Asked v={v} />
    <Form onSubmit={() => send("CHECK", { vitals, deviceResults: results, confirmed, note })}>
      {boxes}
      <div className="grid gap-4 md:grid-cols-2">{v.asked.devices.map((k) => <Field key={k} label={`${DEVICES[k].label}: result`}><input maxLength={500} className={field} value={results[k] ?? ""} onChange={(e) => setResults({ ...results, [k]: e.target.value })} /></Field>)}</div>
      <Area label="What you saw" value={note} onChange={setNote} />
      <Confirm legend="Before you send" items={CONFIRM.CHECK} value={confirmed} onChange={setConfirmed} />
      <Go label="Send to the nurse" busy={busy} missing={!vitals ? "Enter every reading" : confirmed.length < CONFIRM.CHECK.length && "Confirm both checks"} example={ex && (() => {
        fill(ex.vitals);
        setResults(Object.fromEntries(v.asked.devices.map((k) => [k, ex.deviceResults[k] ?? ""]))); setNote(ex.visitNote); if (walking()) setConfirmed([...CONFIRM.CHECK]);
      })} />
    </Form></>;
}

function DecideBloods(p: StepProps) {
  const [form, setForm] = useState<"SKIP_BLOODS" | "NO_ACTION" | null>(null);
  const c = p.v.check!, score = news2(c.vitals);
  return <>
    <div className="mt-4 text-sm"><p><b className="font-semibold">Spot check: NEWS2 {score.total}, {score.band.toLowerCase()}.</b> {vitalLine(c.vitals)}.</p>{Object.entries(c.deviceResults).map(([k, t]) => <p key={k}>{DEVICES[k as Device].label}: {t}</p>)}
      <div className="mt-2 flex flex-wrap gap-x-5"><button type="button" className={`min-h-11 ${link}`} onClick={() => setForm("SKIP_BLOODS")}>Skip bloods, write the SBAR</button><button type="button" className={`min-h-11 ${link}`} onClick={() => setForm("NO_ACTION")}>No further action</button></div></div>
    {form ? <NoteForm key={form} label={form === "SKIP_BLOODS" ? "Why are bloods not needed?" : "Why is no further action needed?"} action={form === "SKIP_BLOODS" ? "Skip bloods" : "Close the alert"} busy={p.busy} onClose={() => setForm(null)} onSubmit={(note) => p.send(form, { note })} /> : <Assign {...p} bloods />}
  </>;
}

function BloodsStep({ v, send, busy }: StepProps) {
  const ex = v.signal.example, tests = Object.keys(BLOOD_TESTS) as BloodTest[];
  const [b, setB] = useState<Partial<Record<BloodTest, string>>>({});
  const [band, setBand] = useState<keyof typeof BLOOD_BANDS | null>(null);
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const typed = tests.filter((k) => b[k]?.trim());
  const missing = !typed.length ? "Enter at least one result" : !typed.every((k) => isNumber(b[k]!)) ? "Results must be numbers" : !band ? "Choose how the panel reads" : confirmed.length < CONFIRM.BLOODS.length && "Confirm both checks";
  return <><Asked v={v} />
    <Form onSubmit={() => send("BLOODS", { bloods: Object.fromEntries(tests.map((k) => [k, b[k]?.trim() ? Number(b[k]) : null])) as Bloods, band, confirmed, note })}>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">{tests.map((k) => <Num key={k} label={`${BLOOD_TESTS[k].label}${BLOOD_TESTS[k].unit ? ` (${BLOOD_TESTS[k].unit})` : ""}`} value={b[k] ?? ""} onChange={(x) => setB({ ...b, [k]: x })} />)}</div>
      <Choice legend="How the analyser and the protocol read the panel" options={(Object.keys(BLOOD_BANDS) as (keyof typeof BLOOD_BANDS)[]).map((id) => ({ id, title: BLOOD_BANDS[id] }))} value={band} onChange={setBand} />
      <p className="text-xs text-soft">You choose this. VTX does not judge the results, because the limits are not confirmed by the clinical lead yet.</p>
      <Area label="Note for the nurse" rows={2} value={note} onChange={setNote} />
      <Confirm legend="Before you send" items={CONFIRM.BLOODS} value={confirmed} onChange={setConfirmed} />
      <Go label="Send results to the nurse" busy={busy} missing={missing} example={ex && (() => { setB(Object.fromEntries(tests.map((k) => [k, ex.bloods[k] === null ? "" : String(ex.bloods[k])]))); setBand(ex.band); setNote(ex.bloodsResultNote); if (walking()) setConfirmed([...CONFIRM.BLOODS]); })} />
    </Form></>;
}

function Sbar({ v, d, send, busy }: StepProps) {
  const ex = v.signal.example, draft = sbarDraft(v, d.card);
  const [f, set] = useState(draft);
  const [by, setBy] = useState("");
  const [admit, setAdmit] = useState(false);
  const on = (k: keyof typeof f) => (x: string) => set({ ...f, [k]: x });
  return (
    <Form onSubmit={() => send("SBAR", { ...f, respondBy: new Date(by).toISOString(), admit })}>
      <p className="text-sm text-soft">Situation, background and results are filled in from the record. Check them before you send.</p>
      <Area label="Situation" value={f.situation} onChange={on("situation")} /><Area label="Background" value={f.background} onChange={on("background")} /><Area label="Assessment" value={f.assessment} onChange={on("assessment")} /><Area label="Recommendation: what you would like to happen" value={f.recommendation} onChange={on("recommendation")} />
      <Due label="Reply needed by" value={by} onChange={setBy} hours={[1, 2]} />
      {v.signal.plans.WARD && <label className="flex items-start gap-3 rounded-lg border border-line p-3 text-sm"><input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-plum-600" checked={admit} onChange={(e) => setAdmit(e.target.checked)} /><span><b className="font-semibold">Admit to the Infection monitoring ward now</b><span className="block text-soft">The patient stays at home. The GP confirms or changes this.</span></span></label>}
      <Go label={admit ? "Admit and send SBAR" : "Send SBAR"} busy={busy} missing={Object.values(f).some((x) => !x.trim()) ? "Fill in all four parts" : !by && "Choose when you need a reply"} example={ex && (() => { set({ ...f, assessment: `${ex.assessment} ${draft.assessment}`.trim(), recommendation: atHome(walking()) ? HOME_TEXT.recommendation : ex.recommendation }); setBy(local(1)); setAdmit(!atHome(walking())); })} />
    </Form>
  );
}

const SbarText = ({ v }: { v: LoopView }) => v.sbar && (
  <dl className="mt-4 grid gap-x-3 gap-y-2 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">{(["situation", "background", "assessment", "recommendation"] as const).map((k) => <div key={k} className="contents"><dt className="font-semibold capitalize">{k}</dt><dd className="whitespace-pre-wrap">{v.sbar![k]}</dd></div>)}</dl>
);

function Gp({ v, send, busy }: StepProps) {
  const ex = v.signal.example;
  const [outcome, setOutcome] = useState<(typeof GP_OUTCOMES)[number] | null>(null);
  const [medicine, setMedicine] = useState<"yes" | "no" | null>(null);
  const [note, setNote] = useState("");
  const plan = outcome && v.signal.plans[outcome];
  return <><SbarText v={v} />
    <Form onSubmit={() => send("GP", { outcome, newMedicine: medicine === "yes", note })}>
      <Choice legend="Your decision" options={GP_OUTCOMES.map((id) => ({ id, title: OUTCOMES[id].option, sub: OUTCOMES[id].note }))} value={outcome} onChange={setOutcome} />
      {plan && <div><Small>{plan.title}. {plan.span}</Small><Checks plan={plan} /></div>}
      <Choice legend="Is there a new medicine?" options={[{ id: "yes", title: "Yes", sub: "The pharmacist checks it before the first dose" }, { id: "no", title: "No", sub: "Goes straight back to the nurse" }]} value={medicine} onChange={setMedicine} />
      <Area label="Plan for the nurse" value={note} onChange={setNote} />
      <p className="text-xs text-soft">Prescribe in your usual system. VTX records the decision and does not send a prescription.</p>
      <Go label={outcome === "HOSPITAL" ? "Arrange hospital assessment" : "Approve the plan"} busy={busy} missing={!outcome ? "Choose a decision" : !medicine ? "Say if there is a new medicine" : !note.trim() && "Write the plan"} example={ex && (() => { const home = atHome(walking()); setOutcome(home ? "HOME" : "WARD"); setMedicine("yes"); setNote(home ? HOME_TEXT.gpNote : ex.gpNote); })} />
    </Form></>;
}

const GpSaid = ({ v }: { v: LoopView }) => v.gp && <div className="mt-4 text-sm"><Small>The GP decided</Small><p><b className="font-semibold">{OUTCOMES[v.gp.outcome].option}</b></p><p className="whitespace-pre-wrap">{v.gp.note}</p></div>;

function Pharmacy({ v, d, send, busy, onTab }: StepProps) {
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const [note, setNote] = useState("");
  return <><GpSaid v={v} />
    <p className="mt-3 text-sm">{d.card && <b className="font-semibold">{noAllergy(d.card) ? "No known allergies. " : `! Allergy: ${d.card.allergies}. `}</b>}{d.record?.tabs.medicines && <button type="button" className={`min-h-6 ${link}`} onClick={() => onTab("medicines")}>Open the medicines list</button>}</p>
    <Form onSubmit={() => send("PHARMACY", { confirmed, note })}>
      <Confirm legend="Before the first dose" items={CONFIRM.PHARMACY} value={confirmed} onChange={setConfirmed} />
      <Area label="Note for the nurse" rows={2} value={note} onChange={setNote} />
      <Go label="Send check to the nurse" busy={busy} missing={confirmed.length < CONFIRM.PHARMACY.length && "Confirm every check"} example={v.signal.example && (() => { setNote(v.signal.example!.pharmacyNote); if (walking()) setConfirmed([...CONFIRM.PHARMACY]); })} />
    </Form></>;
}

function Ack({ v, send, busy }: StepProps) {
  return <>{v.gp ? <GpSaid v={v} /> : <p className="mt-4 text-sm"><b className="font-semibold">999 was called.</b> Acknowledge when the patient has been handed over.</p>}
    {v.plan && <div className="mt-4"><Small>{v.plan.title}. {v.plan.span}. Checks this plan starts:</Small><Checks plan={v.plan} /></div>}
    <Form onSubmit={() => send("ACK", { note: "" })}><Go label={v.plan ? "Acknowledge and start the checks" : "Acknowledge and close"} busy={busy} missing={null} /></Form></>;
}

const STEPS = { DECIDE: Decide, ASSIGN_CHECK: (p: StepProps) => <Assign {...p} bloods={false} />, CHECK: SpotCheck, DECIDE_BLOODS: DecideBloods, BLOODS: BloodsStep, SBAR: Sbar, GP: Gp, PHARMACY: Pharmacy, ACK: Ack };

// Urgent back to Review -----------------------------------------------------

function Calm({ v, send, busy }: { v: LoopView; send: Send; busy: boolean }) {
  const [open, setOpen] = useState(false), [reason, setReason] = useState<CalmReason | null>(null), [note, setNote] = useState("");
  const { vitals, fill, boxes } = useVitals(), c = v.calm;
  if (c) return (
    <div className="border-t border-line pt-4 text-sm">
      <h3 className="font-semibold">{c.step === "COSIGN" ? "Waiting for a co-sign" : "Recheck the observations"}</h3>
      <p className="mt-1">{c.by} asked to go back to Review: {c.reason.toLowerCase()}.{c.note && ` ${c.note}`}</p>
      <p className="mt-1 text-soft">{c.holder ?? <b className="text-bad">! Nobody can take this</b>}, due {clock(c.dueAtUtc)}{new Date(c.dueAtUtc) < new Date() && <b className="text-bad"> ! Overdue</b>}. {c.step === "COSIGN" ? "It stays Urgent until a doctor signs." : "If the patient still scores, the alert is Urgent again."}</p>
      {!c.canAct ? c.demoUserId && <div className="mt-3"><DemoNext next={{ name: c.holder, demoUserId: c.demoUserId }} /></div>
        : c.step === "COSIGN" ? <div className="mt-3 space-y-3"><Area label="Note (needed if you do not sign)" rows={2} value={note} onChange={setNote} /><div className="flex flex-wrap gap-3"><Button kind="primary" disabled={busy} onClick={() => send("COSIGN", { agree: true, note })}>Co-sign: back to Review</Button><Button disabled={busy || !note.trim()} onClick={() => send("COSIGN", { agree: false, note })}>Keep it Urgent</Button></div></div>
        : <Form onSubmit={() => send("RECHECK", { vitals, note })}>{boxes}<Area label="Note (optional)" rows={2} value={note} onChange={setNote} /><Go label="Record the recheck" busy={busy} missing={!vitals && "Enter every reading"} example={v.signal.example && (() => fill({ ...v.signal.example!.vitals, rr: 20, pulse: 92, temperature: 37.6, spo2: 96 }))} /></Form>}
    </div>
  );
  if (!v.canCalm) return null;
  const why = reason && CALM_REASONS[reason];
  return (
    <div className="border-t border-line pt-2 text-sm">
      <button type="button" aria-expanded={open} className={`min-h-11 ${link}`} onClick={() => setOpen(!open)}>Move back to Review</button>
      {open && <Form onSubmit={() => send("CALM", { reason, note })}>
        <Choice legend="Reason, with evidence newer than the alert" options={(Object.keys(CALM_REASONS) as CalmReason[]).filter((k) => !CALM_REASONS[k].check || v.check).map((id) => ({ id, title: CALM_REASONS[id].label, sub: CALM_REASONS[id].hint }))} value={reason} onChange={setReason} />
        {!v.check && <p className="text-soft">A repeat reading can be the reason once a spot check is done.</p>}
        <Area label={why?.note ? "Evidence" : "Note (optional)"} rows={2} value={note} onChange={setNote} />
        <p className="text-soft">{v.cosign ? "The latest NEWS2 still needs an urgent review, so a doctor has to co-sign. It stays Urgent until then." : "The observations are rechecked within 1 hour. If the patient still scores, the alert is Urgent again."}</p>
        <Go label={v.cosign ? "Ask for a co-sign" : "Move back to Review"} busy={busy} missing={!why ? "Choose a reason" : why.note && !note.trim() && "Write what the evidence is"} />
      </Form>}
    </div>
  );
}

// The page part -------------------------------------------------------------

function NextStep(p: StepProps) {
  const { v, send, busy } = p;
  const [emergency, setEmergency] = useState(walking() === "HOSPITAL" && v.phase === "SBAR");
  if (v.phase === "CLOSED" || !v.holder) return null;
  const phase = PHASES[v.phase], Step = STEPS[v.phase], h = v.holder;
  return (
    <div id="next-step" className="scroll-mt-4 border-t border-line pt-4">
      <div className="flex flex-wrap items-center gap-3"><h3 className="mr-auto text-sm font-semibold">Next step{!v.canAct && ": waiting for someone else"}</h3>{v.canCall999 && <Button kind="danger" aria-expanded={emergency} onClick={() => setEmergency(!emergency)}>999 called</Button>}</div>
      {emergency && <NoteForm label="Call 999 by phone first. VTX does not make the call. What was the red flag?" start={walking() === "HOSPITAL" ? RED_FLAG_NOTE : ""} action="Record the 999 call" busy={busy} onClose={() => setEmergency(false)} onSubmit={(note) => send("RED_FLAG", { note })} />}
      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-[2fr_1.4fr_1fr]"><div><dt className="text-xs text-soft">What</dt><dd className="font-semibold">{phase.task}</dd></div><div><dt className="text-xs text-soft">Owner</dt><dd>{h.mine ? "You" : h.name ?? <b className="text-bad">! Nobody can take this</b>}{!h.mine && h.name && !h.accepted && <span className="block text-xs text-soft">Not accepted yet</span>}</dd></div><div><dt className="text-xs text-soft">Due</dt><dd>{ukTime(h.dueAtUtc)}{new Date(h.dueAtUtc) < new Date() && <b className="block text-bad">! Overdue</b>}</dd></div></dl>
      {v.canAct ? <Step key={`${v.episodeRef}-${v.seen}`} {...p} /> : <div className="mt-4 space-y-3 text-sm"><p>This page updates when {h.name ?? "someone"} has done it. You can write to them in Team messages.</p>{(v.phase === "GP") && <SbarText v={v} />}<DemoNext next={h} /></div>}
    </div>
  );
}

export function CareLoop({ d, act, onSent, onTab }: { d: Page; act: Act; onSent: (next: NextHolder | null) => void; onTab: StepProps["onTab"] }) {
  const v = d.loop!, s = v.signal, closed = v.phase === "CLOSED", left = closed && v.outcome === "WARD" && !d.limited && d.stay?.stayRef !== v.episodeRef;
  const [picked, setPicked] = useState<Station | null>(null);
  const send: Send = (kind, body) => void act.run(async () => { const r = await post<{ next: NextHolder | null }>(`/mdt/patients/${encodeURIComponent(d.patientRef)}/loop/${kind}`, { episodeRef: v.episodeRef, seen: v.seen, ...body }); onSent(r.next); });
  const step = { v, d, send, busy: act.busy, onTab };
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(300px,1fr)]">
      <Card className="space-y-4">
        <div>
          <p className="text-sm font-semibold text-soft">{closed ? (v.plan ? "Plan in place" : "Alert closed") : v.limited ? "Your visit" : "Needs action"}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">{closed ? <Chip tone="ok">✓ {v.plan ? "Managed" : OUTCOMES[v.outcome!].label}</Chip> : v.urgent ? <Chip tone="bad">▲ Urgent</Chip> : <Chip tone="warn">▲ Review</Chip>}<h2 className="text-lg font-semibold">{s.title}</h2></div>
          <p className="mt-1 text-sm text-soft">Since {ukTime(s.sinceUtc)}{!closed && ` · waiting ${ago(s.sinceUtc)}`} · rule {s.rule}</p>
          {v.admitted && <p className="mt-1 text-sm"><b className="font-semibold">Infection monitoring ward.</b> {left ? "The stay has ended. Back on the pathway." : v.gp ? "Stays at home." : "Admitted by the nurse. The GP confirms or changes this."}</p>}
        </div>
        <div><Small>Readings that raised this alert</Small>
          <dl className="mt-1 grid gap-3 sm:grid-cols-3">{s.readings.map((r) => <div key={r.label} className="rounded-lg border border-line px-3 py-2"><dt className="text-xs text-soft">{r.label}</dt><dd><b className="text-2xl font-semibold">{r.value}</b> <span className="text-sm text-soft">{r.unit}</span><span className="block text-xs text-soft">{r.usual}</span></dd></div>)}</dl>
          {s.notMeasured && <p className="mt-2 text-sm text-warn">! Not measured: {s.notMeasured}</p>}</div>
        {closed && v.plan && <div className="border-t border-line pt-4"><h3 className="text-sm font-semibold">Next checks</h3><p className="text-xs text-soft">{v.plan.title}. {v.plan.span}</p><Checks plan={v.plan} d={d} v={v} /></div>}
        {v.steps.length > 0 && <div className="border-t border-line pt-3"><h3 className="text-sm font-semibold">Done so far</h3><ol className="mt-1 text-sm">{v.steps.map((x, i) => <li key={i} className="grid grid-cols-[3rem_minmax(0,1fr)] gap-2 py-1.5"><span className="text-soft">{clock(x.atUtc)}</span><span><b className="font-semibold">✓ {x.what}</b> · {x.by}{x.detail && <span className="block text-soft">{x.detail}</span>}</span></li>)}</ol></div>}
        <NextStep {...step} />
        <Calm key={`calm-${v.seen}`} v={v} send={send} busy={act.busy} />
        {closed && s.example && <div className="border-t border-line pt-4"><Button disabled={act.busy} onClick={() => void act.run(() => post("/dev/repeat-signal"))}>Demo: start this example again</Button><p className="mt-2 text-xs text-soft">This alert stays on record. The example starts as a new one.</p></div>}
      </Card>
      <Card className="space-y-4">
        {!v.limited && <Ring v={v} left={left} picked={picked} onPick={setPicked} />}
        {v.gate && <div className="flex flex-wrap items-center gap-x-3 rounded-lg border border-line px-3 py-2 text-sm"><b className="font-semibold">{v.gate.title}</b><Chip tone={v.gate.state === "Decided" ? "ok" : "warn"}>{v.gate.state}</Chip><span className="basis-full text-soft">{v.gate.text}</span>{v.rehab && <button type="button" className={`min-h-6 ${link}`} onClick={() => onTab("session")}>Open the rehab decision</button>}</div>}
        <div className={v.limited ? "" : "border-t border-line pt-4"}><Messages v={v} d={d} act={act} picked={picked} onPick={setPicked} /></div>
      </Card>
    </div>
  );
}
