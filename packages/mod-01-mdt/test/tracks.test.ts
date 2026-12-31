import { describe, expect, it } from "vitest";
import { findInputProblems, sleep } from "@vtx/mod-02-pathways";
import { answersProblem, ASSESSMENT_FIELDS, RULE_RESULTS, toInput, trackOf, type Answers } from "../src/tracks.js";
import type { CheckCode, Results } from "../src/readiness.js";

const answers = Object.fromEntries(ASSESSMENT_FIELDS.map((f) => [f.path, f.kind === "number" ? f.min : f.kind === "boolean" ? false : f.options[0]!])) as Answers;
const results = Object.fromEntries((["bmi", "awakeSpo2", "ahi", "venousHco3", "ferritin"] as CheckCode[]).map((code) => [code, { resultId: code, code, value: 50, quality: "USABLE", takenOn: "2027-01-04", recordedAtUtc: "", recordedBy: "" }])) as Results;

describe("what the sleep rule is given (MDT-FR-03)", () => {
  it("covers every field the rule reads, once", () => {
    expect(ASSESSMENT_FIELDS.length + RULE_RESULTS.length).toBe(sleep.fields.length);
    expect(findInputProblems(sleep.fields, toInput(answers, results))).toEqual([]);
  });
  it("passes unknown answers and unusable results on as missing, never as normal (HAZ-VTX-006)", () => {
    const input = toInput({ ...answers, "scores.phq4": null }, { ...results, awakeSpo2: { ...results.awakeSpo2!, quality: "LOW_PERFUSION_INDEX" } });
    expect(findInputProblems(sleep.fields, input).map((p) => [p.path, p.reason])).toEqual([["scores.phq4", "missing"], ["vitals.awakeSpo2", "missing"]]);
  });
  it("wants every question answered or marked not known, and refuses impossible answers", () => {
    expect(answersProblem(answers)).toBeNull();
    expect(answersProblem({ ...answers, "scores.ess": null })).toBeNull();
    const { "scores.ess": _, ...rest } = answers;
    expect(answersProblem(rest)).toMatch(/ESS/);
    expect(answersProblem({ ...answers, "scores.ess": 25 })).toMatch(/Not possible: ESS/);
    expect(answersProblem({ ...answers, "vitals.bmi": 28 })).toMatch(/Unknown/);
  });
  it.each([["Track 1: Urgent", 1], ["Track 2: COMISA (Stabilise 1st)", 2], ["Track 4: Non-OSA", 4], ["Urgent review", null], ["Hold for review", null], ["Track 12", null]])("%s is track %s", (label, n) => expect(trackOf(label)).toBe(n));
});
