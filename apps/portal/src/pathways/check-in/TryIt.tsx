import { useEffect, useState } from "react";
import {
  asksSomething, follow, portTaken, readingField, runCheckIn, type JdmGraph, type PathwayDefinition,
  type Answer, type Answered, type CheckIn, type CheckInResult, type CheckInStep, type RuleEngine,
} from "@vtx/mod-02-pathways";
import { TONE } from "../RunPanel";
import { rules } from "../rules";

const { candidateVersion } = rules["virtual-ward"];
const fieldOf = (s: CheckInStep, p: PathwayDefinition) => (s.type === "measure" ? readingField(s.field, p) : undefined);
interface With { checkIn: CheckIn; pathway: PathwayDefinition; graph: JdmGraph; engine: RuleEngine | undefined; about?: string | undefined }

/** A patient's phone beside the diagram, which shows the route they take. Then what the care team gets. Nothing is stored. */
export function TryIt({ onRoute, ...w }: With & { onRoute: (ids: string[]) => void }) {
  const { checkIn, pathway, graph, engine } = w;
  const [done, setDone] = useState<Answered[]>([]);
  const [step, setStep] = useState(() => follow(checkIn, "start", "next"));
  useEffect(() => { onRoute(["start", ...done.map((d) => d.stepId), ...(step === "end" ? ["end"] : step ? [step.id] : [])]); }, [done, step, onRoute]);
  const answer = async (a: Answer, comment?: string) => {
    if (!step || step === "end" || !engine) return;
    const port = await portTaken(engine, graph, step, a, pathway.patients[0]!.input, pathway);
    setDone([...done, { stepId: step.id, answer: a, port, ...(comment ? { comment } : {}) }]);
    setStep(follow(checkIn, step.id, port));
  };
  return (
    <>
      {step === "end" ? <TeamView {...w} answered={done} /> : (
        <div className="ci-phone">{step ? <PatientStep key={step.id} step={step} pathway={pathway} onAnswer={answer} /> : <p>This route stops here, because an arrow is missing.</p>}</div>
      )}
      {done.length > 0 && <button className="ci-again" onClick={() => { setDone([]); setStep(follow(checkIn, "start", "next")); }}>Start again</button>}
    </>
  );
}

function PatientStep({ step, pathway, onAnswer }: { step: CheckInStep; pathway: PathwayDefinition; onAnswer: (a: Answer, comment?: string) => void }) {
  const [text, setText] = useState("");
  const [comment, setComment] = useState("");
  const field = fieldOf(step, pathway);
  return (
    <form onSubmit={(e) => { e.preventDefault(); onAnswer(step.type === "measure" ? Number(text) : step.type === "question" ? text.trim() || null : null, comment.trim()); }}>
      <p className="ci-ask" id="ci-ask">{step.text || "No wording yet"}</p>
      {step.help && <details className="ci-help"><summary>Help</summary>{step.help}</details>}
      {step.type === "choice" && step.options.map((o) => <button type="button" key={o.id} className="ci-choice" onClick={() => onAnswer(o.id)}>{o.label || "No wording yet"}</button>)}
      {step.type === "score" && (
        <>
          <div className="ci-scores">{Array.from({ length: Math.min(11, Math.max(0, step.max + 1)) }, (_, n) => <button type="button" key={n} className="ci-choice" onClick={() => onAnswer(n)}>{n}</button>)}</div>
          <p className="ci-ends"><span>0: {step.minLabel}</span><span>{step.max}: {step.maxLabel}</span></p>
        </>
      )}
      {step.type === "question" && <textarea aria-labelledby="ci-ask" rows={4} value={text} onChange={(e) => setText(e.target.value)} />}
      {step.type === "measure" && <label className="ci-reading"><input autoFocus type="number" step="any" aria-label={field?.label ?? "Reading"} value={text} onChange={(e) => setText(e.target.value)} /><span>{field?.unit}</span></label>}
      {step.type === "measure" && step.form === "device" && <p className="pw-meta">The device fills this in. Type a made-up reading to test.</p>}
      {step.type === "measure" && step.comment && <label>Add a comment<textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} /></label>}
      {step.type === "wait" && <p className="ci-wait">{step.minutes} minutes</p>}
      {(step.type === "message" || step.type === "question" || step.type === "measure" || step.type === "wait") &&
        <button className="pw-primary" disabled={step.type === "measure" && !text.trim()}>{step.type === "wait" ? "Skip the wait (test only)" : "Next"}</button>}
      {step.type === "measure" && <button type="button" className="ci-cant" onClick={() => onAnswer(null, comment.trim())}>I can't do this now</button>}
    </form>
  );
}

function TeamView({ checkIn, answered, engine, graph, pathway, about }: With & { answered: Answered[] }) {
  const [result, setResult] = useState<CheckInResult>();
  const [error, setError] = useState<string>();
  useEffect(() => { if (engine) runCheckIn(engine, graph, checkIn, answered, pathway.patients[0]!.input, pathway).then(setResult, (e) => setError(String(e?.message ?? e))); }, [engine, checkIn, answered]); // eslint-disable-line react-hooks/exhaustive-deps -- the rules do not change while this is open
  if (error) return <p className="pw-error" role="alert">The rule could not run: {error}</p>;
  if (!result) return <p>Working out the result…</p>;
  const { outcome, repeated, alerts } = result;
  const { tone, icon } = TONE[outcome.kind];
  const say = (s: CheckInStep, a: Answer) => a === null || a === "" ? "Not given"
    : s.type === "choice" ? (([o]) => o?.teamLabel || o?.label || String(a))(s.options.filter((o) => o.id === a))
    : s.type === "measure" ? `${a} ${fieldOf(s, pathway)?.unit ?? ""}` : s.type === "score" ? `${a} out of ${s.max}` : String(a);
  return (
    <div className="ci-team">
      <h2>What the care team gets</h2>
      <div className="pw-result" data-tone={tone}><h2><span aria-hidden="true">{icon}</span> {outcome.label}</h2><p>{outcome.action}</p>{outcome.sla && <p className="pw-sla">{outcome.sla}</p>}</div>
      <table>
        <tbody>{answered.map(({ stepId, answer, comment }, i) => {
          const s = checkIn.steps.find((x) => x.id === stepId)!;
          const alert = alerts.find((x) => x.step.id === stepId);
          return (asksSomething(s) || alert) && <tr key={i}><th scope="row">{s.name}</th><td data-missing={answer === null}>{asksSomething(s) ? say(s, answer) : "Reached"}{alert && <b data-alert={alert.level}> {alert.level === "red" ? "Red" : "Amber"}</b>}{comment && <p>“{comment}”</p>}</td></tr>;
        })}</tbody>
      </table>
      {repeated.length > 0 && <p>{repeated.join(", ")} was taken twice. The more urgent result is kept until someone has checked both.</p>}
      <p className="pw-meta">{about ?? `Unsigned Virtual Ward rule v${candidateVersion}, standard thresholds, made-up patient.`}</p>
    </div>
  );
}
