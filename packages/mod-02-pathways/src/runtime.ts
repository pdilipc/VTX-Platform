/**
 * Runs a pathway graph and applies the data-quality gate.
 *
 * The gate closes F1 / HAZ-VTX-006 outside the signed graph: a missing or
 * impossible reading can never come back as reassuring. It only ever holds a
 * result for human review. It never lowers an urgent one: a patient with
 * SpO2 85 and no heart rate is still RED.
 */
import { graphHash, type JdmGraph } from "@vtx/rules-core";
import { findInputProblems, setPath } from "./input.js";
import type { Json, MatchedRow, PathwayDefinition, PathwayRun, RuleEngine } from "./types.js";

export async function runPathway(
  engine: RuleEngine, pathway: PathwayDefinition, graph: JdmGraph, input: Json,
): Promise<PathwayRun> {
  const problems = findInputProblems(pathway.fields, input);
  // An impossible reading is not evidence either way, so the rule sees it as missing.
  const clean = problems.reduce((acc, p) => (p.reason === "impossible value" ? setPath(acc, p.path, null) : acc), input);
  const decision = engine.createDecision(graph);
  const start = performance.now();
  const res = await decision.evaluate(clean, { trace: true });
  const latencyMs = performance.now() - start;
  const ruleOutput = (res.result ?? {}) as Json;
  const trace = (res.trace ?? {}) as Json;
  return {
    outcome: pathway.interpret(ruleOutput, clean, problems),
    ruleOutput, problems, trace, latencyMs,
    matched: matchedRows(trace),
    performance: res.performance,
    jdmGraphSha256: graphHash(graph),
  };
}

function matchedRows(trace: Json): MatchedRow[] {
  return Object.values(trace)
    .filter((t: any) => typeof t.traceData?.index === "number")
    .sort((a: any, b: any) => a.order - b.order)
    .map((t: any) => ({ nodeId: t.id, nodeName: t.name, ruleId: t.traceData.rule?._id ?? "", rowNumber: t.traceData.index + 1 }));
}
