import { ZenEngine } from "@gorules/zen-engine";
import { describe, expect, it } from "vitest";
import { authoredProblems, authoredShapeProblem, bandsUsed, definitionOf, examplePathways, runPathway, runSafetyCases, setPath, type Json, type RuleEngine } from "../src/index.js";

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

describe("the whole sleep pathway", () => {
  const { id, content } = examplePathways().find((e) => e.id === "EXAMPLE-SLEEP")!;
  const d = definitionOf(id, content);
  const run = (input: Json) => runPathway(engine, d, content.graph, input).then((r) => r.outcome);

  it("never sends a patient down another route because one value is missing", async () => {
    const wrong: string[] = [];
    for (const p of d.patients.slice(0, -1)) {
      const full = (await run(p.input)).label;
      for (const f of d.fields) {
        const got = (await run(setPath(p.input, f.path, null))).label;
        // Both Track 1 routes are same-day, and the red flag one says CPAP waits while oxygen or bicarbonate is not known.
        if (got !== full && got !== "Hold for review" && !(full.startsWith("Track 1") && got.startsWith("Track 1: Same-day"))) wrong.push(`${p.name}, without ${f.label}: ${full} became ${got}`);
      }
    }
    expect(wrong).toEqual([]);
  }, 30_000);
  it("leaves only one complete patient without a route: no apnoea and nothing else found", async () => {
    const usual = d.patients[0]!.input, held = new Set<string>();
    for (const ahi of [0, 4.9, 5, 29.9, 29.99, 30]) for (const isi of [14, 15]) for (const nose of [29, 30]) for (const phq of [8, 9]) for (const ferritin of [74, 75]) for (const bmi of [29.9, 30]) for (const spo2 of [92, 93, 94, 95]) for (const copd of [true, false]) {
      const o = await run(Object.entries({ "diagnostics.ahi": ahi, "scores.isi": isi, "scores.nose": nose, "scores.phq4": phq, "labs.ferritin": ferritin, "vitals.bmi": bmi, "vitals.awakeSpo2": spo2, "history.copd": copd }).reduce((a, [k, v]) => setPath(a, k, v), usual));
      if (o.kind === "HOLD") held.add(`ahi<5:${ahi < 5} isi:${isi} nose:${nose} ferritin:${ferritin}`);
    }
    expect([...held]).toEqual(["ahi<5:true isi:14 nose:29 ferritin:75"]);
  }, 30_000);
  it("says what was missing, and never lets an impossible value count as allowed", async () => {
    const day0 = d.patients.find((p) => p.name.includes("day 0"))!;
    const urgent = await run(day0.input);
    expect(urgent.action).toContain("CPAP waits");
    expect(urgent.cautions[0]).toContain("AHI (missing)");
    const usual = d.patients[0]!.input;
    expect((await run(setPath(usual, "labs.venousHco3", null))).label).toMatch(/^Track 3/);
    expect((await run(setPath(usual, "labs.venousHco3", 800))).kind).toBe("HOLD");
    expect((await run(setPath(setPath(usual, "symptoms.drowsyDriving", true), "labs.venousHco3", 29))).action).toContain("Do not start CPAP");
  });
});
