import { FOLLOW_UP_ASKS, followUpDay, OVERDUE_HOURS, type FollowUp, type FollowUpAsk } from "@vtx/mod-02-pathways";

/** Clinician-initiated follow-up: when the patient is asked, for what, and what happens if nothing arrives (FR-40). */
export function FollowUps({ value, onChange, readOnly }: { value: FollowUp[]; onChange: (f: FollowUp[]) => void; readOnly: boolean }) {
  const edit = (f: FollowUp, change: Partial<FollowUp>) => onChange(value.map((x) => (x === f ? { ...f, ...change } : x)));
  // The day decides the order when a new one is added, so a row does not jump while its day is typed.
  const add = () => onChange([...value].sort((a, b) => followUpDay(a) - followUpDay(b)).concat({ id: crypto.randomUUID(), name: "", after: 14, unit: "days", asks: [], text: "" }));
  return (
    <section className="pw-card pw-form">
      <h2>Clinician-initiated follow-up</h2>
      <p className="pw-meta">Each one goes to the patient or their named carer. If nothing arrives within {OVERDUE_HOURS} hours, the MDT coordinator gets a task to contact them.</p>
      {!value.length && <p className="pw-empty">No follow-ups yet.</p>}
      {value.map((f) => (
        <fieldset key={f.id} className="pw-follow" disabled={readOnly}>
          <legend className="pw-sr">{f.name || "New follow-up"}</legend>
          <div className="pw-follow-row">
            <label>Name<input maxLength={80} value={f.name} onChange={(e) => edit(f, { name: e.target.value })} /></label>
            <label>When<span className="pw-range"><input type="number" min={1} max={730} aria-label="How long after the start" value={f.after || ""} onChange={(e) => edit(f, { after: Math.min(730, Math.max(0, Math.round(Number(e.target.value)) || 0)) })} /><select aria-label="Days or weeks" value={f.unit} onChange={(e) => edit(f, { unit: e.target.value as "days" })}><option value="days">days</option><option value="weeks">weeks</option></select>after the start</span></label>
          </div>
          <div className="pw-asks" role="group" aria-label="What the patient sends">
            <span>The patient sends</span>
            {(Object.entries(FOLLOW_UP_ASKS) as [FollowUpAsk, string][]).map(([k, l]) => <label key={k} className="ci-tick"><input type="checkbox" checked={f.asks.includes(k)} onChange={(e) => edit(f, { asks: e.target.checked ? [...f.asks, k] : f.asks.filter((a) => a !== k) })} />{l}</label>)}
          </div>
          <label>Message to the patient<textarea rows={2} maxLength={600} value={f.text} onChange={(e) => edit(f, { text: e.target.value })} /></label>
          <p className="pw-meta">{f.after > 0 && `Asked on day ${followUpDay(f)}. If nothing arrives, the coordinator's task is made on day ${followUpDay(f) + OVERDUE_HOURS / 24}.`}{!readOnly && <button type="button" className="pw-inline" onClick={() => onChange(value.filter((x) => x !== f))}>Remove</button>}</p>
        </fieldset>
      ))}
      {!readOnly && <p><button className="pw-secondary" onClick={add}>Add a follow-up</button></p>}
    </section>
  );
}
