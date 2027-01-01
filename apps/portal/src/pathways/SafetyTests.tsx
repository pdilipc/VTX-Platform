import { useEffect, useState } from "react";
import { runSafetyCases, type Json, type PathwayDefinition, type RuleEngine, type SafetyReport } from "@vtx/mod-02-pathways";
import type { JdmGraph } from "@vtx/rules-core";

export function SafetyTests({ engine, pathway, graph, onOpen }: { engine?: RuleEngine; pathway: PathwayDefinition; graph: JdmGraph; onOpen: (input: Json) => void }) {
  const [report, setReport] = useState<SafetyReport>();
  useEffect(() => {
    if (!engine) return;
    let current = true;
    runSafetyCases(engine, pathway, graph).then((r) => { if (current) setReport(r); });
    return () => { current = false; };
  }, [engine, pathway, graph]);
  if (!report) return <p className="pw-pad">Running the safety tests…</p>;

  const failed = report.totalCases - report.passedCases;
  /** A clinician's own tests are not tied to the register: the CSO links a hazard to the whole pathway. */
  const hazards = report.rows.every((r) => r.hazardId);
  const rows = [...report.rows].sort((a, b) => Number(a.passed) - Number(b.passed));
  return (
    <>
      <dl className="pw-stats">
        <div className="pw-card"><dt>Safety tests</dt><dd>{report.totalCases}</dd></div>
        <div className="pw-card"><dt>Passed</dt><dd data-tone="green">{report.passedCases}</dd></div>
        <div className="pw-card"><dt>Failed</dt><dd data-tone={failed ? "red" : undefined}>{failed}</dd></div>
        <div className="pw-card"><dt>Average time</dt><dd>{report.averageLatencyMs.toFixed(1)} ms</dd></div>
      </dl>
      <section className="pw-card">
      <h2>{failed ? `${failed} of ${report.totalCases} safety tests fail` : `All ${report.totalCases} safety tests pass`}</h2>
      <p>{failed ? "This rule cannot go to the Clinical Safety Officer until every test passes." : "The rule still needs Clinical Safety Officer sign-off before use."} This run is in your browser, on the rule as you see it now.
        {pathway.key === "sleep" && " The PIFU and check-in cases are not included yet, because those rule tables have not been built."}</p>
      <div className="pw-scroll">
        <table>
          <thead><tr><th>Test</th><th>Expected</th><th>What happened</th>{hazards && <th>Hazard</th>}<th>Result</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} data-passed={r.passed}>
                <td><button className="pw-link" onClick={() => onOpen(pathway.cases.find((c) => c.id === r.id)!.input)}>{r.name}</button><small>{r.id}</small></td>
                <td>{r.expected}</td>
                <td>{r.actual}{r.decidedBy === "RUNTIME_GATE" && <small>Held by the runtime safety check</small>}</td>
                {hazards && <td className="pw-nowrap">{r.hazardId}</td>}
                <td className="pw-nowrap"><b className="pw-pass">{r.passed ? "✓ Pass" : "✕ Fail"}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="pw-evidence">Rule <code>{report.jdmGraphSha256.slice(0, 19)}…</code>, report <code>{report.simulatorReportHash.slice(0, 19)}…</code></p>
      </section>
    </>
  );
}
