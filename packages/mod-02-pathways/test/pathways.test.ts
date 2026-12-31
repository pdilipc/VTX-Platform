import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ZenEngine } from "@gorules/zen-engine";
import { graphHash, type JdmGraph, type VtxRuleEnvelope } from "@vtx/rules-core";
import { runPathway, runSafetyCases, setPath, sleep, virtualWard, type Json, type PathwayDefinition } from "../src/index.js";

const read = <T>(rel: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../../rules/${rel}`, import.meta.url)), "utf8")) as T;
const engine = new ZenEngine();
const candidate = {
  "virtual-ward": read<JdmGraph>("drafts/vtx-virtual-ward-ews-v1.0.1-candidate.jdm.json"),
  sleep: read<JdmGraph>("drafts/vtx-sleep-pathway-v2.9.2-candidate.jdm.json"),
};
const signed = {
  "virtual-ward": read<VtxRuleEnvelope>("released/vtx-virtual-ward-ews-v1.0.vtx.json").jdmGraph,
  sleep: read<VtxRuleEnvelope>("released/vtx-sleep-pathway-v2.9.1.vtx.json").jdmGraph,
};
const failing = async (p: PathwayDefinition, g: JdmGraph) =>
  (await runSafetyCases(engine, p, g)).rows.filter((r) => !r.passed).map((r) => r.id);

describe("safety cases on the candidate graphs", () => {
  // These are gaps in the rules, not in the code. Remove an id here only when a corrected rule covers it.
  it("Virtual Ward fails only on the known gap: no row for a low respiratory rate", async () => {
    expect(await failing(virtualWard, candidate["virtual-ward"])).toEqual(["VW-14"]);
  });
  it("Sleep fails only on the known gaps and the CPAP contradiction", async () => {
    expect(await failing(sleep, candidate.sleep)).toEqual(["SLP-15", "SLP-16", "SLP-17", "SLP-18", "SLP-19", "SLP-20"]);
  });
});

describe("safety cases catch defect S1 in the signed graphs", () => {
  it("Virtual Ward v1.0", async () => {
    expect(await failing(virtualWard, signed["virtual-ward"])).toEqual(expect.arrayContaining(["VW-01", "VW-02", "VW-08", "VW-12"]));
  });
  it("Sleep v2.9.1", async () => {
    expect(await failing(sleep, signed.sleep)).toEqual(expect.arrayContaining(["SLP-01", "SLP-04", "SLP-05"]));
  });
});

describe("data-quality gate (F1, HAZ-VTX-006)", () => {
  const vw = (input: Json) => runPathway(engine, virtualWard, candidate["virtual-ward"], input);
  const normal = virtualWard.patients[0]!.input;
  const sleepPatient = sleep.patients[0]!.input;
  const slp = (input: Json) => runPathway(engine, sleep, candidate.sleep, input);

  for (const f of virtualWard.fields.filter((x) => x.path.startsWith("telemetry."))) {
    for (const bad of [null, undefined, "", -1, NaN, "97"]) {
      it(`${f.label} = ${JSON.stringify(bad) ?? "undefined"} is never green`, async () => {
        expect((await vw(setPath(normal, f.path, bad))).outcome.kind).toBe("HOLD");
      });
    }
  }
  it("an empty input holds on both pathways", async () => {
    expect((await vw({})).outcome.kind).toBe("HOLD");
    expect((await slp({})).outcome.kind).toBe("HOLD");
  });
  it("a gap never hides an urgent result", async () => {
    const r = await vw(setPath(setPath(normal, "telemetry.spo2", 85), "telemetry.hr", null));
    expect(r.outcome.kind).toBe("RED_ALERT");
    expect(r.outcome.cautions.join()).toContain("Heart rate");
    expect((await slp(setPath(setPath(sleepPatient, "vitals.awakeSpo2", 88), "scores.isi", null))).outcome.kind).toBe("TRACK_URGENT");
  });
  for (const f of sleep.fields.filter((x) => x.path !== "labs.venousHco3")) {
    it(`Sleep without ${f.label} does not get a routine track`, async () => {
      expect(["HOLD", "TRACK_URGENT"]).toContain((await slp(setPath(sleepPatient, f.path, null))).outcome.kind);
    });
  }
  it("severe OSA with bicarbonate still needed is held, not sent to CPAP", async () => {
    const i = setPath(setPath(setPath(sleepPatient, "vitals.bmi", 36), "labs.venousHco3", null), "diagnostics.ahi", 40);
    expect((await slp(i)).outcome.kind).toBe("HOLD");
  });
  it("under-16s are not given a track, unless they need urgent care", async () => {
    const child = setPath(sleepPatient, "patient.age", 12);
    expect((await slp(child)).outcome.kind).toBe("NOT_ELIGIBLE");
    expect((await slp(setPath(child, "vitals.awakeSpo2", 88))).outcome.kind).toBe("TRACK_URGENT");
  });
});

describe("patient escalation plan (FR-36, US-14)", () => {
  const spo2 = async (v: number) => (await runPathway(engine, virtualWard, candidate["virtual-ward"], {
    telemetry: { spo2: 97, rr: 16, hr: 80 }, patient: { hasCustomThresholds: true, customThresholds: { spo2Red: v, rrAmber: 22 } },
  })).ruleOutput;
  it.each([[85, true], [86, false], [94, false], [95, true]])("SpO2 red %i blocked: %s", async (v, blocked) => {
    const r = await spo2(v);
    expect(r.governance.overrideBlocked).toBe(blocked);
    expect(r.effective.spo2Red).toBe(blocked ? 92 : v);
  });
});

describe("simulator evidence", () => {
  it("is tied to the exact graph and is reproducible", async () => {
    const g = candidate["virtual-ward"];
    const [a, b] = [await runSafetyCases(engine, virtualWard, g), await runSafetyCases(engine, virtualWard, g)];
    expect(a.jdmGraphSha256).toBe(graphHash(g));
    expect(a.simulatorReportHash).toBe(b.simulatorReportHash);
    const edited = structuredClone(g);
    (edited.nodes[2] as any).content.rules[1]["in-rr"] = ">= 40";
    const e = await runSafetyCases(engine, virtualWard, edited);
    expect(e.rows.find((r) => r.id === "VW-02")!.passed).toBe(false);
    expect(e.simulatorReportHash).not.toBe(a.simulatorReportHash);
  });
});

it("reports which rows matched", async () => {
  const r = await runPathway(engine, virtualWard, candidate["virtual-ward"], virtualWard.patients[1]!.input);
  expect(r.matched.map((m) => [m.ruleId, m.rowNumber])).toEqual([["g3-standard-baseline", 3], ["ews1-red-spo2", 1]]);
});
