import { Fragment } from "react";
import type { DiffColumn, GraphDiff, RowDiff, TableDiff, ValueChange } from "@vtx/rules-core";
import { Card, Chip, type Tone } from "../ui";

const show = (v: unknown): string => {
  if (v === undefined || v === null) return "not set";
  if (v === true) return "on";
  if (v === false) return "off";
  return typeof v === "string" ? v : JSON.stringify(v);
};
/** Outputs are stored as quoted text ("RED_ALERT"); a blank condition matches anything. */
function cell(row: Record<string, unknown>, c: Pick<DiffColumn, "id" | "side">): string {
  const raw = row[c.id];
  if (raw === undefined || raw === null || raw === "") return c.side === "input" ? "any" : "no output";
  const s = show(raw);
  const quoted = /^"([^"\\]*)"$/.exec(s);
  if (quoted) return quoted[1]!;
  return c.side === "input" ? s.replaceAll(">=", "≥").replaceAll("<=", "≤").replace(/([≥≤<>]) /g, "$1\u00a0") : s;
}

const marks: Record<string, [string, Tone]> = { added: ["+ Added", "ok"], removed: ["− Removed", "bad"], unchanged: ["= Unchanged", "plain"], before: ["− Before", "bad"], after: ["+ After", "ok"] };

function Changes({ items }: { items: ValueChange[] }) {
  return (
    <ul className="space-y-2">
      {items.map((c, i) => (
        <li key={i} className="rounded-lg border border-warn/30 bg-warn-bg p-3 text-sm">
          <b>{c.label}</b>
          <div className="mt-1 break-words"><del className="text-bad">{show(c.before)}</del> <span aria-hidden>→</span><span className="sr-only"> changed to </span> <ins className="font-medium text-ok no-underline">{show(c.after)}</ins></div>
        </li>
      ))}
    </ul>
  );
}

function Line({ row, data, mark, columns }: { row: RowDiff; data: Record<string, unknown>; mark: string; columns: DiffColumn[] }) {
  const [label, tone] = marks[mark]!;
  const gone = mark === "removed" || mark === "before";
  const bg = tone === "ok" ? "bg-ok-bg" : tone === "bad" ? "bg-bad-bg" : "";
  return (
    <tr className={`border-t border-line align-top ${bg}`}>
      <td className="p-2.5"><Chip tone={tone}>{label}</Chip>
        {row.moved && mark !== "before" && <div className="mt-1"><Chip tone="warn">Moved: row {row.beforeIndex! + 1} to {row.afterIndex! + 1}</Chip></div>}</td>
      {columns.map((c) => {
        const touched = row.changedKeys.includes(c.id);
        const text = cell(data, c);
        return <td key={c.id} className={`p-2.5 break-words ${touched ? "font-bold underline decoration-2 underline-offset-4" : ""} ${text === "any" ? "text-soft" : ""}`}>{gone && (touched || mark === "removed") ? <del>{text}</del> : text}</td>;
      })}
    </tr>
  );
}

function Table({ t }: { t: TableDiff }) {
  const known = new Set(["_id", ...t.columns.map((c) => c.id)]);
  // Changes to a row that have no column (its id, or a stray value) are still listed.
  const extra = t.rows.flatMap((r) => r.changedKeys.filter((k) => !known.has(k) || k === "_id")
    .map((k): ValueChange => ({ path: k, label: `Row ${(r.afterIndex ?? 0) + 1}: ${k}`, before: r.before?.[k], after: r.after?.[k] })));
  return (
    <div className="space-y-3">
      {t.settings.length + extra.length > 0 && <Changes items={[...t.settings, ...extra]} />}
      <div className="overflow-x-auto rounded-lg border border-line" tabIndex={0} role="region" aria-label={`${t.name} rows`}>
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-plum-25 text-xs text-soft"><tr><th className="p-2.5">Diff</th>
            {t.columns.map((c) => <th key={c.id} className="p-2.5 font-medium" title={c.field}>{c.side === "input" ? "If " : "Then "}<span className="text-ink">{c.label}</span></th>)}</tr></thead>
          <tbody>
            {t.rows.map((r, i) => (
              <Fragment key={i}>
                {r.kind === "changed"
                  ? <><Line row={r} data={r.before!} mark="before" columns={t.columns} /><Line row={r} data={r.after!} mark="after" columns={t.columns} /></>
                  : <Line row={r} data={(r.after ?? r.before)!} mark={r.kind} columns={t.columns} />}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-soft">{t.hitPolicy === "first" ? "The first matching row wins, so row order matters." : `Hit policy: ${t.hitPolicy}.`}</p>
    </div>
  );
}

export function DiffView({ diff }: { diff: GraphDiff }) {
  const others = diff.otherNodes.filter((n) => n.change !== "unchanged");
  const state = (c: string) => c === "unchanged" ? <Chip>No changes</Chip> : <Chip tone="warn">{c === "added" ? "New stage" : c === "removed" ? "Stage removed" : "Changed"}</Chip>;
  return (
    <div className="space-y-4">
      {diff.tables.map((t) => (
        <Card key={t.nodeId + t.change}>
          <details open={t.change !== "unchanged"}>
            <summary className="cursor-pointer font-semibold">{t.name} <span className="ml-2">{state(t.change)}</span></summary>
            <div className="mt-3"><Table t={t} /></div>
          </details>
        </Card>
      ))}
      {others.map((n) => <Card key={n.nodeId + n.change}><h3 className="mb-3 font-semibold">{n.name} {state(n.change)}</h3>{n.details.length > 0 && <Changes items={n.details} />}</Card>)}
      {diff.graph.length > 0 && <Card><h3 className="mb-3 font-semibold">How stages connect <Chip tone="warn">Changed</Chip></h3><Changes items={diff.graph} /></Card>}
      {diff.layout.length > 0 && <p className="text-xs text-soft">{diff.layout.length} canvas position changes. These do not affect results.</p>}
    </div>
  );
}
