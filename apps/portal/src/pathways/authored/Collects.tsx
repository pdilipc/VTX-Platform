import { useState } from "react";
import { DETAILS, detailFrom, resultColumns, setItems, type AuthoredPathway, type AuthoredProblem, type Detail, type Part } from "@vtx/mod-02-pathways";
import { ReadingPicker } from "./Home";

/** What the pathway is for, what it collects, and what is left to do. */
export function Collects({ doc, onChange, readOnly, problems, names, onOpen }: {
  doc: AuthoredPathway; onChange: (d: AuthoredPathway) => void; readOnly: boolean; problems: AuthoredProblem[]; names: [Part, string][]; onOpen: (p: Part) => void;
}) {
  const [adding, setAdding] = useState("");
  const setDetail = (i: number, d: Detail) => onChange({ ...doc, details: doc.details.map((x, j) => (j === i ? d : x)) });
  const add = (what: string) => {
    setAdding("");
    const listed = DETAILS.find((f) => f.path === what);
    onChange(setItems(doc, doc.readings, [...doc.details, listed ? detailFrom(listed) : { path: `data.item${crypto.randomUUID().slice(0, 8)}`, label: "", unit: "", kind: "number", min: null, max: null }]));
  };
  const retype = (d: Detail, kind: string): Detail => ({ path: d.path, label: d.label, unit: d.unit, ...(kind === "number" ? { kind, min: null, max: null } : kind === "choice" ? { kind, options: ["", ""] } : { kind: "boolean" as const }) });
  const limit = (v: string) => (v === "" ? null : Number(v));
  const results = [...new Map(resultColumns(doc.graph).map((c) => [c.field, c.name])).entries()];
  return (
    <div className="pw-body">
      <div className="pw-main">
        <section className="pw-card pw-form">
          <h2>About</h2>
          <fieldset disabled={readOnly}>
            <label>Name<input maxLength={80} value={doc.name} onChange={(e) => onChange({ ...doc, name: e.target.value })} /></label>
            <label>Who it is for, and what it should achieve<textarea rows={3} maxLength={1000} value={doc.purpose} onChange={(e) => onChange({ ...doc, purpose: e.target.value })} /></label>
          </fieldset>
        </section>
        <section className="pw-card pw-form">
          <h2>Readings from the patient</h2>
          <ReadingPicker value={doc.readings} disabled={readOnly} onChange={(r) => onChange(setItems(doc, r, doc.details))} />
        </section>
        <section className="pw-card pw-form">
          <h2>Other information the rules need</h2>
          <p className="pw-meta">Such as scores, blood tests or history. The care team gives these.</p>
          {doc.details.length > 0 && (
            <div className="pw-scroll"><table className="pw-details-table">
              <thead><tr><th>Name</th><th>Type</th><th>Unit</th><th>What is possible</th><th><span className="pw-sr">Remove</span></th></tr></thead>
              <tbody>{doc.details.map((d, i) => (
                <tr key={d.path}>
                  <td><input aria-label="Name" disabled={readOnly} maxLength={80} value={d.label} onChange={(e) => setDetail(i, { ...d, label: e.target.value })} /></td>
                  <td><select aria-label={`Type of ${d.label}`} disabled={readOnly} value={d.kind} onChange={(e) => setDetail(i, retype(d, e.target.value))}><option value="number">Number</option><option value="boolean">Yes or no</option><option value="choice">One of a list</option></select></td>
                  <td>{d.kind === "number" && <input aria-label={`Unit of ${d.label}`} disabled={readOnly} maxLength={30} value={d.unit} onChange={(e) => setDetail(i, { ...d, unit: e.target.value })} />}</td>
                  <td>{d.kind === "number" ? <span className="pw-range"><input type="number" step="any" aria-label={`Lowest possible ${d.label}`} placeholder="lowest" disabled={readOnly} value={d.min ?? ""} onChange={(e) => setDetail(i, { ...d, min: limit(e.target.value) })} />to<input type="number" step="any" aria-label={`Highest possible ${d.label}`} placeholder="highest" disabled={readOnly} value={d.max ?? ""} onChange={(e) => setDetail(i, { ...d, max: limit(e.target.value) })} /></span>
                    : d.kind === "choice" ? <textarea aria-label={`Choices for ${d.label}, one on each line`} rows={Math.min(5, d.options.length + 1)} disabled={readOnly} value={d.options.join("\n")} onChange={(e) => setDetail(i, { ...d, options: e.target.value.split("\n") })} /> : null}</td>
                  <td>{!readOnly && <button className="pw-link" onClick={() => onChange(setItems(doc, doc.readings, doc.details.filter((x) => x !== d)))}>Remove<span className="pw-sr"> {d.label}</span></button>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
          {!readOnly && <label className="pw-add"><span className="pw-sr">Add information</span><select value={adding} onChange={(e) => add(e.target.value)}>
            <option value="" disabled>Add information…</option><option value="own">My own item</option>
            {[...new Set(DETAILS.map((d) => d.group))].map((g) => <optgroup key={g} label={g}>{DETAILS.filter((d) => d.group === g && !doc.details.some((x) => x.path === d.path)).map((d) => <option key={d.path} value={d.path}>{d.label}</option>)}</optgroup>)}
          </select></label>}
        </section>
        <section className="pw-card pw-form">
          <h2>The result</h2>
          <label>Which column of the rules gives the answer?<select disabled={readOnly} value={results.some(([f]) => f === doc.resultField) ? doc.resultField : ""} onChange={(e) => onChange({ ...doc, resultField: e.target.value, tests: doc.tests.map((t) => (t.expected === "HOLD" ? t : { ...t, expected: "" })) })}>
            <option value="" disabled>Choose…</option>{results.map(([f, n]) => <option key={f} value={f}>{n}</option>)}</select></label>
          <p className="pw-meta">If anything is missing, the patient is always held for review. This cannot be switched off.</p>
        </section>
      </div>
      <aside className="pw-card pw-todo" aria-label="What is left">
        <h2>{problems.length ? "What is left" : "Ready for its next step"}</h2>
        {names.map(([part, name]) => { const list = problems.filter((p) => p.part === part); return (
          <div key={part}>
            <h3>{part === "readings" ? name : <button className="pw-link" onClick={() => onOpen(part)}>{name}</button>}</h3>
            {list.length ? <ul>{list.slice(0, 4).map((p) => <li key={p.message}>{p.message}</li>)}{list.length > 4 && <li>and {list.length - 4} more</li>}</ul> : <p className="pw-done">✓ {part === "follow-up" && !doc.followUps.length ? "None planned" : "Nothing left to do"}</p>}
          </div>
        ); })}
        <p className="pw-info">Sending a whole new pathway to the CSO is not built yet, so it stays a draft.</p>
      </aside>
    </div>
  );
}
