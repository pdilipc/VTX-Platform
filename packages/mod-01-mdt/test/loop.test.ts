import { expect, it } from "vitest";
import { loopState, news2, stationState, STATION_IDS, type LoopEvent, type Vitals } from "../src/loop-model.js";

import { dueFor } from "../src/loop.js";

const ok: Vitals = { rr: 16, spo2: 97, spo2Scale: 1, oxygen: false, systolic: 120, diastolic: 80, pulse: 70, consciousness: "ALERT", temperature: 37 };
const score = (v: Partial<Vitals>) => news2({ ...ok, ...v }).total;

it("scores NEWS2 at every published boundary", () => {
  expect([8, 9, 11, 12, 20, 21, 24, 25].map((rr) => score({ rr }))).toEqual([3, 1, 1, 0, 0, 2, 2, 3]);
  expect([91, 92, 93, 94, 95, 96].map((spo2) => score({ spo2 }))).toEqual([3, 2, 2, 1, 1, 0]);
  expect([83, 84, 85, 86, 87, 88, 92, 93, 97].map((spo2) => score({ spo2, spo2Scale: 2 }))).toEqual([3, 2, 2, 1, 1, 0, 0, 0, 0]);
  expect([88, 92, 93, 94, 95, 96, 97].map((spo2) => score({ spo2, spo2Scale: 2, oxygen: true }) - 2)).toEqual([0, 0, 1, 1, 2, 2, 3]);
  expect([90, 91, 100, 101, 110, 111, 219, 220].map((systolic) => score({ systolic }))).toEqual([3, 2, 2, 1, 1, 0, 0, 3]);
  expect([40, 41, 50, 51, 90, 91, 110, 111, 130, 131].map((pulse) => score({ pulse }))).toEqual([3, 1, 1, 0, 0, 1, 1, 2, 2, 3]);
  expect([35, 35.1, 36, 36.1, 38, 38.1, 39, 39.1].map((temperature) => score({ temperature }))).toEqual([3, 1, 1, 0, 0, 1, 1, 2]);
  expect([score({ oxygen: true }), score({ consciousness: "CVPU" })]).toEqual([2, 3]);
});
it("gives Arthur the prototype's NEWS2 of 5, medium, and flags a single 3", () => {
  expect(news2({ ...ok, rr: 24, spo2: 94, systolic: 128, pulse: 104, temperature: 38.1 })).toMatchObject({ total: 5, band: "Medium" });
  expect(news2({ ...ok, consciousness: "CVPU" }).band).toBe("Low to medium");
});
it("shows steps that are not needed as skipped, and 999 straight to the acknowledgement", () => {
  const at = (...kinds: object[]) => loopState([{ kind: "SIGNAL", signal: { sinceUtc: "2026-12-06T02:10:00Z" } }, ...kinds].map((event) => ({ event: event as LoopEvent, atUtc: "2026-12-06T08:00:00Z" })));
  const states = (s: ReturnType<typeof at>) => STATION_IDS.map((x) => stationState(s, x)[0]).join("");
  const act = { kind: "DECIDE", decision: "REVIEW" }, asked = { kind: "ASSIGN_CHECK" }, check = { kind: "CHECK" };
  expect(states(at())).toBe("DNTTTTTT");
  expect(states(at(act))).toBe("DDNTTTTT");
  expect(states(at({ kind: "DECIDE", decision: "DISMISS" }))).toBe("DDSSSSSS");
  const noMeds = at(act, asked, check, { kind: "SKIP_BLOODS" }, { kind: "SBAR", admit: false }, { kind: "GP", outcome: "HOSPITAL", newMedicine: false });
  expect([states(noMeds), noMeds.phase]).toEqual(["DDDSDDSN", "ACK"]);
  const red = at(act, asked, check, { kind: "ASSIGN_BLOODS" }, { kind: "RED_FLAG" });
  expect([states(red), red.phase, red.outcome, red.urgent]).toEqual(["DDDSSSSN", "ACK", "HOSPITAL", true]);
});
it("puts the daily review at 11:00 UK time, in winter and in summer", () => {
  expect(dueFor({ hours: 12, at: 11 }, new Date("2027-01-01T10:17:00Z"))).toBe("2027-01-02T11:00:00.000Z");
  expect(dueFor({ hours: 12, at: 11 }, new Date("2027-07-01T10:17:00Z"))).toBe("2027-07-02T10:00:00.000Z");
  expect(dueFor({ hours: 48 }, new Date("2027-01-01T10:17:00Z"))).toBe("2027-01-03T10:17:00.000Z");
});
