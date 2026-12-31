import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contactsProblem, FALLBACK, laterThanStandard, STANDARD, thresholdProblem, type Contacts } from "../src/index.js";

const signed = JSON.parse(readFileSync(new URL("../../../rules/released/vtx-virtual-ward-ews-v1.0.vtx.json", import.meta.url), "utf8"));
const limits = signed.csoGuardrailEnvelope;

describe("CSO guardrail (US-14, HAZ-VTX-003)", () => {
  it.each([[86, 22, true], [94, 22, true], [85, 22, false], [95, 22, false], [88, 20, true], [88, 26, true], [88, 19, false], [88, 27, false], [88.5, 22, false], [NaN, 22, false]])(
    "SpO2 %s, RR %s: %s", (spo2Red, rrAmber, ok) => expect(thresholdProblem({ spo2Red, rrAmber }, limits) === null).toBe(ok));
  it("shows the same standard thresholds as the signed rule", () => {
    const rows = signed.jdmGraph.nodes.flatMap((n: { content?: { rules?: Record<string, string>[] } }) => n.content?.rules ?? []);
    const base = rows.find((r: Record<string, string>) => r._id === "g3-standard-baseline");
    expect([base["out-eff-spo2"], base["out-eff-rr"]]).toEqual([String(STANDARD.spo2Red), String(STANDARD.rrAmber)]);
  });
  it("notices thresholds that alert later than standard", () => {
    expect([laterThanStandard(STANDARD), laterThanStandard({ spo2Red: 88, rrAmber: 22 }), laterThanStandard({ spo2Red: 94, rrAmber: 23 }), laterThanStandard({ spo2Red: 94, rrAmber: 20 })]).toEqual([false, true, true, false]);
  });
});

describe("contacts", () => {
  const plan = (over: Partial<Contacts>) => contactsProblem({ ...FALLBACK, ...over });
  it("accepts the defaults", () => expect(plan({})).toBeNull());
  it("needs a contact for every tier, a clinician first, and the ward doctor on red", () => {
    expect(plan({ QUALITY_HOLD: [] })).toMatch(/at least one/);
    expect(plan({ AMBER_ALERT: [{ role: "MDT_COORDINATOR", responseSlaMinutes: 30 }] })).toMatch(/clinician/);
    expect(plan({ RED_ALERT: [{ role: "VIRTUAL_HUB_NURSE", responseSlaMinutes: 30 }] })).toMatch(/ward doctor/);
  });
  it("keeps the total inside the signed rule's time limit", () => {
    const red = (a: number, b: number) => plan({ RED_ALERT: [{ role: "VIRTUAL_WARD_MD", responseSlaMinutes: a }, { role: "VIRTUAL_HUB_NURSE", responseSlaMinutes: b }] });
    expect([red(60, 60), red(60, 61), red(4, 30)].map((x) => x === null)).toEqual([true, false, false]);
  });
});
