import { useEffect, useMemo, useRef, useState } from "react";
import {
  badCells, DETAILS, graphFromJson, graphProblem, guessTable, guessTargets, importSheet, placeTable, READINGS, readWorkbook, tableNodes, tableOf,
  type CellCheck, type Imported, type InputField, type Sheet, type Target,
} from "@vtx/mod-02-pathways";
import { diffGraphs, type JdmGraph } from "@vtx/rules-core";
import { loadCellCheck } from "./cell-check";

interface Part { sheet: Sheet; nodeId: string | null; targets: Target[] }
type Read = { kind: "excel"; parts: Part[] } | { kind: "json"; graph: JdmGraph; release: string | null } | { problem: string };
const NEW = "new", SKIP = "";
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Shows what an uploaded file would do. Nothing in the pathway changes until the author agrees. */
export function ImportDialog({ file, graph, fields, own, onApply, onClose }: {
  file: File; graph: JdmGraph; fields: InputField[];
  /** A pathway the author is writing, which can start collecting new things. A built-in one cannot. */
  own: boolean; onApply: (g: JdmGraph) => void; onClose: () => void;
}) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  const [read, setRead] = useState<Read>();
  const [check, setCheck] = useState<CellCheck>();
  const known = useMemo(() => {
    const paths = new Set(fields.map((f) => f.path));
    const more = own ? [...READINGS, ...DETAILS].filter((f) => !paths.has(f.path)) : [];
    // An answer from an earlier step can be a check in a later one.
    const made = tableNodes(graph).flatMap((n) => tableOf(n)!.outputs).map((c): InputField => ({ path: c.field, label: c.name, group: "", kind: "boolean" }));
    return [...fields, ...more, ...made.filter((m, i) => m.path && made.findIndex((x) => x.path === m.path) === i)];
  }, [fields, own, graph]);
  const aim = (sheet: Sheet, nodeId: string | null): Part => {
    const table = tableOf(graph.nodes.find((n) => n.id === nodeId));
    const t = guessTargets(sheet, table, known);
    return { sheet, nodeId, targets: own ? t : t.map((x) => (x?.to === "newInput" ? null : x)) };
  };
  useEffect(() => {
    void (async () => {
      try {
        setCheck(await loadCellCheck().then((c) => () => c));
        if (/\.json$/i.test(file.name)) {
          const r = graphFromJson(await file.text());
          const bad = "problem" in r ? r.problem : graphProblem(r.graph);
          return setRead(bad ? { problem: bad } : { kind: "json", ...(r as { graph: JdmGraph; release: string | null }) });
        }
        const r = await readWorkbook(await file.arrayBuffer());
        if ("problem" in r) return setRead(r);
        const tables = tableNodes(graph);
        const empty = tables.length === 1 && !tableOf(tables[0])!.rules.length ? (tables[0]!.id as string) : null;
        setRead({ kind: "excel", parts: r.sheets.map((s) => aim(s, empty ?? guessTable(graph, s.name, file.name))) });
      } catch (e) { setRead({ problem: `This file could not be read. ${(e as Error).message}` }); }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once for each file

  const parts = read && "kind" in read && read.kind === "excel" ? read.parts : [];
  const made: Imported[] = check ? parts.map((p) => importSheet(p.sheet, tableOf(graph.nodes.find((n) => n.id === p.nodeId)), p.targets, check)) : [];
  const twice = parts.some((p, i) => p.nodeId && parts.findIndex((q) => q.nodeId === p.nodeId) !== i);
  const open = parts.reduce((n, p) => n + p.targets.filter((t) => t === null).length, 0);
  const result = !read || !("kind" in read) ? null : read.kind === "json" ? read.graph
    : made.reduce((g, m, i) => placeTable(g, parts[i]!.nodeId, parts[i]!.sheet.name === "decision table" ? file.name.replace(/\.xlsx$/i, "").replace(/[_\s]+/g, " ").trim() : parts[i]!.sheet.name, m.table), graph);
  const wrong = check && result ? (read && "kind" in read && read.kind === "json" ? badCells(result, check).map((b) => `${b.table}, row ${b.row}, ${b.column}`) : []) : [];
  const answers = result ? new Set(tableNodes(result).flatMap((n) => tableOf(n)!.outputs.map((c) => c.field))) : new Set<string>();
  const strangers = result && !own ? [...new Set(tableNodes(result).flatMap((n) => tableOf(n)!.inputs).filter((c) => c.field && !answers.has(c.field) && !fields.some((f) => f.path === c.field)).map((c) => c.name))] : [];
  const blocked = open > 0 || twice || wrong.length > 0 || made.some((m) => m.mistakes.length > 0 || !m.table.outputs.length || !m.table.rules.length);
  const diff = result && !blocked ? diffGraphs(graph, result) : null;
  const update = (i: number, p: Part) => setRead({ kind: "excel", parts: parts.map((q, j) => (j === i ? p : q)) });

  return (
    <dialog ref={box} className="ci-dialog pw-import" aria-labelledby="im-title" onClose={onClose}>
      <h2 id="im-title">Upload {file.name}</h2>
      {!read && <p>Reading the file…</p>}
      {read && "problem" in read && <p className="pw-error" role="alert">{read.problem}</p>}
      {read && "kind" in read && read.kind === "json" && (
        <>
          <p>This file has {count(tableNodes(read.graph).length, "table")} and {count(tableNodes(read.graph).reduce((n, t) => n + tableOf(t)!.rules.length, 0), "rule")}. It would replace all the rules in this pathway.</p>
          {read.release && <p className="pw-caution">This is {read.release}, a released file. Here it becomes an unsigned draft, and its sign-off does not carry over.</p>}
          {wrong.length > 0 && <Problems title="The rules engine cannot read these cells. Correct them in the file and upload it again." items={wrong} />}
        </>
      )}
      {parts.map((p, i) => {
        const table = tableOf(graph.nodes.find((n) => n.id === p.nodeId));
        const m = made[i];
        const lost = m?.dropped.filter((d) => d.usedInRows > 0) ?? [];
        return (
          <section key={p.sheet.name} aria-label={p.sheet.name}>
            <label>{parts.length > 1 ? `Sheet "${p.sheet.name}" goes to` : "This table goes to"}
              <select value={p.nodeId ?? NEW} onChange={(e) => update(i, aim(p.sheet, e.target.value === NEW ? null : e.target.value))}>
                {tableNodes(graph).map((n) => <option key={n.id as string} value={n.id as string}>{String(n.name)}</option>)}
                <option value={NEW}>A new step at the end</option>
              </select></label>
            <details open={parts.length === 1 || p.targets.some((t) => t === null)}>
              <summary>{count(p.sheet.headings.length, "column")}{p.targets.some((t) => t === null) ? `, ${p.targets.filter((t) => t === null).length} to choose` : " matched"}</summary>
              <table>
                <thead><tr><th>In your file</th><th>Goes to</th></tr></thead>
                <tbody>{p.sheet.headings.map((h, c) => (
                  <tr key={h.name}><td>{h.name}</td><td>
                    <select aria-label={`${h.name} goes to`} data-open={p.targets[c] === null} value={valueOf(p.targets[c]!)} onChange={(e) => update(i, { ...p, targets: p.targets.map((t, j) => (j === c ? targetOf(e.target.value) : t)) })}>
                      <option value="?" disabled>Choose…</option>
                      {table && table.inputs.length > 0 && <optgroup label="Checks in this table">{table.inputs.map((x) => <option key={x.id} value={`in:${x.id}`}>{x.name}</option>)}</optgroup>}
                      {table && table.outputs.length > 0 && <optgroup label="Results in this table">{table.outputs.map((x) => <option key={x.id} value={`out:${x.id}`}>{x.name}</option>)}</optgroup>}
                      <optgroup label="Add a column">
                        {own && <option value="newInput">New check: {h.name}</option>}
                        <option value="newOutput">New result: {h.name}</option>
                      </optgroup>
                      <optgroup label="Add a check on">{known.filter((f) => ![...(table?.inputs ?? []), ...(table?.outputs ?? [])].some((x) => x.field === f.path)).map((f) => <option key={f.path} value={`field:${f.path}`}>{f.label}</option>)}</optgroup>
                      <option value="description">Description</option>
                      <option value={SKIP}>Leave out</option>
                    </select></td></tr>
                ))}</tbody>
              </table>
            </details>
            {lost.length > 0 && (
              <div className="pw-caution" role="alert"><b>Your file does not have {lost.length === 1 ? "a column" : "these columns"} the rules use now, so {lost.length === 1 ? "it" : "they"} would be removed:</b>
                <ul>{lost.map((d) => <li key={d.name}>{d.name} (used in {count(d.usedInRows, "row")})</li>)}</ul></div>
            )}
            {m && m.mistakes.length > 0 && <Problems title="These cells need correcting in the file. Then upload it again." items={m.mistakes.map((x) => `${x.cell}: ${x.text || "blank"}. ${x.why}`)} />}
            {m && m.notes.length > 0 && <details><summary>{count(m.notes.length, "cell")} read differently from how {m.notes.length === 1 ? "it was" : "they were"} typed</summary><ul>{m.notes.map((n) => <li key={n.cell}>{n.cell}: {n.from} is read as <code>{n.to || "anything"}</code></li>)}</ul></details>}
            {m && m.emptyRows.length > 0 && <p className="pw-meta">Row {m.emptyRows.join(", ")} is empty, so it is left out.</p>}
          </section>
        );
      })}
      {twice && <p className="pw-caution" role="alert">Two sheets go to the same table. Choose a different one for each.</p>}
      {strangers.length > 0 && <p className="pw-caution" role="alert">This pathway does not collect {strangers.join(", ")}, so rows that check {strangers.length === 1 ? "it" : "them"} would never match a patient.</p>}
      {diff && <p>{diff.identical ? "The file is the same as the rules you have now." : <><b>If you accept:</b> {[["added", "added"], ["changed", "changed"], ["removed", "removed"], ["unchanged", "unchanged"]].map(([k, l]) => `${diff.summary[k as "added"]} ${l}`).join(", ")} (rows). It stays a draft, and you can undo it.</>}</p>}
      {open > 0 && <p className="pw-meta">Choose where {count(open, "column")} {open === 1 ? "goes" : "go"} to carry on.</p>}
      <div className="ci-buttons">
        <button type="button" onClick={onClose}>{read && "problem" in read ? "Close" : "Cancel"}</button>
        {result && <button className="pw-primary" disabled={blocked || diff?.identical} onClick={() => onApply(result)}>Use this file</button>}
      </div>
    </dialog>
  );
}

const Problems = ({ title, items }: { title: string; items: string[] }) => <div className="pw-error" role="alert"><b>{title}</b><ul>{items.slice(0, 20).map((x) => <li key={x}>{x}</li>)}{items.length > 20 && <li>and {items.length - 20} more</li>}</ul></div>;
const valueOf = (t: Target) => (!t ? "?" : t.to === "in" || t.to === "out" ? `${t.to}:${t.id}` : t.to === "field" ? `field:${t.path}` : t.to === "skip" ? SKIP : t.to);
function targetOf(v: string): Target {
  const [to, ...rest] = v.split(":");
  const id = rest.join(":");
  return v === SKIP ? { to: "skip" } : to === "in" || to === "out" ? { to, id } : to === "field" ? { to, path: id } : { to: to as "newInput" };
}
