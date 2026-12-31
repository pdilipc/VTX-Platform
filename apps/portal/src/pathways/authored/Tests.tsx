import { useEffect, useState } from "react";
import { READINGS, resultsOf, runSafetyCases, type AuthoredPathway, type AuthoredTest, type PathwayDefinition, type RuleEngine, type SafetyReport, type TestValue } from "@vtx/mod-02-pathways";

/** The author writes made-up patients and the answer each should get. The engine says whether the rules agree. */
export function Tests({ doc, definition, engine, readOnly, onChange }: { doc: AuthoredPathway; definition: PathwayDefinition; engine: RuleEngine | undefined; readOnly: boolean; onChange: (t: AuthoredTest[]) => void }) {
  const [report, setReport] = useState<SafetyReport>();
  useEffect(() => {
    if (!engine) return;
    let current = true;
    const t = setTimeout(() => runSafetyCases(engine, definition, doc.graph).then((r) => { if (current) setReport(r); }, () => { if (current) setReport(undefined); }), 150);
    return () => { current = false; clearTimeout(t); };
  }, [engine, definition, doc.graph]);
  const items = [...READINGS.filter((r) => doc.readings.includes(r.path)), ...doc.details];
  const done = doc.tests.filter((t) => t.expected);
  const rowOf = (t: AuthoredTest) => report?.rows.find((r) => r.id === `T-${String(done.indexOf(t) + 1).padStart(2, "0")}`);
  const auto = report?.rows.filter((r) => r.id.startsWith("AUTO")) ?? [];
  const edit = (t: AuthoredTest, change: Partial<AuthoredTest>) => onChange(doc.tests.map((x) => (x === t ? { ...t, ...change } : x)));
  const set = (t: AuthoredTest, path: string, v: TestValue) => edit(t, { values: { ...t.values, [path]: v } });
  const Mark = ({ passed }: { passed: boolean }) => <b className="pw-pass" data-passed={passed}>{passed ? "✓ Pass" : "✕ Fail"}</b>;
  return (
    <>
      <section className="pw-card">
        <h2>Your safety tests</h2>
        <p className="pw-meta">Each row is a made-up patient and the answer they should get. Leave a box empty to test a missing value.</p>
        {doc.tests.length > 0 && <div className="pw-scroll"><table className="pw-tests">
          <thead><tr><th>Patient</th>{items.map((i) => <th key={i.path}>{i.label}{"unit" in i && i.unit ? ` (${i.unit})` : ""}</th>)}<th>Should get</th><th>Result</th><th><span className="pw-sr">Remove</span></th></tr></thead>
          <tbody>{doc.tests.map((t) => { const r = rowOf(t); return (
            <tr key={t.id}>
              <td><input className="pw-wide" aria-label="Patient" disabled={readOnly} maxLength={120} value={t.name} onChange={(e) => edit(t, { name: e.target.value })} /></td>
              {items.map((i) => { const v = t.values[i.path] ?? null; const label = `${i.label} for ${t.name || "this patient"}`; return <td key={i.path}>
                {i.kind === "number" ? <input type="number" step="any" aria-label={label} disabled={readOnly} value={typeof v === "number" ? v : ""} onChange={(e) => set(t, i.path, e.target.value === "" ? null : Number(e.target.value))} />
                  : <select aria-label={label} disabled={readOnly} value={v === null ? "" : String(v)} onChange={(e) => set(t, i.path, e.target.value === "" ? null : i.kind === "boolean" ? e.target.value === "true" : e.target.value)}><option value="">Missing</option>{i.kind === "boolean" ? <><option value="true">Yes</option><option value="false">No</option></> : i.options.map((o) => <option key={o}>{o}</option>)}</select>}</td>; })}
              <td><select className="pw-wide" aria-label={`What ${t.name || "this patient"} should get`} disabled={readOnly} value={t.expected} onChange={(e) => edit(t, { expected: e.target.value })}><option value="" disabled>Choose…</option>{resultsOf(doc).map(([k, l]) => <option key={k} value={k}>{l}</option>)}<option value="HOLD">Hold for review</option></select></td>
              <td>{r && <><Mark passed={r.passed} />{!r.passed && <small>Got: {r.actual}</small>}</>}</td>
              <td>{!readOnly && <button className="pw-link" onClick={() => onChange(doc.tests.filter((x) => x !== t))}>Remove<span className="pw-sr"> {t.name}</span></button>}</td>
            </tr>
          ); })}</tbody>
        </table></div>}
        {!readOnly && <p className="pw-after"><button className="pw-secondary" onClick={() => onChange([...doc.tests, { id: crypto.randomUUID(), name: "", values: {}, expected: "" }])}>Add a test</button></p>}
      </section>
      <section className="pw-card">
        <h2>Checks every pathway gets</h2>
        <p className="pw-meta">These prove that a missing or impossible value is never called safe. They cannot be removed.{auto.length < 2 && " More appear once you have a complete test patient above."}</p>
        <div className="pw-scroll"><table><tbody>{auto.map((r) => <tr key={r.id}><td>{r.name}</td><td>{r.expected}</td><td className="pw-nowrap"><Mark passed={r.passed} /></td></tr>)}</tbody></table></div>
      </section>
    </>
  );
}
