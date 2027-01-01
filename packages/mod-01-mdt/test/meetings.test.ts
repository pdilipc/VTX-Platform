import { expect, it } from "vitest";
import { HUB_FILTERS, handoverOf, shiftAt, type HubFacts } from "../src/hub-model.js";
import { daysLater, decisionsFor, itemState, missingFor, ukInstant, type ItemEvent } from "../src/meeting-model.js";

it("keeps UK clock times when the clocks change", () => {
  expect(ukInstant("2027-01-07", "10:00").toISOString()).toBe("2027-01-07T10:00:00.000Z");
  expect(ukInstant("2027-07-07", "10:00").toISOString()).toBe("2027-07-07T09:00:00.000Z");
  // Clocks go forward on 28 March 2027: a weekly 10:00 meeting stays at 10:00.
  expect(daysLater(new Date("2027-03-25T10:00:00Z"), 7).toISOString()).toBe("2027-04-01T09:00:00.000Z");
});
it("finds the shift at any time of day", () => {
  const at = (t: string) => { const s = shiftAt(new Date(t)); return [s.from.toISOString().slice(5, 16), s.until.toISOString().slice(5, 16)]; };
  expect(at("2027-01-05T07:59:00Z")).toEqual(["01-04T20:00", "01-05T08:00"]);
  expect(at("2027-01-05T08:00:00Z")).toEqual(["01-05T08:00", "01-05T20:00"]);
  expect(at("2027-01-05T20:00:00Z")).toEqual(["01-05T20:00", "01-06T08:00"]);
});
it("adds up an agenda item and says what is missing", () => {
  const at = "2027-01-05T09:00:00.000Z", said = { text: "Q", by: "J", role: "", atUtc: at };
  const listed: ItemEvent = { kind: "LISTED", source: "", evidence: "", needs: ["PHARMACIST", "GP"], questions: [said], inputs: [], prep: [{ text: "Bloods", ready: null }, { text: "Scan", ready: { by: "J", atUtc: at } }], deferredFrom: null };
  const s = (...more: ItemEvent[]) => itemState([listed, ...more].map((event) => ({ event, by: { name: "R" }, atUtc: at })));
  expect(missingFor(s())).toEqual(["Clinical pharmacist", "Verada GP", "Bloods"]);
  const full = s({ kind: "INPUT", need: "PHARMACIST", text: "x", role: "" }, { kind: "READY", index: 0 }, { kind: "QUESTION", text: "Q2", role: "" });
  expect([missingFor(full), full.questions.length]).toEqual([["Verada GP"], 2]);
  expect(missingFor(s())).toHaveLength(3); // adding up changes nothing that is stored
  expect([decisionsFor(true)[0], decisionsFor(false)[0]]).toEqual(["ENDORSE", "AGREE"]);
});
it("sorts patients into the filters and the handover", () => {
  const row = (x: Partial<HubFacts>): HubFacts => ({ level: "NONE", mine: false, overdue: false, accepted: true, last: null, ...x });
  const from = new Date("2027-01-05T08:00:00Z"), last = (atUtc: string, inVtx = true) => ({ atUtc, inVtx });
  const rows = [row({ level: "URGENT", accepted: false }), row({ level: "NO_DATA", mine: true, overdue: true }), row({ last: last("2027-01-05T09:00:00Z") }), row({ last: last("2027-01-05T07:00:00Z") }), row({ last: last("2027-01-05T09:00:00Z", false) })];
  expect(Object.values(HUB_FILTERS).map((f) => rows.filter(f.has).length)).toEqual([2, 1, 1, 1, 0, 1, 3, 5]);
  const h = handoverOf(rows, from);
  expect([h.waiting, h.acted, h.overdue]).toEqual([[rows[0]], [rows[2]], [rows[1]]]);
});
