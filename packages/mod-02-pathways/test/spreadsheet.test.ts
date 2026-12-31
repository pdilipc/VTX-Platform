import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { normalisedGraphHash, type JdmGraph } from "@vtx/rules-core";
import {
  badCells, graphFromJson, graphProblem, guessTable, guessTargets, importSheet, placeTable, readCell, readWorkbook, sleep, tableOf, unconnectedSteps, writeWorkbook,
  type CellCheck, type Sheet, type Table,
} from "../src/index.js";

const file = (f: string) => readFileSync(fileURLToPath(new URL(f, import.meta.url)));
const rule = (f: string) => JSON.parse(file(`../../../rules/drafts/${f}`).toString()) as JdmGraph;
const candidate = rule("vtx-sleep-pathway-v2.9.2-candidate.jdm.json");
const ward = rule("vtx-virtual-ward-ews-v1.0.1-candidate.jdm.json");
/** Stands in for the editor's own checker, which the portal uses. */
const check: CellCheck = (t) => (/^>>|about/.test(t) ? "not understood" : null);
const bytes = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const open = async (data: ArrayBuffer) => { const r = await readWorkbook(data); if ("problem" in r) throw new Error(r.problem); return r.sheets; };
const example = async (f: string) => (await open(bytes(file(`files/${f}`))))[0]!;
const STAGE3 = "Stage 3_ Virtual MDT  4-Track Split.xlsx", STAGE5 = "Stage 5_ Origin-Matched Exit.xlsx";
const node = (g: JdmGraph, id: string) => tableOf(g.nodes.find((n) => n.id === id))!;

describe("Vidhya's example files", () => {
  it("go to the right table, and say which conditions the file would remove", async () => {
    const s = await example(STAGE3);
    expect(guessTable(candidate, s.name, STAGE3)).toBe("node-stage3-mdt-split");
    const table = node(candidate, "node-stage3-mdt-split");
    const targets = guessTargets(s, table, sleep.fields);
    const byName = Object.fromEntries(s.headings.map((h, i) => [h.name, targets[i]]));
    expect(byName["AHI (events/hr)"]).toMatchObject({ to: "in" });
    expect(byName["PHQ-4 Score"]).toEqual({ to: "field", path: "scores.phq4" });
    expect(byName["RBD1Q / IH Flag"]).toBeNull();
    expect(byName["Assigned Track"]).toMatchObject({ to: "out" });
    const r = importSheet(s, table, targets, check);
    expect(r.dropped.filter((d) => d.side === "input").map((d) => d.name)).toContain("OHS Escalation");
    expect(r.table.rules).toHaveLength(6);
    expect(r.mistakes).toEqual([]);
  });
  it("skips the empty last row of Stage 5, which would otherwise match every patient", async () => {
    const s = await example(STAGE5);
    expect(guessTable(candidate, s.name, STAGE5)).toBe("node-stage5-exit");
    const table = node(candidate, "node-stage5-exit");
    const r = importSheet(s, table, guessTargets(s, table, sleep.fields), check);
    expect(r).toMatchObject({ emptyRows: [5], notes: [] });
    expect(r.table.rules).toHaveLength(3);
  });
  it("can start a new pathway: every column becomes a check or a result", async () => {
    const s = await example(STAGE3);
    const targets = guessTargets(s, null, []);
    expect(targets.map((t) => t?.to)).toEqual(["newInput", "newInput", "newInput", "newInput", "newInput", "newInput", "newOutput", "newOutput", "newOutput", "description"]);
    expect(importSheet(s, null, targets, check).table.outputs.map((o) => o.field)).toEqual(["result.assignedTrack", "result.primaryIntervention", "result.specialistLayer1Plan"]);
  });
});

describe("Excel download", () => {
  it.each([["Sleep", candidate], ["Virtual Ward", ward]])("%s comes back exactly the same", async (_n, graph) => {
    let g = graph;
    for (const s of await open(await writeWorkbook(graph))) {
      const id = guessTable(graph, s.name, "download.xlsx")!;
      const table = node(graph, id);
      const r = importSheet(s, table, guessTargets(s, table, []), check);
      expect(r).toMatchObject({ mistakes: [], notes: [], dropped: [], added: [] });
      g = placeTable(g, id, "", r.table);
    }
    expect(normalisedGraphHash(g)).toBe(normalisedGraphHash(graph));
  });
});

describe("what a clinician types", () => {
  it.each([
    ["≥ 30", "input", ">= 30"], ["5 - 29.9", "input", "[5..29.9]"], ["5 to 30", "input", "[5..30]"], ["Yes", "input", "true"], ["any", "input", ""], ["30", "input", "30"],
    ["< 45, > 120", "input", "< 45, > 120"], ["<= effective.spo2Red + 2", "input", "<= effective.spo2Red + 2"], ["Ch 1: gp.verada.clinic", "input", '"Ch 1: gp.verada.clinic"'],
    ["Call the ward", "output", '"Call the ward"'], ["“Track 1”", "output", '"Track 1"'], ["patient.customThresholds.rrAmber", "output", "patient.customThresholds.rrAmber"],
  ] as const)("%s", (typed, side, read) => { expect(readCell(typed, side)).toBe(read); });
  it("uses the names in a choice column", () => { expect(readCell("red alert", "output", [{ label: "Red alert", value: "RED_ALERT" }])).toBe('"RED_ALERT"'); });

  const sheet = (rows: Sheet["rows"]): Sheet => ({ name: "s", headings: [{ name: "Weight", side: "input" }, { name: "Alert", side: "output" }], rows, rowNumbers: rows.map((_, i) => i + 2) });
  it("lists every change it made and refuses what it cannot read", () => {
    const s = sheet([[{ text: "≥ 90" }, { text: "Red" }], [{ text: "about 80" }, { text: '"Amber"' }]]);
    const r = importSheet(s, null, guessTargets(s, null, []), check);
    expect(r.notes).toEqual([{ cell: "A2", from: "≥ 90", to: ">= 90" }, { cell: "B2", from: "Red", to: '"Red"' }, { cell: "A3", from: "about 80", to: '"about 80"' }]);
    expect(r.mistakes).toMatchObject([{ cell: "A3" }]);
  });
  it("refuses dates, formulas, merged cells, repeated headings and other files", async () => {
    const { Workbook } = createRequire(import.meta.url)("exceljs");
    const make = async (fill: (ws: any) => void) => { const b = new Workbook(); fill(b.addWorksheet("s")); return (await b.xlsx.writeBuffer()) as ArrayBuffer; };
    const [s] = await open(await make((ws) => { ws.addRow(["Weight", "Alert"]); ws.addRow([new Date("2026-10-05"), { formula: "1+1", result: 2 }]); }));
    expect(importSheet(s!, null, guessTargets(s!, null, []), check).mistakes.map((m) => m.cell)).toEqual(["A2", "B2"]);
    const why = async (d: ArrayBuffer) => (await readWorkbook(d) as { problem: string }).problem;
    expect(await why(await make((ws) => { ws.addRow(["Weight", "weight"]); }))).toContain("same heading");
    expect(await why(await make((ws) => { ws.addRow(["Weight", "Alert"]); ws.addRow([1, 2]); ws.mergeCells("A2:A3"); }))).toContain("merged");
    expect(await why(bytes(Buffer.from("not excel")))).toContain("not an Excel");
  });
});

describe("placing and checking", () => {
  it("joins a new table before the end", () => {
    const g = placeTable(ward, null, "New step", { inputs: [], outputs: [], rules: [] } as Table);
    expect(unconnectedSteps(g)).toEqual([]);
    expect(graphProblem(g)).toBeNull();
  });
  it("finds a cell the engine would skip", () => {
    const g = structuredClone(ward);
    node(g, "node-ews-ladder").rules[0]!["in-spo2"] = ">> 92";
    expect(badCells(ward, check)).toEqual([]);
    expect(badCells(g, check)).toMatchObject([{ row: 1, column: "Live SpO2 (%)" }]);
  });
  it("reads a plain file and a signed release", () => {
    const signed = file("../../../rules/released/vtx-sleep-pathway-v2.9.1.vtx.json").toString();
    expect(graphFromJson(signed)).toMatchObject({ release: "VCL-RULE-SLEEP-002A v2.9.1" });
    expect(graphFromJson(JSON.stringify(ward))).toEqual({ graph: ward, release: null });
    expect(graphFromJson("{")).toHaveProperty("problem");
  });
});
