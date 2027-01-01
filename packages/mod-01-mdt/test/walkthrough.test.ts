import { expect, it } from "vitest";
import { FLOWS, flowSteps, nextFlow, storyLength, storyTime, type Flow, type Walk } from "../src/walkthrough.js";

it("gives every workflow of the prototype its own steps, with a story time for each", () => {
  const n = (f: Flow, w: Walk) => flowSteps(f, w);
  expect([n("ALERT", "WARD").length, n("ALERT", "HOSPITAL").length, n("ALERT", "DISMISSED")]).toEqual([9, 7, [1]]);
  expect([n("REHAB", "WARD"), n("REHAB", "MODIFIED")]).toEqual([[10, 11], [10, 11, 12, 13]]);
  // The ward episode starts at the admission note and leaves the rehab decision to its own workflow.
  expect(n("WARD", "WARD")).toEqual([6, 7, 8, 9, 12, 13, 14, 15, 16]);
  for (const f of Object.keys(FLOWS) as Flow[]) for (const w of Object.keys(FLOWS[f].scenarios) as Walk[]) for (const s of n(f, w)) expect(storyTime(w, s), `${f} ${w} ${s}`).toMatch(/\d\d:\d\d$/);
  expect(storyLength("WARD")).toBe("9 h 35 min");
});

it("offers the next workflow on the same example, as the prototype does", () => {
  expect([nextFlow("ALERT", "WARD"), nextFlow("ALERT", "PAUSED"), nextFlow("REHAB", "WARD")]).toEqual(["WARD", "REHAB", "WARD"]);
  expect([nextFlow("ALERT", "HOSPITAL"), nextFlow("ALERT", "DISMISSED"), nextFlow("REHAB", "MODIFIED"), nextFlow("WARD", "WARD")]).toEqual([null, null, null, null]);
});
