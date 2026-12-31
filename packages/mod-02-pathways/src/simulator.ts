/** Runs a pathway's synthetic safety cases (FR-17, FR-18) and returns evidence tied to the exact graph hash. */
import { canonicalSha256, graphHash, type JdmGraph } from "@vtx/rules-core";
import { runPathway } from "./runtime.js";
import type { PathwayDefinition, RuleEngine, SafetyReport } from "./types.js";

export async function runSafetyCases(engine: RuleEngine, pathway: PathwayDefinition, graph: JdmGraph): Promise<SafetyReport> {
  const rows: SafetyReport["rows"] = [];
  let latency = 0;
  for (const c of pathway.cases) {
    let actual: string, passed: boolean, decidedBy: SafetyReport["rows"][number]["decidedBy"] = "RULE";
    try {
      const run = await runPathway(engine, pathway, graph, c.input);
      latency += run.latencyMs;
      decidedBy = run.outcome.decidedBy;
      actual = `${run.outcome.label}: ${run.outcome.action}`;
      passed = c.passes(run.outcome, run.ruleOutput);
    } catch (e) {
      actual = `Engine error: ${(e as Error).message ?? e}`;
      passed = false;
    }
    rows.push({ id: c.id, name: c.name, hazardId: c.hazardId, expected: c.expected, actual, decidedBy, passed });
  }
  const evidence = {
    testSuiteId: pathway.suiteId,
    totalCases: rows.length,
    passedCases: rows.filter((r) => r.passed).length,
    jdmGraphSha256: graphHash(graph),
  };
  return {
    ...evidence,
    // Time and latency are left out, so the same graph and suite always give the same report hash.
    simulatorReportHash: canonicalSha256({ ...evidence, rows }),
    verifiedAtUtc: new Date().toISOString(),
    averageLatencyMs: latency / rows.length,
    rows,
  };
}
