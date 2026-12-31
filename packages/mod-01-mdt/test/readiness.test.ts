import { describe, expect, it } from "vitest";
import { sleep } from "@vtx/mod-02-pathways";
import { assess, CHECKS, nextLock, promptUrgent, type CheckCode, type Quality, type Results } from "../src/readiness.js";

const have = (values: Partial<Record<CheckCode, number | null>>, quality: Partial<Record<CheckCode, Quality>> = {}): Results =>
  Object.fromEntries(Object.entries(values).map(([code, value]) => [code, { resultId: code, code, value, quality: quality[code as CheckCode] ?? "USABLE", takenOn: "2027-01-04", recordedAtUtc: "2027-01-04T10:00:00Z", recordedBy: "x" }]));
const full = { bmi: 28, ahi: 18, odi: 15, awakeSpo2: 97, ferritin: 100 };

describe("completeness gate (MDT-FR-02, HAZ-VTX-006)", () => {
  it("is ready when every mandatory result is there", () => expect(assess(have(full))).toMatchObject({ ready: true, missing: [] }));
  it("holds a case with nothing recorded", () => expect(assess({})).toMatchObject({ ready: false, missing: ["bmi", "ahi", "odi", "awakeSpo2", "ferritin"] }));
  it.each(Object.keys(full) as CheckCode[])("holds when %s is missing, null, not usable or impossible", (code) => {
    const { [code]: _, ...rest } = full;
    for (const r of [have(rest), have({ ...full, [code]: null }), have(full, { [code]: "LOW_PERFUSION_INDEX" }), have({ ...full, [code]: Number.NaN }), have({ ...full, [code]: 1e9 }), have({ ...full, [code]: -1 })]) {
      expect(assess(r)).toMatchObject({ ready: false, missing: [code] });
    }
  });
  it("accepts a real zero", () => expect(assess(have({ ...full, ahi: 0, odi: 0 })).ready).toBe(true));
  it.each([[29.9, 97, "NOT_NEEDED"], [30, 97, "MISSING"], [28, 94, "MISSING"], [28, 95, "NOT_NEEDED"]])("BMI %s and SpO2 %s: bicarbonate is %s", (bmi, awakeSpo2, state) => {
    const a = assess(have({ ...full, bmi, awakeSpo2 }));
    expect(a.checks.find((c) => c.code === "venousHco3")!.state).toBe(state);
    expect(a.ready).toBe(state === "NOT_NEEDED");
    expect(assess(have({ ...full, bmi, awakeSpo2, venousHco3: 25 })).ready).toBe(true);
  });
  it("prompts for urgent review without changing the gate", () => {
    expect(promptUrgent(have(full))).toBeNull();
    expect(promptUrgent(have({ awakeSpo2: 92 }))).toMatch(/92%/);
    expect(promptUrgent(have({ venousHco3: 27.1 }))).toMatch(/27.1/);
    expect(promptUrgent(have({ awakeSpo2: 80 }, { awakeSpo2: "LOW_PERFUSION_INDEX" }))).toBeNull();
    expect(assess(have({ ...full, awakeSpo2: 92, venousHco3: 30 })).ready).toBe(true);
  });
  it("uses the same possible ranges as the sleep pathway", () => {
    for (const [code, path] of [["bmi", "vitals.bmi"], ["awakeSpo2", "vitals.awakeSpo2"], ["ahi", "diagnostics.ahi"], ["venousHco3", "labs.venousHco3"], ["ferritin", "labs.ferritin"]] as const) {
      const f = sleep.fields.find((x) => x.path === path) as { min?: number; max?: number };
      expect([CHECKS[code].min, CHECKS[code].max], path).toEqual([f.min, f.max]);
    }
  });
});

describe("Tuesday 12:00 UK time", () => {
  it.each([
    ["2027-01-05T09:00:00Z", "2027-01-05T12:00:00.000Z"], ["2027-01-05T11:59:59.999Z", "2027-01-05T12:00:00.000Z"], ["2027-01-05T12:00:00Z", "2027-01-12T12:00:00.000Z"],
    ["2027-03-24T10:00:00Z", "2027-03-30T11:00:00.000Z"], // clocks go forward on 28 March
    ["2027-07-06T11:30:00Z", "2027-07-13T11:00:00.000Z"], ["2027-07-05T23:30:00Z", "2027-07-06T11:00:00.000Z"], // already Tuesday in the UK
    ["2027-10-27T10:00:00Z", "2027-11-02T12:00:00.000Z"], ["2026-12-31T20:00:00Z", "2027-01-05T12:00:00.000Z"],
  ])("after %s the next lock is %s", (now, lock) => expect(nextLock(new Date(now)).toISOString()).toBe(lock));
});
