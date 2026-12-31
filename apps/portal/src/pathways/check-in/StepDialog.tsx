import { useEffect, useRef, useState } from "react";
import { measurements, STEP_TYPES, teamOnlyFor, type PathwayDefinition, type CheckInOption, type CheckInStep, type CheckInStepType } from "@vtx/mod-02-pathways";

const id = () => crypto.randomUUID();
const option = (): CheckInOption => ({ id: id(), label: "", teamLabel: "" });

export function blankStep(type: CheckInStepType): CheckInStep {
  const base = { id: id(), name: "", text: "" };
  switch (type) {
    case "choice": return { ...base, type, branch: false, options: [option(), option()] };
    case "score": return { ...base, type, max: 10, minLabel: "", maxLabel: "" };
    case "measure": return { ...base, type, field: "", form: "device", branch: false, comment: false };
    case "wait": return { ...base, type, minutes: 15 };
    default: return { ...base, type };
  }
}

/** Adds or edits one step. Nothing changes on the diagram until it is kept. */
export function StepDialog({ step, pathway, isNew, readOnly, onKeep, onClose }: {
  step: CheckInStep; pathway: PathwayDefinition; isNew: boolean; readOnly: boolean; onKeep: (s: CheckInStep) => void; onClose: () => void;
}) {
  const [s, set] = useState(step);
  const fields = measurements(pathway);
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  const editOption = (o: CheckInOption, change: Partial<CheckInOption>) => s.type === "choice" && set({ ...s, options: s.options.map((x) => (x === o ? { ...o, ...change } : x)) });
  const setHelp = (help: string) => { const { help: _old, ...rest } = s; set((help ? { ...rest, help } : rest) as CheckInStep); };
  const teamOnly = s.type === "measure" && s.field.startsWith("teamOnly.");
  const number = (v: string) => Math.round(Number(v)) || 0;

  return (
    <dialog ref={box} className="ci-dialog" aria-labelledby="ci-title" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); onKeep(s); }}>
        <h2 id="ci-title">{isNew ? "Add" : readOnly ? "View" : "Edit"} {STEP_TYPES[s.type].toLowerCase()}</h2>
        <fieldset disabled={readOnly}>
          <label>Short name <small>Only the care team sees this</small><input required maxLength={40} value={s.name} onChange={(e) => set({ ...s, name: e.target.value })} /></label>
          <label>{s.type === "choice" || s.type === "question" || s.type === "score" ? "Question for the patient" : "Text for the patient"}
            <textarea required rows={3} maxLength={600} value={s.text} onChange={(e) => set({ ...s, text: e.target.value })} /></label>
          <label>Help text <small>Optional. The patient can open it</small><input maxLength={600} value={s.help ?? ""} onChange={(e) => setHelp(e.target.value)} /></label>

          {s.type === "choice" && (
            <>
              <table className="ci-answers">
                <thead><tr><th>Patient sees</th><th>Care team sees</th><th><span className="pw-sr">Remove</span></th></tr></thead>
                <tbody>{s.options.map((o, i) => (
                  <tr key={o.id}>
                    <td><input required aria-label={`Answer ${i + 1}, patient sees`} maxLength={120} value={o.label} onChange={(e) => editOption(o, { label: e.target.value })} /></td>
                    <td><input aria-label={`Answer ${i + 1}, care team sees`} maxLength={120} placeholder={o.label} value={o.teamLabel} onChange={(e) => editOption(o, { teamLabel: e.target.value })} /></td>
                    <td>{s.options.length > 2 && !readOnly && <button type="button" className="pw-link" aria-label={`Remove answer ${i + 1}`} onClick={() => set({ ...s, options: s.options.filter((x) => x !== o) })}>Remove</button>}</td>
                  </tr>
                ))}</tbody>
              </table>
              {s.options.length < 6 && !readOnly && <button type="button" className="pw-link" onClick={() => set({ ...s, options: [...s.options, option()] })}>Add an answer</button>}
              <label className="ci-tick"><input type="checkbox" checked={s.branch} onChange={(e) => set({ ...s, branch: e.target.checked })} />Branch on choices</label>
            </>
          )}
          {s.type === "measure" && (
            <>
              <div className="ci-pair">
                <label>Measurement type<select required value={s.field} onChange={(e) => set({ ...s, field: e.target.value, branch: s.branch && !e.target.value.startsWith("teamOnly.") })}>
                  <option value="" disabled>Choose one</option>
                  <optgroup label="Used by the rules">{fields.map((f) => <option key={f.path} value={f.path}>{f.label}</option>)}</optgroup>
                  <optgroup label="For the care team to read">{teamOnlyFor(pathway).map((f) => <option key={f.path} value={f.path}>{f.label}</option>)}</optgroup>
                </select></label>
                <label>How it is taken<select value={s.form} onChange={(e) => set({ ...s, form: e.target.value as "manual" })}><option value="device">Sent by the device</option><option value="manual">Typed in by the patient</option></select></label>
              </div>
              <label className="ci-tick"><input type="checkbox" checked={s.branch} disabled={teamOnly} onChange={(e) => set({ ...s, branch: e.target.checked })} />Branch on patient threshold</label>
              {teamOnly && <p className="pw-meta">No rule has thresholds for this reading yet, so it can't branch.</p>}
              <label className="ci-tick"><input type="checkbox" checked={s.comment} onChange={(e) => set({ ...s, comment: e.target.checked })} />Allow patient comment</label>
            </>
          )}
          {s.type === "score" && (
            <>
              <label>Highest score<input type="number" min={1} max={10} value={s.max || ""} onChange={(e) => set({ ...s, max: number(e.target.value) })} /></label>
              <label>What 0 means<input maxLength={120} value={s.minLabel} onChange={(e) => set({ ...s, minLabel: e.target.value })} /></label>
              <label>What the highest means<input maxLength={120} value={s.maxLabel} onChange={(e) => set({ ...s, maxLabel: e.target.value })} /></label>
            </>
          )}
          {s.type === "wait" && <label>Minutes to wait<input type="number" min={1} max={1440} value={s.minutes || ""} onChange={(e) => set({ ...s, minutes: number(e.target.value) })} /></label>}
        </fieldset>
        <div className="ci-buttons">
          <button type="button" onClick={onClose}>{readOnly ? "Close" : "Cancel"}</button>
          {!readOnly && <button className="pw-primary">{isNew ? "Create" : "OK"}</button>}
        </div>
      </form>
    </dialog>
  );
}
