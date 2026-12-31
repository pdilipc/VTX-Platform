/**
 * Rules in Excel (MOD-02, session 6). The layout is the one GoRules uses and clinicians already have:
 * one sheet for each table, headings in row 1, one rule in each row, and "Description" last.
 *
 * A clinician must be able to trust that the rule on the screen is the rule in the file. So anything read
 * differently from how it was typed is listed, and anything that cannot be read stops the upload.
 */
import type { JdmGraph } from "@vtx/rules-core";
import type { InputField } from "./types.js";

export type Side = "input" | "output";
export interface Column { id: string; name: string; field: string; [k: string]: unknown }
export interface Table { inputs: Column[]; outputs: Column[]; rules: Record<string, string>[]; [k: string]: unknown }
type GraphNode = JdmGraph["nodes"][number];
export const tableOf = (n: GraphNode | undefined): Table | null => (n?.type === "decisionTableNode" ? (n as unknown as { content: Table }).content : null);
export const tableNodes = (g: JdmGraph) => g.nodes.filter((n) => n.type === "decisionTableNode");

/** Says what is wrong with a cell, or null. The rules engine itself skips a cell it cannot read without any warning. */
export type CellCheck = (text: string, side: Side) => string | null;

export interface Sheet {
  name: string;
  /** `side` comes from the heading's colour in files GoRules or VTX made. */
  headings: { name: string; side: Side | null }[];
  rows: SheetCell[][];
  /** Excel row number of each row. */
  rowNumbers: number[];
}
/** `problem` is set when Excel holds something that cannot be a rule, such as a date. */
export interface SheetCell { text: string; problem?: string }

const plain = (s: string) => s.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/hco3-?/g, "bicarbonate").replace(/[^\p{L}\d]+/gu, " ").replace(/\b(score|live)\b/g, " ").replace(/\s+/g, " ").trim();
const words = (s: string) => new Set(plain(s).split(" ").filter((w) => w && !["the", "and", "score", "weekly"].includes(w)));
/** 0 to 1: how many words two names share. */
const alike = (a: string, b: string) => { const x = words(a), y = words(b); return [...x].filter((w) => y.has(w)).length / Math.max(1, Math.min(x.size, y.size)); };
export const columnLetter = (i: number): string => (i < 26 ? "" : columnLetter(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));

/** The table a sheet most likely belongs to. The file name counts too, because GoRules calls every sheet "decision table". */
export function guessTable(graph: JdmGraph, sheetName: string, fileName: string): string | null {
  const names = [sheetName, fileName.replace(/\.xlsx$/i, "")];
  const best = tableNodes(graph).map((n) => ({ id: n.id as string, score: Math.max(...names.map((x) => alike(x, String(n.name)))) })).sort((a, b) => b.score - a.score);
  return best[0] && best[0].score >= 0.6 && best[0].score > (best[1]?.score ?? 0) ? best[0].id : null;
}

/** Where an Excel column goes. "in"/"out": a column the table has. "field": a new check on something the pathway collects. */
export type Target = { to: "in" | "out"; id: string } | { to: "field"; path: string } | { to: "newInput" } | { to: "newOutput" } | { to: "description" } | { to: "skip" } | null;

export function guessTargets(sheet: Sheet, table: Table | null, fields: InputField[]): Target[] {
  const used = new Set<string>();
  const claim = <T extends { name: string }>(list: T[], key: (x: T) => string, heading: string): T | undefined => {
    const free = list.filter((x) => !used.has(key(x)));
    const found = free.find((x) => x.name === heading) ?? free.find((x) => plain(x.name) === plain(heading));
    if (found) used.add(key(found));
    return found;
  };
  // A column the rule already has comes first, so a downloaded file always goes back where it came from.
  return sheet.headings.map((h, i): Target => {
    if (plain(h.name) === "description") return { to: "description" };
    const side = h.side ?? sideOf(sheet, i);
    const own = side !== "output" && claim(table?.inputs ?? [], (c) => c.id, h.name);
    if (own) { used.add(own.field); return { to: "in", id: own.id }; }
    const out = side !== "input" && claim(table?.outputs ?? [], (c) => c.id, h.name);
    if (out) return { to: "out", id: out.id };
    const field = side !== "output" && claim(fields.map((f) => ({ name: f.label, path: f.path })), (f) => f.path, h.name);
    if (field) return { to: "field", path: field.path };
    // With no table to match, everything is new. Otherwise the author decides.
    return table?.rules.length ? null : side === "output" ? { to: "newOutput" } : { to: "newInput" };
  });
}
/** Without colours: a column of plain words in quotes is an answer, anything else is a check. */
function sideOf(sheet: Sheet, i: number): Side | null {
  const cells = sheet.rows.map((r) => r[i]?.text ?? "").filter(Boolean);
  if (cells.some((c) => /^(<|>|\[|\(|≤|≥|true$|false$|yes$|no$|-?\d)/i.test(c))) return "input";
  return null;
}

export interface Note { cell: string; from: string; to: string }
export interface Mistake { cell: string; text: string; why: string }
export interface Imported {
  table: Table;
  /** Cells read differently from how they were typed. */
  notes: Note[];
  mistakes: Mistake[];
  /** Columns the table has now that the file does not. Their conditions would go. */
  dropped: { name: string; side: Side; usedInRows: number }[];
  added: Column[];
  emptyRows: number[];
}

const RESERVED = /^(true|false|null)$|^not\s|^len\(/;
const PATH = /^[A-Za-z_]\w*(\.\w+)+(\s*[-+*/]\s*[\w.]+)*$/;
/** Turns what a clinician types into what the engine reads. */
export function readCell(raw: string, side: Side, choices: { label: string; value: string }[] = [], check: CellCheck = () => null): string {
  let t = raw.trim().replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/≥|=>/g, ">=").replace(/≤|=</g, "<=");
  if (!t || /^(any|-|–|—)$/i.test(t)) return "";
  if (/^(yes|true)$/i.test(t)) return "true";
  if (/^(no|false)$/i.test(t)) return "false";
  const bare = t.replace(/^"(.*)"$/s, "$1");
  const choice = choices.find((c) => [c.label, c.value].some((x) => x.toLowerCase() === bare.toLowerCase()));
  if (choice) return JSON.stringify(choice.value);
  if (/^(".*"|'.*')$/s.test(t) || /^-?\d+(\.\d+)?$/.test(t) || PATH.test(t) || RESERVED.test(t)) return t;
  // An answer worked out from readings, such as "scores.phq4 >= 9".
  if (side === "output") return /[A-Za-z_]\w*\.\w/.test(t) && /[<>=+*/]|\b(and|or)\b/.test(t) && !check(t, side) ? t : JSON.stringify(bare);
  const range = /^(-?\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)$/i.exec(t);
  if (range) return `[${range[1]}..${range[2]}]`;
  // Words with no comparison in them are text to match, such as a clinic's name.
  return /^\p{L}/u.test(t) && !/[<>=[\]"]|\b(and|or|in)\b/.test(t) ? JSON.stringify(t) : t;
}

const choicesOf = (c: Column) => ((c.outputFieldType as { enum?: { values?: { label: string; value: string }[] } } | undefined)?.enum?.values) ?? [];
const slug = (s: string) => { const w = plain(s).split(" ").filter(Boolean); return w.map((x, i) => (i ? x[0]!.toUpperCase() + x.slice(1) : x)).join("") || "item"; };

/** Builds the table the file describes. Nothing is changed until the author accepts it. */
export function importSheet(sheet: Sheet, table: Table | null, targets: Target[], check: CellCheck): Imported {
  const taken = new Set([...(table?.inputs ?? []), ...(table?.outputs ?? [])].map((c) => c.field));
  const fresh = (prefix: string, name: string) => { let f = `${prefix}.${slug(name)}`; for (let n = 2; taken.has(f); n++) f = `${prefix}.${slug(name)}${n}`; taken.add(f); return f; };
  const added: Column[] = [];
  const make = (c: Column) => { added.push(c); return c; };
  const columns = sheet.headings.map((h, i) => {
    const t = targets[i];
    if (!t || t.to === "skip") return null;
    if (t.to === "description") return { side: "note" as const, column: { id: "_description", name: h.name, field: "" } };
    if (t.to === "in") return { side: "input" as const, column: table!.inputs.find((c) => c.id === t.id)! };
    if (t.to === "out") return { side: "output" as const, column: table!.outputs.find((c) => c.id === t.id)! };
    if (t.to === "field") return { side: "input" as const, column: make({ id: crypto.randomUUID(), name: h.name, field: t.path }) };
    if (t.to === "newInput") return { side: "input" as const, column: make({ id: crypto.randomUUID(), name: h.name, field: fresh("data", h.name) }) };
    return { side: "output" as const, column: make({ id: crypto.randomUUID(), name: h.name, field: fresh("result", h.name), outputFieldType: { type: "string" } }) };
  });
  const existing = columns.map((c) => c && new Set(table?.rules.map((r) => r[c.column.id] ?? "")));
  const notes: Note[] = [], mistakes: Mistake[] = [], emptyRows: number[] = [];
  const rules: Record<string, string>[] = [];
  const old = [...(table?.rules ?? [])];
  sheet.rows.forEach((row, r) => {
    if (row.every((c) => !c.text.trim() && !c.problem)) { emptyRows.push(sheet.rowNumbers[r]!); return; }
    const rule: Record<string, string> = {};
    columns.forEach((c, i) => {
      if (!c) return;
      const cell = `${columnLetter(i)}${sheet.rowNumbers[r]}`;
      const raw = row[i] ?? { text: "" };
      if (raw.problem) { mistakes.push({ cell, text: raw.text, why: raw.problem }); return; }
      if (c.side === "note") { if (raw.text) rule._description = raw.text; return; }
      // What the rule already says stays exactly as it is.
      const text = existing[i]?.has(raw.text) ? raw.text : readCell(raw.text, c.side, choicesOf(c.column), check);
      if (text !== raw.text.trim()) notes.push({ cell, from: raw.text, to: text });
      const why = text ? check(text, c.side) : null;
      if (why) mistakes.push({ cell, text: raw.text, why });
      rule[c.column.id] = text;
    });
    // An unchanged row keeps its id, so the CSO's comparison shows only what really changed.
    const at = old.findIndex((o) => [...Object.keys(o), ...Object.keys(rule)].every((k) => k === "_id" || (o[k] ?? "") === (rule[k] ?? "")));
    rules.push({ _id: at >= 0 ? old.splice(at, 1)[0]!._id ?? crypto.randomUUID() : crypto.randomUUID(), ...rule });
  });
  const kept = (side: Side) => columns.flatMap((c) => (c?.side === side ? [c.column] : []));
  const dropped = (["input", "output"] as const).flatMap((side) => (table?.[side === "input" ? "inputs" : "outputs"] ?? []).filter((c) => !kept(side).includes(c))
    .map((c) => ({ name: c.name, side, usedInRows: table!.rules.filter((x) => x[c.id]?.trim()).length })));
  return {
    notes, mistakes, dropped, added, emptyRows,
    table: { hitPolicy: "first", passThrough: true, ...table, inputs: kept("input"), outputs: kept("output"), rules },
  };
}

/** Puts a table into the graph: over an existing step, or as a new one joined between the last step and the end. */
/** A new step takes the file's name, and so does a table that was still empty. */
export function placeTable(graph: JdmGraph, nodeId: string | null, name: string, table: Table): JdmGraph {
  if (nodeId) return { ...graph, nodes: graph.nodes.map((n) => (n.id === nodeId ? ({ ...n, ...(tableOf(n)?.rules.length ? {} : { name }), content: table } as unknown as GraphNode) : n)) };
  const end = graph.nodes.find((n) => n.type === "outputNode")!;
  const at = (end as { position?: { x: number; y: number } }).position ?? { x: 740, y: 120 };
  const id = crypto.randomUUID();
  return {
    ...graph,
    nodes: [...graph.nodes.map((n) => (n === end ? { ...n, position: { x: at.x + 340, y: at.y } } : n)), { id, type: "decisionTableNode", name, position: at, content: table } as unknown as GraphNode],
    edges: [...graph.edges.map((e) => (e.targetId === end.id ? { ...e, targetId: id } : e)), { id: crypto.randomUUID(), type: "edge", sourceId: id, targetId: end.id }] as JdmGraph["edges"],
  };
}

/** Cells the engine would skip without warning, in any table of the graph. */
export function badCells(graph: JdmGraph, check: CellCheck): { nodeId: string; table: string; row: number; column: string; why: string }[] {
  return tableNodes(graph).flatMap((n) => {
    const t = tableOf(n)!;
    return t.rules.flatMap((r, i) => ([["input", t.inputs], ["output", t.outputs]] as const).flatMap(([side, cols]) => cols.flatMap((c) => {
      const text = r[c.id]?.trim();
      const why = text ? check(text, side) : null;
      return why ? [{ nodeId: n.id as string, table: String(n.name), row: i + 1, column: c.name, why }] : [];
    })));
  });
}

/** The graph in an uploaded JSON file: a plain GoRules file or a .vtx.json release. */
export function graphFromJson(text: string): { graph: JdmGraph; release: string | null } | { problem: string } {
  let x: any;
  try { x = JSON.parse(text); } catch { return { problem: "This file is not valid JSON." }; }
  if (x?.jdmGraph) return { graph: x.jdmGraph, release: typeof x.semanticVersion === "string" ? `${x.ruleId} v${x.semanticVersion}` : null };
  return { graph: x, release: null };
}
