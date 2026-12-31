/** Reads and writes .xlsx files. The library is large, so it loads only when a file is used. */
import type { JdmGraph } from "@vtx/rules-core";
import { tableNodes, tableOf, type Sheet, type SheetCell } from "./spreadsheet.js";

const load = async () => { const m = await import("exceljs"); return ((m as unknown as { default?: typeof m }).default ?? m).Workbook; };
/** Heading colours GoRules uses, so files work in both. */
const COLOUR = { input: "5e6476", output: "63546c" };
export const MAX_FILE_BYTES = 2_000_000;
const MAX = { sheets: 20, rows: 500, columns: 60 };

function cellOf(v: unknown): SheetCell {
  if (v === null || v === undefined) return { text: "" };
  if (v instanceof Date) return { text: v.toISOString().slice(0, 10), problem: "Excel has turned this into a date. Format the cell as Text and type it again." };
  if (typeof v === "object") {
    const o = v as { richText?: { text: string }[]; formula?: string; sharedFormula?: string; error?: string; text?: unknown };
    if (o.richText) return { text: o.richText.map((r) => r.text).join("") };
    if (o.formula !== undefined || o.sharedFormula !== undefined) return { text: `=${o.formula ?? o.sharedFormula}`, problem: "This is an Excel formula. Paste its value instead." };
    if (o.error) return { text: o.error, problem: "Excel shows an error in this cell." };
    if (o.text !== undefined) return cellOf(o.text);
    return { text: "", problem: "This cell cannot be read." };
  }
  return { text: String(v) };
}

export async function readWorkbook(data: ArrayBuffer): Promise<{ sheets: Sheet[] } | { problem: string }> {
  if (data.byteLength > MAX_FILE_BYTES) return { problem: "This file is over 2 MB, which is too big for a rule table." };
  const book = new (await load())();
  try { await book.xlsx.load(data as never); } catch { return { problem: "This is not an Excel .xlsx file. An older .xls file needs saving as .xlsx first." }; }
  const sheets: Sheet[] = [];
  let problem: string | null = null;
  book.eachSheet((ws) => {
    if (problem || ws.state !== "visible" || !ws.actualRowCount) return;
    if (ws.rowCount > MAX.rows || ws.columnCount > MAX.columns) { problem = `The sheet "${ws.name}" is too big. A table can have ${MAX.rows} rows and ${MAX.columns} columns.`; return; }
    if (ws.model.merges?.length) { problem = `The sheet "${ws.name}" has merged cells. Unmerge them, so every rule has its own row.`; return; }
    const headings: Sheet["headings"] = [];
    for (let i = 1; i <= ws.columnCount; i++) {
      const c = ws.getRow(1).getCell(i);
      const colour = (c.fill as { fgColor?: { argb?: string } } | undefined)?.fgColor?.argb?.toLowerCase().slice(-6);
      headings.push({ name: cellOf(c.value).text.trim(), side: colour === COLOUR.input ? "input" : colour === COLOUR.output ? "output" : null });
    }
    while (headings.length && !headings.at(-1)!.name) headings.pop();
    const names = headings.map((h) => h.name.toLowerCase());
    if (!names.length || names.some((n) => !n)) { problem = `The sheet "${ws.name}" needs a heading in row 1 of every column.`; return; }
    if (new Set(names).size < names.length) { problem = `The sheet "${ws.name}" has two columns with the same heading.`; return; }
    const rows: SheetCell[][] = [], rowNumbers: number[] = [];
    for (let r = 2; r <= ws.rowCount; r++) { rows.push(headings.map((_, i) => cellOf(ws.getRow(r).getCell(i + 1).value))); rowNumbers.push(r); }
    sheets.push({ name: ws.name, headings, rows, rowNumbers });
  });
  if (problem) return { problem };
  if (!sheets.length) return { problem: "This workbook has no table in it." };
  return sheets.length > MAX.sheets ? { problem: `A workbook can have ${MAX.sheets} sheets at most.` } : { sheets };
}

/** One sheet for each table, in the same layout as GoRules. */
export async function writeWorkbook(graph: JdmGraph): Promise<ArrayBuffer> {
  const book = new (await load())();
  for (const n of tableNodes(graph)) {
    const t = tableOf(n)!;
    // Excel allows 31 characters and not these ones.
    const base = String(n.name).replace(/[*?:\\/[\]]/g, "").replace(/\s+/g, " ").replace(/^'+|'+$/g, "").trim().slice(0, 28) || "Table";
    let name = base;
    for (let i = 2; book.getWorksheet(name); i++) name = `${base} ${i}`;
    const ws = book.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    const columns = [...t.inputs.map((c) => ({ c, side: "input" as const })), ...t.outputs.map((c) => ({ c, side: "output" as const }))];
    ws.addRow([...columns.map(({ c }) => c.name), "Description"]).eachCell((cell, i) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${COLOUR[columns[i - 1]?.side ?? "output"]}` } };
    });
    for (const r of t.rules) ws.addRow([...columns.map(({ c }) => r[c.id] ?? ""), r._description ?? ""]);
    ws.columns.forEach((col, i) => {
      col.width = Math.min(60, Math.max(15, columns[i]?.c.name.length ?? 0, ...t.rules.map((r) => (r[columns[i]?.c.id ?? "_description"] ?? "").length)));
      // Text format stops Excel turning 5-10 into a date.
      col.numFmt = "@";
    });
  }
  return (await book.xlsx.writeBuffer()) as unknown as ArrayBuffer;
}
