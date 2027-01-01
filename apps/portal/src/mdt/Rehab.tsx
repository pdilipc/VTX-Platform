/** The rehab decision: the ring, the sessions and what happens to each, and the next step. Layout and wording follow the V3.1 prototype. */
import { useState } from "react";
import type { RehabView } from "@vtx/mod-01-mdt";
import { cautions, READINESS_RANGES, REHAB_CONFIRM, REHAB_DECISIONS, REHAB_PHASES, REHAB_STATIONS, SESSION_DECISIONS, sessionState, type RehabActKind, type RehabDecision, type RehabOpenPhase, type SessionDecision } from "@vtx/mod-01-mdt/rehab-model";
import { walkDecision } from "@vtx/mod-01-mdt/walkthrough";
import { post } from "../api";
import { Card, Chip } from "../ui";
import { arc, Area, at, Choice, Confirm, DemoNext, Form, Go, isNumber, Num, Small } from "./CareLoop";
import { ukTime, type useAction } from "./shared";
import { walking } from "./Walkthrough";

type Send = (kind: RehabActKind, body: object) => void;
interface StepProps { r: RehabView; send: Send; busy: boolean }
const WORD = { DONE: "done", NOW: "now", TODO: "not started" } as const;
const COLOUR = { DONE: "var(--color-ok)", NOW: "var(--color-plum-600)", TODO: "var(--color-soft)" } as const;

function Ring({ r }: { r: RehabView }) {
  const n = r.stations.length, step = r.stations.findIndex((s) => s.state === "NOW") + 1;
  const centre = r.phase === "SUSPENDED" ? ["Suspended", "In hospital"] : r.phase === "CLOSED" ? ["Complete", r.steps.at(-1)!.what] : r.phase === "WAITING" ? ["Waiting", "Alert still open"] : [`Step ${step} of ${n}`, r.decision?.text ?? ""];
  const label = (id: RehabView["stations"][number]["id"]) => (id === "READINESS" && r.state.decision === "PAUSE" ? "Restart check" : REHAB_STATIONS[id].label);
  return (
    <div className="relative mx-auto w-[260px]">
      <svg viewBox="0 0 260 224" className="block w-full overflow-visible" role="img" aria-label={`Rehab decision. ${r.stations.map((s) => `${label(s.id)}: ${WORD[s.state]}`).join(", ")}.`}>
        {r.stations.map((s, i) => { const b = r.stations[(i + 1) % n]!.state, green = s.state === "DONE" && b === "DONE" && i < n - 1, now = b === "NOW"; return <path key={s.id} d={arc(i, n)} fill="none" strokeLinecap="round" stroke={green ? COLOUR.DONE : now ? COLOUR.NOW : "var(--color-line)"} strokeWidth={green || now ? 2.5 : 2} strokeDasharray={now ? "4 4" : undefined} />; })}
        {r.stations.map((s, i) => { const [x, y] = at(i, 78, n), on = s.state !== "TODO"; return <g key={s.id}>{s.state === "NOW" && <circle cx={x} cy={y} r="17" fill={COLOUR.NOW} opacity=".18" />}<circle cx={x} cy={y} r="12" fill={on ? COLOUR[s.state] : "#fff"} stroke={COLOUR[s.state]} strokeWidth="1.2" /><text x={x} y={y + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill={on ? "#fff" : COLOUR.TODO}>{REHAB_STATIONS[s.id].letter}</text></g>; })}
      </svg>
      <p className="pointer-events-none absolute top-1/2 left-1/2 w-24 -translate-x-1/2 -translate-y-1/2 text-center text-xs leading-snug"><b className="block font-semibold">{centre[0]}</b><span className="block text-[11px] text-soft">{centre[1]}</span></p>
      {r.stations.map((s, i) => { const [x, y] = at(i, 97, n); return <span key={s.id} title={REHAB_STATIONS[s.id].what} className={`absolute -translate-y-1/2 whitespace-nowrap px-1 text-xs ${i === 0 ? "-translate-x-1/2" : i > n / 2 ? "-translate-x-full" : ""} ${s.state === "NOW" ? "font-semibold text-plum-600" : ""}`} style={{ left: `${(x / 260) * 100}%`, top: `${((i === 0 ? y - 8 : y) / 224) * 100}%` }}>{label(s.id)}</span>; })}
    </div>
  );
}

// The steps -----------------------------------------------------------------

function Decide({ r, send, busy }: StepProps) {
  const ex = r.setup.example;
  const [decision, setDecision] = useState<RehabDecision | null>(null);
  const [note, setNote] = useState("");
  const unmet = r.setup.criteria.filter((c) => !r.state.met.includes(c));
  return (
    <Form onSubmit={() => send("DECIDE", { decision, note })}>
      <Choice legend="Your decision on the sessions" options={(Object.keys(REHAB_DECISIONS) as RehabDecision[]).map((id) => ({ id, title: REHAB_DECISIONS[id], sub: r.setup.options[id] }))} value={decision} onChange={setDecision} />
      {decision === "GO" && unmet.length > 0 && <p role="note" className="rounded-lg border border-line p-3 text-sm text-warn">! Not confirmed as met yet: {unmet.join(", ").toLowerCase().replace("news2", "NEWS2")}.</p>}
      <Area label="Reason, for the team and the record" value={note} onChange={setNote} />
      <Go label="Record and tell the team" busy={busy} missing={!decision ? "Choose a decision" : !note.trim() && "Write the reason"} example={ex && (() => { const d = walkDecision(walking()) ?? decision ?? "MODIFY"; setDecision(d); setNote(ex.why[d]); })} />
    </Form>
  );
}

function ConfirmIt({ r, send, busy }: StepProps) {
  const asked = REHAB_CONFIRM.CONFIRM[r.state.decision!];
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const [note, setNote] = useState("");
  return (
    <Form onSubmit={() => send("CONFIRM", { confirmed, note })}>
      <Confirm legend="Before you confirm" items={asked} value={confirmed} onChange={setConfirmed} />
      <Area label="Note for the lead (optional)" rows={2} value={note} onChange={setNote} />
      <Go label="Confirm" busy={busy} missing={confirmed.length < asked.length && "Confirm every check"} example={!!walking() && (() => setConfirmed([...asked]))} />
    </Form>
  );
}

function Restart({ r, send, busy }: StepProps) {
  const [met, setMet] = useState<string[]>([]);
  const [note, setNote] = useState("");
  return (
    <Form onSubmit={() => send("RESTART", { met, note })}>
      <Confirm legend="Which restart criteria are met today?" items={r.setup.criteria} value={met} onChange={setMet} />
      <p className="text-sm text-soft">When all are met, the lead decides again. Until then the check comes back tomorrow.</p>
      <Area label="Note (optional)" rows={2} value={note} onChange={setNote} />
      <Go label="Record today's check" busy={busy} missing={null} />
    </Form>
  );
}

const READINGS = { temperature: "Temperature (°C)", fatigue: "Fatigue (0 to 10)", systolic: "Blood pressure, upper", diastolic: "Blood pressure, lower" } as const;
type Reading = keyof typeof READINGS;
function Readiness({ r, send, busy }: StepProps) {
  const ex = r.setup.example, keys = Object.keys(READINGS) as Reading[], light = r.state.decision === "MODIFY";
  const [n, setN] = useState<Record<Reading, string>>({ temperature: "", fatigue: "", systolic: "", diastolic: "" });
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const [decision, setDecision] = useState<SessionDecision | null>(null);
  const [note, setNote] = useState("");
  const all = keys.every((k) => isNumber(n[k]) && Number(n[k]) >= READINESS_RANGES[k][0] && Number(n[k]) <= READINESS_RANGES[k][1]);
  const x = Object.fromEntries(keys.map((k) => [k, Number(n[k])])) as Record<Reading, number>, look = all ? cautions(x) : [], defer = decision === "DEFER";
  return (
    <Form onSubmit={() => send("READINESS", { ...x, confirmed, decision, note })}>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">{keys.map((k) => <Num key={k} label={READINGS[k]} value={n[k]} onChange={(v) => setN({ ...n, [k]: v })} />)}</div>
      {look.length > 0 && <div role="note" aria-live="polite" className="rounded-lg border border-line p-3 text-sm text-warn">{look.map((c) => <p key={c}>! {c}.</p>)}<p className="text-soft">The clinical lead has not confirmed these limits yet, so the choice is yours. Write why if the session goes ahead.</p></div>}
      <Confirm legend="Checked with the patient" items={REHAB_CONFIRM.READINESS} value={confirmed} onChange={setConfirmed} />
      <Choice legend="Your decision for this session" options={(Object.keys(SESSION_DECISIONS) as SessionDecision[]).filter((id) => !(light && id === "PROCEED")).map((id) => ({ id, title: SESSION_DECISIONS[id] }))} value={decision} onChange={setDecision} />
      {light && <p className="text-sm text-soft">The lead asked for a modified session, so a full session is not offered.</p>}
      <Area label={defer || look.length ? "Reason" : "Note (optional)"} rows={2} value={note} onChange={setNote} />
      <Go label={defer ? "Defer the session" : "Start the session"} busy={busy} missing={!all ? "Enter every reading" : !decision ? "Choose a decision" : !defer && confirmed.length < REHAB_CONFIRM.READINESS.length ? "Confirm both checks" : (defer || look.length > 0) && !note.trim() && "Write the reason"}
        example={ex && (() => { setN(Object.fromEntries(keys.map((k) => [k, String(ex.readiness[k])])) as Record<Reading, string>); setDecision(light ? "MODIFY" : "PROCEED"); if (walking()) setConfirmed([...REHAB_CONFIRM.READINESS]); })} />
    </Form>
  );
}

function Report({ r, send, busy }: StepProps) {
  const ex = r.setup.example;
  const [minutes, setMinutes] = useState(""), [accuracy, setAccuracy] = useState(""), [note, setNote] = useState("");
  return (
    <Form onSubmit={() => send("REPORT", { minutes: Number(minutes), accuracy: accuracy.trim() ? Number(accuracy) : null, note })}>
      <div className="grid grid-cols-2 gap-4"><Num label="Minutes done" value={minutes} onChange={setMinutes} /><Num label="Max accuracy, % (recoveriX)" value={accuracy} onChange={setAccuracy} /></div>
      <Area label="How the session went" value={note} onChange={setNote} />
      <Go label="Send the report to the lead" busy={busy} missing={!isNumber(minutes) ? "Enter the minutes" : !!accuracy.trim() && !isNumber(accuracy) && "Accuracy must be a number"} example={ex && (() => { setMinutes(String(ex.minutes)); setAccuracy(String(ex.accuracy)); setNote(ex.note); })} />
    </Form>
  );
}
const STEPS = { DECIDE: Decide, CONFIRM: ConfirmIt, RESTART: Restart, READINESS: Readiness, REPORT: Report };

// The page part -------------------------------------------------------------

const PILL = { PAUSE: ["Paused", "bad"], MODIFY: ["Modified", "warn"], GO: ["On track", "ok"] } as const;
export function Rehab({ r, patientRef, act }: { r: RehabView; patientRef: string; act: ReturnType<typeof useAction> }) {
  const { setup, holder: h } = r, now = new Date(), open = r.phase in REHAB_PHASES ? (r.phase as RehabOpenPhase) : null;
  const send: Send = (kind, body) => void act.run(() => post(`/mdt/patients/${encodeURIComponent(patientRef)}/rehab/${kind}`, { episodeRef: r.episodeRef, seen: r.seen, ...body }));
  const [pill, tone] = r.phase === "SUSPENDED" ? ["Suspended", "bad"] as const : r.decision && r.state.decision ? PILL[r.state.decision] : r.phase === "WAITING" ? ["At risk", "warn"] as const : ["On hold", "warn"] as const;
  const Step = open && STEPS[open], paused = r.state.decision === "PAUSE" && r.phase !== "DECIDE";
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(300px,1fr)]">
      <Card className="space-y-4">
        <div><div className="flex flex-wrap items-center gap-2"><Chip tone={tone}>{tone === "ok" ? "✓" : tone === "bad" ? "■" : "▲"} {pill}</Chip><h2 className="text-lg font-semibold">Rehab schedule</h2></div>
          <p className="mt-1 text-sm text-soft">{setup.course}. {paused ? setup.endsIfPaused : setup.ends}.</p>
          <p className="mt-2 text-sm">{r.phase === "WAITING" ? "The alert is still open, so the next sessions may not go ahead. The lead decides once there is a plan." : r.phase === "SUSPENDED" ? "The patient is in hospital. All sessions are suspended until discharge." : open === "DECIDE" ? `${r.why}.` : null}</p></div>
        <ul className="divide-y divide-line border-y border-line text-sm">{setup.sessions.map((s) => { const x = sessionState(s, r.state, setup.sessions, now); return (
          <li key={s.atUtc} className="grid gap-x-4 gap-y-1 py-2.5 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-center"><b className="font-semibold">{ukTime(s.atUtc)}</b><span>{s.what}<span className="block text-xs text-soft">{s.who}</span></span><span><Chip tone={x.tone} wrap>{{ ok: "✓ ", warn: "▲ ", bad: "■ ", plain: "" }[x.tone]}{x.text}</Chip></span></li>); })}</ul>
        {(paused || open === "DECIDE") && <div className="text-sm"><Small>Rehab restarts when all of these are met</Small><ul className="mt-1">{setup.criteria.map((c) => <li key={c} className="py-0.5">{r.state.met.includes(c) ? <b className="text-ok">✓ </b> : <span className="text-soft">○ </span>}{c}</li>)}</ul></div>}
        {r.decision && <div className="text-sm"><Small>Lead's decision</Small><p><b className="font-semibold">{r.decision.text}.</b> {r.decision.means}.</p><p>{r.decision.note}</p><p className="text-xs text-soft">{r.decision.by}, {ukTime(r.decision.atUtc)}</p></div>}
        {open && Step && <div id="next-step" className="scroll-mt-4 border-t border-line pt-4">
          <h3 className="text-sm font-semibold">Next step{!r.canAct && ": waiting for someone else"}</h3>
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-[2fr_1.4fr_1fr]"><div><dt className="text-xs text-soft">What</dt><dd className="font-semibold">{REHAB_PHASES[open].task}</dd></div><div><dt className="text-xs text-soft">Owner</dt><dd>{h?.mine ? "You" : h?.name ?? <b className="text-bad">! Nobody can take this</b>}{h && !h.mine && h.name && !h.accepted && <span className="block text-xs text-soft">Not accepted yet</span>}</dd></div><div><dt className="text-xs text-soft">Due</dt><dd>{h && ukTime(h.dueAtUtc)}{h && new Date(h.dueAtUtc) < now && <b className="block text-bad">! Overdue</b>}</dd></div></dl>
          {r.canAct ? <Step key={`${r.episodeRef}-${r.seen}`} r={r} send={send} busy={act.busy} /> : h && <div className="mt-4"><DemoNext next={h} /></div>}
        </div>}
      </Card>
      <Card className="space-y-4">
        <h2 className="font-semibold">Rehab decision</h2>
        <Ring r={r} />
        {open && h && <p className="text-center text-sm"><b className="font-semibold">{REHAB_PHASES[open].now}</b> · {h.name ?? "nobody yet"}</p>}
        <dl className="space-y-2 border-t border-line pt-3 text-sm"><div><dt className="text-xs text-soft">Fatigue</dt><dd>{setup.fatigue}</dd></div>{r.homeCheck && <div><dt className="text-xs text-soft">Home check</dt><dd>{r.homeCheck}</dd></div>}</dl>
        {r.steps.length > 0 && <div className="border-t border-line pt-3"><h3 className="text-sm font-semibold">Done so far</h3><ol className="mt-1 text-sm">{r.steps.map((s, i) => <li key={i} className="py-1.5"><b className="font-semibold">✓ {s.what}</b><span className="block text-soft">{s.by}, {ukTime(s.atUtc)}</span>{s.detail && <span className="block">{s.detail}</span>}</li>)}</ol></div>}
      </Card>
    </div>
  );
}
