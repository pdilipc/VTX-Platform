import { ZenEngine } from "@gorules/zen-engine";
import { describe, expect, it } from "vitest";
import { authoredProblems, authoredShapeProblem, bandsUsed, definitionOf, examplePathways, runSafetyCases, type RuleEngine } from "../src/index.js";

const engine = new ZenEngine() as unknown as RuleEngine;
describe.each(examplePathways())("$id", ({ id, content }) => {
  it("is complete, and every safety test passes", async () => {
    const d = definitionOf(id, content);
    expect(authoredShapeProblem(content)).toBeNull();
    expect(authoredProblems(id, content, await bandsUsed(engine, content.graph, d.patients[0]!.input, d))).toEqual([]);
    const report = await runSafetyCases(engine, d, content.graph);
    expect(report.rows.filter((r) => !r.passed).map((r) => `${r.name}: ${r.actual}`)).toEqual([]);
  });
});
