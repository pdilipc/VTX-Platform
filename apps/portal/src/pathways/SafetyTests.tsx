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
  const rows = [...report.rows].sort((a, b) => Number(a.passed) - Number(b.passed));
  return (
    <div className="pw-pad">
      <h2>{failed ? `${failed} of ${report.totalCases} safety tests fail` : `All ${report.totalCases} safety tests pass`}</h2>
      <p>{failed ? "This rule cannot go to the Clinical Safety Officer until every test passes." : "The rule still needs Clinical Safety Officer sign-off before use."}
        {pathway.key === "sleep" && " The PIFU and check-in cases are not included yet, because those rule tables have not been built."}</p>
      <div className="pw-scroll">
        <table>
          <thead><tr><th>Test</th><th>Expected</th><th>What happened</th><th>Hazard</th><th>Result</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} data-passed={r.passed}>
                <td><button className="pw-link" onClick={() => onOpen(pathway.cases.find((c) => c.id === r.id)!.input)}>{r.name}</button><small>{r.id}</small></td>
                <td>{r.expected}</td>
                <td>{r.actual}{r.decidedBy === "RUNTIME_GATE" && <small>Held by the runtime safety check</small>}</td>
                <td className="pw-nowrap">{r.hazardId}</td>
                <td className="pw-nowrap"><b>{r.passed ? "✓ Pass" : "✕ Fail"}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="pw-evidence">Average {report.averageLatencyMs.toFixed(1)} ms per patient. Rule <code>{report.jdmGraphSha256.slice(0, 19)}…</code>, report <code>{report.simulatorReportHash.slice(0, 19)}…</code></p>
    </div>
  );
}
