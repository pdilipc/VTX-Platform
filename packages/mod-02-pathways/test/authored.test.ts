import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ZenEngine } from "@gorules/zen-engine";
import type { JdmGraph } from "@vtx/rules-core";
import {
  authoredProblems, authoredShapeProblem, bandsUsed, checkInFromReadings, checkInProblems, copyVirtualWard, definitionOf, newPathway, runPathway, runSafetyCases, setItems, useGraph, DETAILS, detailFrom, resultsOf,
  type AuthoredPathway,
} from "../src/index.js";

const engine = new ZenEngine();
const ID = "VTX-HEART-FAILURE";
const W = "telemetry.weight", T = "telemetry.temperature";
const ward = JSON.parse(readFileSync(fileURLToPath(new URL("../../../rules/drafts/vtx-virtual-ward-ews-v1.0.1-candidate.jdm.json", import.meta.url)), "utf8")) as JdmGraph;
const blank = () => newPathway("Heart failure at home", "Adults going home after heart failure.", [W, T]);
/** Made-up limits, only to prove the author's own rows are what decides. */
function withRules(p: AuthoredPathway, green = true): AuthoredPathway {
  const graph = structuredClone(p.graph) as any;
  const row = (_id: string, w: string, t: string, tier: string) => ({ _id, [`in-${W}`]: w, [`in-${T}`]: t, "out-tier": `"${tier}"`, "out-action": '"Call"', "out-sla": '"2 hours"' });
  graph.nodes[1].content.rules = [row("1", ">= 100", "", "RED_ALERT"), row("2", "", ">= 37.8", "AMBER_ALERT"), ...(green ? [row("3", "", "", "GREEN_STABLE")] : [])];
  return { ...p, graph };
}
const test = (weight: number | null, temperature: number | null, expected: string) => ({ id: `${weight}/${temperature}`, name: expected, values: { [W]: weight, [T]: temperature }, expected });
const kind = async (p: AuthoredPathway, weight: number | null, temperature: number | null) =>
  (await runPathway(engine, definitionOf(ID, p), p.graph, { telemetry: { weight, temperature } })).outcome.kind;

describe("a pathway a clinician writes", () => {
  it("starts empty, holds every patient, and says what is left to do", async () => {
    expect(await kind(blank(), 80, 36.5)).toBe("HOLD");
    expect(authoredShapeProblem(blank())).toBeNull();
    const parts = authoredProblems(ID, blank()).map((p) => p.part);
    expect(new Set(parts)).toEqual(new Set(["check-in", "rules", "tests"]));
  });

  it("follows the author's rows, and still holds a missing or impossible reading", async () => {
    const p = withRules(blank());
    expect(await Promise.all([kind(p, 101, 36.5), kind(p, 80, 37.8), kind(p, 80, 36.5)])).toEqual(["RED_ALERT", "AMBER_ALERT", "GREEN_STABLE"]);
    expect(await Promise.all([kind(p, null, 36.5), kind(p, 80, null), kind(p, 80, 370)])).toEqual(["HOLD", "HOLD", "HOLD"]);
    expect(await kind(withRules(blank(), false), 80, 36.5)).toBe("HOLD");
  });

  it("adds missing-reading checks the author did not write, and fails a wrong expectation", async () => {
    const p = { ...withRules(blank()), tests: [test(80, 36.5, "GREEN_STABLE"), test(101, 36.5, "AMBER_ALERT")] };
    const r = await runSafetyCases(engine, definitionOf(ID, p), p.graph);
    expect(r.rows.filter((x) => x.id.startsWith("AUTO")).map((x) => x.passed)).toEqual([true, true, true, true, true]);
    expect(r.rows.filter((x) => !x.passed).map((x) => x.id)).toEqual(["T-02"]);
  });

  it("finds a threshold between two whole numbers", async () => {
    const p = withRules(blank());
    expect(await bandsUsed(engine, p.graph, {}, definitionOf(ID, p))).toEqual({ [W]: ["red-high"], [T]: ["amber-high"] });
  });

  it("gives the check-in one step per reading, which still needs the author's wording", () => {
    const p = { ...blank(), checkIn: checkInFromReadings([W, T]) };
    const left = checkInProblems(p.checkIn, {}, definitionOf(ID, p)).map((x) => x.message);
    expect(left).toEqual(["Weight: write what the patient reads.", "Temperature: write what the patient reads."]);
  });

  it("adds and removes rule columns with the readings, but never drops a written rule", () => {
    const columns = (p: AuthoredPathway) => (p.graph.nodes[1] as any).content.inputs.map((c: any) => c.field);
    expect(columns(setItems(blank(), [T, "telemetry.hr"], []))).toEqual([T, "telemetry.hr"]);
    const p = setItems(withRules(blank()), [T], []);
    expect(columns(p)).toEqual([W, T]);
    expect(authoredProblems(ID, p).map((x) => x.message)).toContain('A rule uses "Weight (kg)", which this pathway does not collect.');
  });

  it("copies Virtual Ward with its own thresholds and tests, all passing but the known gap", async () => {
    const p = copyVirtualWard("Copy", "Copy of the example ward.", ward);
    expect(authoredShapeProblem(p)).toBeNull();
    const r = await runSafetyCases(engine, definitionOf(ID, p), p.graph);
    expect(p.tests.length).toBeGreaterThan(10);
    expect(r.rows.filter((x) => !x.passed)).toEqual([]);
  });

  it("runs an uploaded pathway with its own tracks, collects what its rules ask about, and holds a gap without hiding the answer", async () => {
    const sleepRule = JSON.parse(readFileSync(fileURLToPath(new URL("../../../rules/drafts/vtx-sleep-pathway-v2.9.2-candidate.jdm.json", import.meta.url)), "utf8")) as JdmGraph;
    const p = useGraph(newPathway("Sleep", "Adults with possible sleep apnoea.", []), sleepRule);
    expect(authoredShapeProblem(p)).toBeNull();
    expect(p.resultField).toBe("mdt.assignedTrack");
    expect(p.details.map((d) => d.path).sort()).toEqual(DETAILS.map((d) => d.path).sort());
    expect(resultsOf(p).map(([v]) => v)).toEqual(["Track 1: Urgent", "Track 2: COMISA (Stabilise 1st)", "Track 3: Airway", "Track 4: Non-OSA"]);
    const def = definitionOf(ID, p);
    const { sleep } = await import("../src/index.js");
    const severe = sleep.patients[1]!.input;
    expect((await runPathway(engine, def, p.graph, severe)).outcome).toMatchObject({ kind: "TRACK", label: "Track 1: Urgent" });
    const gap = (await runPathway(engine, def, p.graph, { ...severe, labs: {} })).outcome;
    expect(gap.kind).toBe("HOLD");
    expect(gap.cautions[0]).toContain("Track 1: Urgent");
  });

  it("holds an alert pathway when other information is missing", async () => {
    const p = setItems(withRules(blank()), [W, T], [detailFrom(DETAILS.find((d) => d.path === "patient.age")!)]);
    const at = async (age: number | null) => (await runPathway(engine, definitionOf(ID, p), p.graph, { telemetry: { weight: 80, temperature: 36.5 }, patient: { age } })).outcome.kind;
    expect([await at(70), await at(null)]).toEqual(["GREEN_STABLE", "HOLD"]);
  });

  it("checks the follow-ups and refuses what is not a pathway", () => {
    const f = { id: "a", name: "Day 14", after: 14, unit: "days" as const, asks: ["photo" as const], text: "Please send a photo." };
    const left = (followUps: AuthoredPathway["followUps"]) => authoredProblems(ID, { ...blank(), followUps }).filter((x) => x.part === "follow-up").map((x) => x.message);
    expect(left([f])).toEqual([]);
    expect(left([f, { ...f, id: "b", name: "Week 2", after: 2, unit: "weeks" }])).toEqual(["Two follow-ups are due on the same day."]);
    expect(left([{ ...f, asks: [] }])).toEqual(['Finish the follow-up "Day 14".']);
    const script = structuredClone(blank()) as any;
    script.graph.nodes.push({ id: "f", type: "functionNode", name: "Script" });
    for (const x of [null, {}, { ...blank(), extra: 1 }, { ...blank(), name: "x" }, { ...blank(), readings: ["telemetry.magic"] }, { ...blank(), followUps: [{ ...f, after: -1 }] }, { ...blank(), tests: [{ id: "t", name: "", values: { "__proto__.x": 1 }, expected: "" }] }, script])
      expect(authoredShapeProblem(x)).toBeTruthy();
  });
});
