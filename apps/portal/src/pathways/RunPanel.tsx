import { getPath, setPath, type InputField, type Json, type OutcomeKind, type PathwayDefinition, type PathwayRun } from "@vtx/mod-02-pathways";

export const TONE: Record<OutcomeKind, { tone: string; icon: string }> = {
  RED_ALERT: { tone: "red", icon: "▲" },
  TRACK_URGENT: { tone: "red", icon: "▲" },
  AMBER_ALERT: { tone: "amber", icon: "◆" },
  GREEN_STABLE: { tone: "green", icon: "●" },
  TRACK: { tone: "plum", icon: "➜" },
  NOT_ELIGIBLE: { tone: "hold", icon: "■" },
  HOLD: { tone: "hold", icon: "❚❚" },
};

export function RunPanel({ pathway, input, onInput, run, error, signed, onOpenNode }: {
  pathway: PathwayDefinition; input: Json; onInput: (i: Json) => void;
  run?: PathwayRun; error?: string; signed?: { version: string; run: PathwayRun }; onOpenNode: (id: string) => void;
}) {
  const groups = [...new Set(pathway.fields.map((f) => f.group))];
  const chosen = pathway.patients.find((p) => JSON.stringify(p.input) === JSON.stringify(input));
  return (
    <div className="pw-run">
      <div className="pw-field">
        <label htmlFor="pw-patient">Test patient</label>
        <select id="pw-patient" value={chosen?.name ?? ""} onChange={(e) => onInput(pathway.patients.find((p) => p.name === e.target.value)!.input)}>
          {!chosen && <option value="" disabled>Your own values</option>}
          {pathway.patients.map((p) => <option key={p.name}>{p.name}</option>)}
        </select>
      </div>

      <div aria-live="polite"><Result run={run} error={error} onOpenNode={onOpenNode} /></div>
      {signed && run && signed.run.outcome.label !== run.outcome.label && (
        <p className="pw-compare">{signed.run.outcome.decidedBy === "RULE"
          ? <>The signed v{signed.version} would answer <b>{signed.run.outcome.label}</b> for this patient.</>
          : <>The signed v{signed.version} gives <b>no usable answer</b> for this patient.</>}</p>
      )}

      {groups.map((g) => (
        <fieldset key={g}>
          <legend>{g}</legend>
          {pathway.fields.filter((f) => f.group === g).map((f) => (
            <Field key={f.path} field={f} value={getPath(input, f.path)} onChange={(v) => onInput(setPath(input, f.path, v))} />
          ))}
        </fieldset>
      ))}
    </div>
  );
}

function Result({ run, error, onOpenNode }: { run?: PathwayRun; error?: string; onOpenNode: (id: string) => void }) {
  if (error) return <div className="pw-result" data-tone="hold"><h2>Rule cannot run</h2><p>There is a mistake in the edited rule: {error}</p></div>;
  if (!run) return <div className="pw-result" data-tone="hold"><h2>Starting the rules engine…</h2></div>;
  const { outcome } = run;
  const { tone, icon } = TONE[outcome.kind];
  return (
    <>
      <div className="pw-result" data-tone={tone}>
        <h2><span aria-hidden="true">{icon}</span> {outcome.label}</h2>
        <p>{outcome.action}</p>
        {outcome.sla && <p className="pw-sla">{outcome.sla}</p>}
      </div>
      {outcome.cautions.map((c) => <p key={c} className="pw-caution">{c}</p>)}
      <dl className="pw-details">
        {outcome.details.map((d) => <div key={d.label}><dt>{d.label}</dt><dd>{d.value}</dd></div>)}
        <div>
          <dt>Rows matched</dt>
          <dd>
            {run.matched.map((m) => <button key={m.nodeId} className="pw-link" onClick={() => onOpenNode(m.nodeId)}>{m.nodeName}, row {m.rowNumber}</button>)}
            {outcome.decidedBy === "RUNTIME_GATE" && <span>Held by the runtime safety check, not by a rule row.</span>}
          </dd>
        </div>
      </dl>
    </>
  );
}

function Field({ field, value, onChange }: { field: InputField; value: unknown; onChange: (v: unknown) => void }) {
  const id = `pw-${field.path}`;
  if (field.kind === "boolean" && (field.path.startsWith("patient.has")))
    return <div className="pw-check"><input id={id} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} /><label htmlFor={id}>{field.label}</label></div>;
  return (
    <div className="pw-row">
      <label htmlFor={id}>{field.label}</label>
      {field.kind === "boolean" ? (
        <select id={id} value={String(value ?? "")} onChange={(e) => onChange(e.target.value === "" ? null : e.target.value === "true")}><option value="">missing</option><option value="true">Yes</option><option value="false">No</option></select>
      ) : field.kind === "choice" ? (
        <select id={id} value={String(value ?? "")} onChange={(e) => onChange(e.target.value || null)}><option value="">missing</option>{field.options.map((o) => <option key={o}>{o}</option>)}</select>
      ) : (
        <span className="pw-num">
          <input id={id} type="number" inputMode="decimal" step={field.step ?? 1} placeholder="missing"
            value={typeof value === "number" ? value : ""} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))} />
          <span>{field.unit}</span>
        </span>
      )}
    </div>
  );
}
