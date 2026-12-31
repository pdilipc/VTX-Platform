import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ZenEngine } from "@gorules/zen-engine";
import type { JdmGraph } from "@vtx/rules-core";
import {
  bandsUsed, checkInProblems, checkInShapeProblem, follow, portTaken, readingBand, runCheckIn, unconnectedSteps, virtualWard, virtualWardCheckIn, wouldLoop,
  type Answer, type Answered, type CheckIn, type CheckInStep, type Severity,
} from "../src/index.js";

const read = (f: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../../rules/drafts/${f}`, import.meta.url)), "utf8")) as JdmGraph;
const ward = read("vtx-virtual-ward-ews-v1.0.1-candidate.jdm.json");
const engine = new ZenEngine();
const example = virtualWardCheckIn;
const patient = virtualWard.patients[0]!.input;
const messages = (c: CheckIn) => checkInProblems(c).map((p) => p.message).join(" | ");
const edit = (id: string, change: object): CheckIn => ({ ...example, steps: example.steps.map((s) => (s.id === id ? { ...s, ...change } as CheckInStep : s)) });
const relink = (from: string, port: string, to?: string, severity?: Severity): CheckIn =>
  ({ ...example, links: [...example.links.filter((l) => l.from !== from || l.port !== port), ...(to ? [{ from, port, to, ...(severity ? { severity } : {}) }] : [])] });

/** Walks the check-in, answering by step id. A step with no entry is left unanswered. */
async function walk(c: CheckIn, answers: Record<string, Answer>): Promise<Answered[]> {
  const out: Answered[] = [];
  let s = follow(c, "start", "next");
  while (s && s !== "end") {
    const answer = answers[s.id] ?? null;
    const port = await portTaken(engine, ward, s, answer, patient);
    out.push({ stepId: s.id, answer, port });
    s = follow(c, s.id, port);
  }
  expect(s).toBe("end");
  return out;
}
const normal = { feeling: "same", spo2: 97, rr: 16, hr: 80 };
const route = async (answers: Record<string, Answer>) => (await walk(example, answers)).map((a) => a.stepId);
const result = async (answers: Record<string, Answer>, c = example) => {
  const r = await runCheckIn(engine, ward, c, await walk(c, answers), patient);
  return { ...r, kind: r.outcome.kind, missing: r.missing.map((s) => s.id) };
};

describe("unconnected steps", () => {
  const loose = { id: "x", type: "decisionTableNode", name: "Loose step", content: {} };
  const link = (sourceId: string, targetId: string) => ({ id: `${sourceId}-${targetId}`, type: "edge", sourceId, targetId });
  const withLoose = (...edges: object[]) => ({ ...ward, nodes: [...ward.nodes, loose], edges: [...ward.edges, ...edges] }) as unknown as JdmGraph;
  it("finds none in the candidates", () => {
    expect(unconnectedSteps(ward)).toEqual([]);
    expect(unconnectedSteps(read("vtx-sleep-pathway-v2.9.2-candidate.jdm.json"))).toEqual([]);
  });
  it("names a step with no link, or a link on one side only", () => {
    expect(unconnectedSteps(withLoose())).toEqual(["Loose step"]);
    expect(unconnectedSteps(withLoose(link("node-input", "x")))).toEqual(["Loose step"]);
    expect(unconnectedSteps(withLoose(link("x", "node-output")))).toEqual(["Loose step"]);
    expect(unconnectedSteps(withLoose(link("node-input", "x"), link("x", "node-output")))).toEqual([]);
  });
});

describe("check-in rules", () => {
  it("accepts the Virtual Ward example", () => {
    expect(checkInShapeProblem(example)).toBeNull();
    expect(checkInProblems(example)).toEqual([]);
  });
  it("refuses a route that finishes without a reading the rule needs", () => {
    expect(messages(relink("feeling", "yes", "end"))).toMatch(/without being asked for SpO2.*Respiratory rate.*Heart rate/);
    expect(messages(relink("rr", "next", "thanks"))).toContain("without being asked for Heart rate");
    // A measurement that is offered but cannot be done is recorded as missing, so it does not count as skipped.
    expect(messages(relink("spo2", "skip", "end"))).not.toContain("SpO2");
  });
  it("names each way out that has no arrow, and a step no patient gets to", () => {
    expect(messages(relink("feeling", "no"))).toMatch(/How are you today\?: join an arrow from "No"\. \| Symptoms: no arrow leads here/);
    expect(messages(relink("thanks", "next"))).toContain("Thank you: join it to a next step");
    expect(messages(relink("start", "next"))).toContain("Start is not joined");
  });
  it("finds a loop, and warns before one is made", () => {
    expect(messages(relink("hr", "next", "spo2"))).toContain("round in a loop");
    expect(messages(relink("hr", "next", "hr"))).toContain("round in a loop");
    expect(wouldLoop(example, "hr", "spo2")).toBe(true);
    expect(wouldLoop(example, "hr", "end")).toBe(false);
  });
  it("ignores an arrow left behind by an answer that is no longer a way out", () => {
    const c = edit("feeling", { branch: false });
    expect(messages(c)).toContain("How are you today?: join it to a next step");
    expect(messages(c)).toContain("Symptoms: no arrow leads here");
  });
  it("finds unfinished steps", () => {
    expect(messages({ steps: [], links: [], positions: {} })).toContain("Add a first step");
    expect(messages(edit("welcome", { text: " " }))).toContain("write what the patient reads");
    expect(messages(edit("rest", { minutes: 0 }))).toContain("between 1 minute");
    expect(messages(edit("spo2", { field: "" }))).toContain("choose what to measure");
  });
  it("rejects content that is not a check-in", () => {
    const one = (s: object) => ({ steps: [s], links: [], positions: {} });
    const text = { id: "a", type: "message", name: "", text: "" };
    expect(checkInShapeProblem(one(text))).toBeNull();
    for (const bad of [null, {}, { steps: [] }, one({ ...text, type: "script" }), one({ ...text, type: "constructor" }), one({ ...text, id: "end" }), one({ ...text, extra: 1 }),
      { ...one(text), links: [{ from: "a", port: "next", to: "gone" }] }, { ...one(text), links: [{ from: "a", port: "x", to: "end" }, { from: "a", port: "x", to: "end" }] },
      { ...one(text), positions: { a: { x: "1", y: 0 } } }, edit("spo2", { form: "x" }), edit("feeling", { options: [{ id: "a", label: "" }] }), { ...one(text), links: [{ from: "a", port: "next", to: "end", severity: "blue" }] }])
      expect(checkInShapeProblem(bad)).not.toBeNull();
  });
});

describe("a patient's route and result", () => {
  it("follows each answer, and each band the rule gives a reading", async () => {
    expect(await route(normal)).toEqual(["welcome", "feeling", "spo2", "rr", "hr", "thanks"]);
    expect(await route({ ...normal, feeling: "no" })).toContain("symptoms");
    expect(await route({ ...normal, spo2: 93 })).toEqual(expect.arrayContaining(["rest", "spo2-again"]));
    expect(await route({ ...normal, spo2: 91 })).toContain("red-note");
    expect(await route({ ...normal, spo2: null })).not.toContain("rest");
  });
  it("judges a reading high or low with the patient's own thresholds, and an impossible one as not taken", async () => {
    const copd = virtualWard.patients.find((p) => p.name.startsWith("COPD"))!.input;
    const band = (field: string, v: number, who = patient) => readingBand(engine, ward, `telemetry.${field}`, v, who);
    expect([await band("spo2", 92), await band("spo2", 93), await band("spo2", 95)]).toEqual(["red-low", "amber-low", "normal"]);
    expect(await band("spo2", 90, copd)).toBe("amber-low");
    expect([await band("hr", 44), await band("hr", 80), await band("hr", 130), await band("rr", 28), await band("rr", 22)]).toEqual(["amber-low", "normal", "amber-high", "red-high", "amber-high"]);
    expect(await band("spo2", 970)).toBe("skip");
  });
  it("finds which bands the rule can give, and asks for an arrow only from those", async () => {
    const used = await bandsUsed(engine, ward, patient);
    expect(used["telemetry.spo2"]!.sort()).toEqual(["amber-low", "red-low"]);
    expect(used["telemetry.hr"]).toEqual(expect.arrayContaining(["amber-low", "amber-high"]));
    expect(checkInProblems(example, used)).toEqual([]);
    expect(checkInProblems(relink("spo2", "red-low"), used).map((p) => p.message).join()).toContain('"Red low"');
    // Until it is joined the patient follows Normal, and the rule still raises its alert.
    const loose = relink("spo2", "red-low");
    expect((await walk(loose, { ...normal, spo2: 91 })).map((a) => a.stepId)).toContain("rr");
    expect((await result({ ...normal, spo2: 91 }, loose)).kind).toBe("RED_ALERT");
  });
  it("uses the severity of the arrow taken, on a skip too, but never against the rule", async () => {
    expect((await result(normal, relink("feeling", "same", "spo2", "red"))).outcome).toMatchObject({ kind: "RED_ALERT", action: expect.stringContaining("Same as yesterday") });
    expect(await result({ ...normal, hr: null }, relink("hr", "skip", "thanks", "amber"))).toMatchObject({ kind: "AMBER_ALERT", missing: ["hr"], alerts: [{ label: "Skipped" }] });
    expect((await result({ ...normal, feeling: "yes", spo2: 91 }, relink("feeling", "yes", "spo2", "green"))).kind).toBe("RED_ALERT");
    expect((await result({ ...normal, spo2: 91 }, relink("spo2", "red-low", "red-note", "green"))).kind).toBe("RED_ALERT");
    expect((await result({ ...normal, hr: null }, relink("hr", "skip", "thanks", "green"))).kind).toBe("HOLD");
  });
  it("passes a reading no rule uses to the care team only, and holds nothing for it", async () => {
    const weight: CheckInStep = { id: "w", type: "measure", name: "Weight", text: "Weigh yourself", field: "teamOnly.weight", form: "manual", branch: false, comment: true };
    const c: CheckIn = { ...relink("thanks", "next", "w"), steps: [...example.steps, weight] };
    c.links.push({ from: "w", port: "next", to: "end" }, { from: "w", port: "skip", to: "end" });
    expect(messages(c)).toBe("");
    expect(await result({ ...normal, w: 80 }, c)).toMatchObject({ kind: "GREEN_STABLE", missing: [] });
    expect(await result({ ...normal, w: 8000 }, c)).toMatchObject({ missing: ["w"] });
    expect(messages({ ...c, steps: [...example.steps, { ...weight, branch: true }] })).toContain("cannot branch on thresholds");
  });
  it("gives the rule its readings", async () => {
    expect(await result(normal)).toMatchObject({ kind: "GREEN_STABLE", missing: [], repeated: [], alerts: [] });
    expect((await result({ ...normal, spo2: 91 })).kind).toBe("RED_ALERT");
  });
  it("is never green when a reading is missing", async () => {
    for (const id of ["spo2", "rr", "hr"]) expect(await result({ ...normal, [id]: null })).toMatchObject({ kind: "HOLD", missing: [id] });
  });
  it("lets an answer raise the result but never lower it, and still lists what is missing", async () => {
    const worse = await result({ ...normal, feeling: "no", symptoms: "Tired" });
    expect(worse).toMatchObject({ kind: "AMBER_ALERT", alerts: [{ label: "Worse than yesterday", level: "amber" }] });
    expect(worse.outcome.action).toContain("Worse than yesterday");
    expect((await result({ ...normal, feeling: "no", spo2: 91 })).outcome.action).toContain("Virtual Ward MD");
    expect(await result({ ...normal, feeling: "no", symptoms: "Tired", hr: null })).toMatchObject({ kind: "AMBER_ALERT", missing: ["hr"] });
  });
  it("keeps the most urgent result when a reading is repeated, whichever came first", async () => {
    expect(await result({ ...normal, spo2: 93, "spo2-again": 97 })).toMatchObject({ kind: "AMBER_ALERT", repeated: ["SpO2"] });
    expect(await result({ ...normal, spo2: 93, "spo2-again": 91 })).toMatchObject({ kind: "RED_ALERT" });
    expect(await result({ ...normal, spo2: 93 })).toMatchObject({ kind: "AMBER_ALERT", missing: ["spo2-again"], repeated: [] });
  });
});
