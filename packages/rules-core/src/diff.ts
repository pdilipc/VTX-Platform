/**
 * Visual diff between the live rule and a candidate (FR-22, US-09).
 *
 * The CSO signs what this shows, so it must never hide a change. Beyond table
 * rows it reports table settings (e.g. passThrough, hit policy), columns, other
 * nodes, connections and stored order. Row order is reported too: with hit
 * policy "first", moving a row changes the result.
 *
 * Invariant (tested exhaustively on both released graphs): if the normalised
 * hashes differ, at least one entry is reported.
 */
import { canonicalJson } from "./canonical.js";
import { normaliseJdmGraph } from "./normalise.js";
import { graphHash, normalisedGraphHash, type JdmGraph } from "./envelope.js";

type Json = Record<string, unknown>;

export interface ValueChange { path: string; label: string; before: unknown; after: unknown }
export type ChangeKind = "added" | "removed" | "changed" | "unchanged";

export interface DiffColumn { id: string; label: string; field: string; side: "input" | "output"; change: ChangeKind }

export interface RowDiff {
  id: string;
  kind: ChangeKind;
  /** The row sits in a different order relative to the rows around it. */
  moved: boolean;
  beforeIndex: number | null;
  afterIndex: number | null;
  before: Json | null;
  after: Json | null;
  changedKeys: string[];
}

export interface DiffSummary { added: number; removed: number; changed: number; moved: number; unchanged: number; otherLogic: number }

export interface TableDiff {
  nodeId: string;
  name: string;
  hitPolicy: string;
  change: ChangeKind;
  columns: DiffColumn[];
  settings: ValueChange[];
  rows: RowDiff[];
}

export interface NodeDiff { nodeId: string; name: string; type: string; change: ChangeKind; details: ValueChange[] }

export interface GraphDiff {
  beforeSha256: string | null;
  afterSha256: string;
  /** Same graph once editor defaults are removed. */
  identical: boolean;
  summary: DiffSummary;
  tables: TableDiff[];
  otherNodes: NodeDiff[];
  graph: ValueChange[];
  /** Canvas positions only. No effect on evaluation. */
  layout: ValueChange[];
}

/** Engine defaults, shown instead of "not set" so a reviewer sees the effective value. */
const SETTING_LABELS: Record<string, [label: string, fallback: unknown]> = {
  passThrough: ["Pass incoming data on to later stages", false],
  hitPolicy: ["Hit policy", "first"],
  executionMode: ["Execution mode", "single"],
  inputField: ["Input field", null],
  outputPath: ["Output path", null],
};

const same = (a: unknown, b: unknown) =>
  a === undefined || b === undefined ? a === b : canonicalJson(a) === canonicalJson(b);
const isObj = (v: unknown): v is Json => v !== null && typeof v === "object" && !Array.isArray(v);

function changes(before: unknown, after: unknown, path: string): ValueChange[] {
  if (same(before, after)) return [];
  if (isObj(before) && isObj(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    return keys.flatMap((k) => changes(before[k], after[k], path ? `${path}.${k}` : k));
  }
  if (Array.isArray(before) && Array.isArray(after) && before.length === after.length) {
    return before.flatMap((b, i) => changes(b, after[i], `${path}[${i}]`));
  }
  return [{ path, label: path, before, after }];
}

/** Pairs items by key. Repeated keys are paired in order, so none is dropped. */
function pair<T>(before: T[], after: T[], key: (t: T) => string): { before: number | null; after: number | null }[] {
  const pool = new Map<string, number[]>();
  before.forEach((b, i) => pool.set(key(b), [...(pool.get(key(b)) ?? []), i]));
  const out: { before: number | null; after: number | null }[] = after.map((a, i) => ({ before: pool.get(key(a))?.shift() ?? null, after: i }));
  for (const rest of pool.values()) for (const i of rest) out.push({ before: i, after: null });
  return out;
}

/** Indexes (into seq) of a longest increasing subsequence: the rows that did not move. */
function stable(seq: number[]): Set<number> {
  const len = seq.map(() => 1);
  const prev = seq.map(() => -1);
  let best = -1;
  seq.forEach((v, i) => {
    for (let j = 0; j < i; j++) if (seq[j]! < v && len[j]! + 1 > len[i]!) { len[i] = len[j]! + 1; prev[i] = j; }
    if (best < 0 || len[i]! > len[best]!) best = i;
  });
  const keep = new Set<number>();
  for (let i = best; i >= 0; i = prev[i]!) keep.add(i);
  return keep;
}

function diffRows(before: Json[], after: Json[]): RowDiff[] {
  let pairs = pair(before, after, (r) => String(r._id ?? canonicalJson(r)));
  // A row whose id changed but whose content did not is the same row.
  const strip = (r: Json) => { const { _id, ...rest } = r; return canonicalJson(rest); };
  for (const p of pairs.filter((x) => x.before === null)) {
    const m = pairs.find((q) => q.after === null && q.before !== null && strip(before[q.before]!) === strip(after[p.after!]!));
    if (m) { p.before = m.before; pairs = pairs.filter((q) => q !== m); }
  }
  const matched = pairs.filter((p) => p.before !== null && p.after !== null);
  const keep = stable(matched.map((p) => p.before!));
  const moved = new Set(matched.filter((_, i) => !keep.has(i)));

  const rows = pairs.map((p): RowDiff => {
    const b = p.before === null ? null : before[p.before]!;
    const a = p.after === null ? null : after[p.after]!;
    const changedKeys = b && a ? [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => !same(b[k], a[k])).sort() : [];
    return {
      id: String((a ?? b)!._id ?? `row-${(p.after ?? p.before)! + 1}`),
      kind: !b ? "added" : !a ? "removed" : changedKeys.length ? "changed" : "unchanged",
      moved: moved.has(p), beforeIndex: p.before, afterIndex: p.after, before: b, after: a, changedKeys,
    };
  });
  // Candidate order, with each removed row placed after the live row that preceded it.
  const live = rows.filter((r) => r.afterIndex !== null);
  for (const r of rows.filter((x) => x.afterIndex === null).sort((x, y) => x.beforeIndex! - y.beforeIndex!)) {
    let at = 0;
    live.forEach((x, i) => { if (x.beforeIndex !== null && x.beforeIndex < r.beforeIndex! && !x.moved) at = i + 1; });
    live.splice(at, 0, r);
  }
  return live;
}

const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);

function diffTable(b: Json | null, a: Json | null): TableDiff {
  const cb = (b?.content ?? {}) as Json;
  const ca = (a?.content ?? {}) as Json;
  const columns: DiffColumn[] = [];
  const settings: ValueChange[] = [];

  for (const side of ["inputs", "outputs"] as const) {
    const lb = list(cb[side]);
    const la = list(ca[side]);
    const pairs = pair(lb, la, (c) => String(c.id));
    for (const p of pairs) {
      const x = p.before === null ? null : lb[p.before]!;
      const y = p.after === null ? null : la[p.after]!;
      const col = (y ?? x)!;
      const label = String(col.name ?? col.field ?? col.id);
      const d = x && y ? changes(x, y, "") : [];
      columns.push({
        id: String(col.id), label, field: String(col.field ?? ""), side: side === "inputs" ? "input" : "output",
        change: !x ? "added" : !y ? "removed" : d.length ? "changed" : "unchanged",
      });
      if (!b || !a) continue;
      if (!x || !y) settings.push({ path: `${side}.${col.id}`, label: `Column "${label}"`, before: x, after: y });
      for (const c of d) settings.push({ ...c, path: `${side}.${col.id}.${c.path}`, label: `Column "${label}": ${c.path}` });
    }
    const order = pairs.filter((p) => p.before !== null && p.after !== null).map((p) => p.before!);
    if (order.some((v, i) => i > 0 && v < order[i - 1]!)) {
      settings.push({ path: side, label: `Order of ${side}`, before: lb.map((c) => c.name ?? c.id), after: la.map((c) => c.name ?? c.id) });
    }
  }
  if (b && a) {
    const rest = (c: Json) => Object.fromEntries(Object.entries(c).filter(([k]) => !["inputs", "outputs", "rules"].includes(k)));
    for (const c of changes(rest(cb), rest(ca), "")) {
      const known = SETTING_LABELS[c.path];
      settings.push(known ? { path: c.path, label: known[0], before: c.before ?? known[1], after: c.after ?? known[1] } : c);
    }
    // The three lists themselves going missing (as opposed to being empty).
    for (const k of ["inputs", "outputs", "rules"]) {
      if ((cb[k] === undefined) !== (ca[k] === undefined)) settings.push({ path: k, label: k, before: cb[k], after: ca[k] });
    }
    settings.push(...nodeFields(b, a));
  }
  const rows = diffRows(list(cb.rules), list(ca.rules));
  const touched = settings.length > 0 || rows.some((r) => r.kind !== "unchanged" || r.moved);
  const n = (a ?? b)!;
  return {
    nodeId: String(n.id), name: String(n.name ?? n.id), hitPolicy: String((a ? ca : cb).hitPolicy ?? "first"),
    change: !b ? "added" : !a ? "removed" : touched ? "changed" : "unchanged", columns, settings, rows,
  };
}

/** Everything on a node other than its content and canvas position. */
function nodeFields(b: Json, a: Json): ValueChange[] {
  const rest = ({ content, position, ...r }: Json) => r;
  return changes(rest(b), rest(a), "").map((c) => ({ ...c, label: `Stage ${c.path}` }));
}

export function diffGraphs(before: JdmGraph | null, after: JdmGraph): GraphDiff {
  const b = before ? (normaliseJdmGraph(before) as unknown as Json) : null;
  const a = normaliseJdmGraph(after) as unknown as Json;
  const nb = list(b?.nodes);
  const na = list(a.nodes);
  const tables: TableDiff[] = [];
  const otherNodes: NodeDiff[] = [];
  const layout: ValueChange[] = [];
  const graph: ValueChange[] = [];

  const nodePairs = pair(nb, na, (n) => String(n.id));
  for (const p of nodePairs) {
    let x = p.before === null ? null : nb[p.before]!;
    let y = p.after === null ? null : na[p.after]!;
    if (x && y) layout.push(...changes(x.position, y.position, "position").map((c) => ({ ...c, label: `${y!.name ?? y!.id}: ${c.path}` })));
    // A stage that changed type is shown as one removed and one added.
    const split = x && y && x.type !== y.type ? [[x, null], [null, y]] as const : [[x, y]] as const;
    for (const [from, to] of split) {
      const n = (to ?? from)!;
      if (n.type === "decisionTableNode") { tables.push(diffTable(from, to)); continue; }
      const details = from && to
        ? [...changes(from.content, to.content, "content"), ...nodeFields(from, to)]
        : (from ?? to)?.content === undefined ? [] : [{ path: "content", label: "content", before: from?.content, after: to?.content }];
      otherNodes.push({
        nodeId: String(n.id), name: String(n.name ?? n.id), type: String(n.type),
        change: !from ? "added" : !to ? "removed" : details.length ? "changed" : "unchanged", details,
      });
    }
  }

  if (b) {
    const names = new Map([...nb, ...na].map((n) => [String(n.id), String(n.name ?? n.id)]));
    const wire = (e: Json | null) => e && `${names.get(String(e.sourceId)) ?? e.sourceId} → ${names.get(String(e.targetId)) ?? e.targetId}`;
    const eb = list(b.edges);
    const ea = list(a.edges);
    const edgePairs = pair(eb, ea, (e) => String(e.id));
    for (const p of edgePairs) {
      const x = p.before === null ? null : eb[p.before]!;
      const y = p.after === null ? null : ea[p.after]!;
      if (x && y && same(x, y)) continue;
      const rewired = wire(x) !== wire(y);
      graph.push({ path: `edges.${(y ?? x)!.id}`, label: "Connection", before: rewired ? wire(x) : x, after: rewired ? wire(y) : y });
    }
    const reordered = (ps: { before: number | null; after: number | null }[]) => {
      const seq = ps.filter((q) => q.before !== null && q.after !== null).map((q) => q.before!);
      return seq.some((v, i) => i > 0 && v < seq[i - 1]!);
    };
    if (reordered(nodePairs)) graph.push({ path: "nodes", label: "Stored order of stages", before: nb.map((n) => n.name ?? n.id), after: na.map((n) => n.name ?? n.id) });
    if (reordered(edgePairs)) graph.push({ path: "edges", label: "Stored order of connections", before: eb.map(wire), after: ea.map(wire) });
    const rest = ({ nodes, edges, ...r }: Json) => r;
    graph.push(...changes(rest(b), rest(a), ""));
    for (const k of ["nodes", "edges"]) if ((b[k] === undefined) !== (a[k] === undefined)) graph.push({ path: k, label: k, before: b[k], after: a[k] });
  }

  const rows = tables.flatMap((t) => t.rows);
  const count = (k: ChangeKind) => rows.filter((r) => r.kind === k).length;
  return {
    beforeSha256: before ? graphHash(before) : null,
    afterSha256: graphHash(after),
    identical: before !== null && normalisedGraphHash(before) === normalisedGraphHash(after),
    summary: {
      added: count("added"), removed: count("removed"), changed: count("changed"), unchanged: count("unchanged"),
      moved: rows.filter((r) => r.moved).length,
      otherLogic: tables.reduce((n, t) => n + t.settings.length, 0) + graph.length
        + otherNodes.reduce((n, o) => n + (o.change === "unchanged" ? 0 : Math.max(1, o.details.length)), 0),
    },
    tables, otherNodes, graph, layout,
  };
}
