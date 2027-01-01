import { expect, it } from "vitest";
import { cautions, rehabState, sessionState, type RehabEvent, type RehabSetup } from "../src/rehab-model.js";

const at = (h: number) => new Date(Date.UTC(2027, 0, 4, h)).toISOString();
const setup = { criteria: ["a", "b"], sessions: [{ atUtc: at(14), what: "recoveriX", who: "", kind: "DEVICE" }, { atUtc: at(38), what: "PT", who: "", kind: "THERAPY" }] } as unknown as RehabSetup;
const after = (...acts: RehabEvent[]) => rehabState([{ kind: "OPENED", setup, pathway: "neurorehab", why: "" } as RehabEvent, ...acts].map((event, i) => ({ event, atUtc: at(9 + i) })));
const words = (...acts: RehabEvent[]) => { const s = after(...acts); return setup.sessions.map((x) => sessionState(x, s, setup.sessions, new Date(at(12))).text); };
const decide = (decision: "PAUSE" | "MODIFY" | "GO"): RehabEvent => ({ kind: "DECIDE", decision, note: "x" }), confirm: RehabEvent = { kind: "CONFIRM", confirmed: [], note: "" };
const ready = (decision: "MODIFY" | "DEFER"): RehabEvent => ({ kind: "READINESS", temperature: 37, fatigue: 4, systolic: 130, diastolic: 80, confirmed: [], decision, note: "" });

it("says what happens to each session after every decision", () => {
  expect(words()).toEqual(["On hold until the lead decides", "On hold until the lead decides"]);
  expect(words(decide("PAUSE"))).toEqual(["Paused", "Paused"]);
  expect(words(decide("GO"))).toEqual(["Go ahead", "Go ahead"]);
  expect(words(decide("MODIFY"), confirm, ready("MODIFY"), { kind: "REPORT", minutes: 30, accuracy: 82, note: "" })).toEqual(["Done", "Go ahead, light"]);
  expect(words(decide("MODIFY"), confirm, ready("DEFER"))).toEqual(["Deferred", "Go ahead, light"]);
});
it("asks the lead again only when every restart criterion is met", () => {
  expect(after(decide("PAUSE"), confirm, { kind: "RESTART", met: ["a"], note: "" }).phase).toBe("RESTART");
  expect(after(decide("PAUSE"), confirm, { kind: "RESTART", met: ["a", "b"], note: "" }).phase).toBe("DECIDE");
});
it("warns at the prototype's limits and not below them", () => {
  const ok = { temperature: 37.7, fatigue: 6, systolic: 179, diastolic: 99 };
  expect(cautions(ok)).toEqual([]);
  expect([{ temperature: 37.8 }, { fatigue: 7 }, { systolic: 180 }, { diastolic: 110 }].map((x) => cautions({ ...ok, ...x }).length)).toEqual([1, 1, 1, 1]);
  expect(cautions({ ...ok, diastolic: 110 })[0]).toContain("defers");
});
