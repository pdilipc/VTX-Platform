import { useRef, useState } from "react";
import { writeWorkbook, type InputField } from "@vtx/mod-02-pathways";
import type { JdmGraph } from "@vtx/rules-core";
import { ImportDialog } from "./ImportDialog";
import { saveFile } from "./save-file";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Upload and download the rules as Excel or JSON, in the same layout as GoRules. */
export function FileMenu({ graph, fields, name, readOnly, own, onImport }: {
  graph: JdmGraph; fields: InputField[]; name: string; readOnly: boolean; own: boolean; onImport: (g: JdmGraph) => void;
}) {
  const pick = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const base = name.replace(/[^\p{L}\d -]+/gu, "").trim() || "rules";
  const download = async (kind: "excel" | "json") => {
    setBusy(true); setProblem(undefined);
    try {
      if (kind === "excel") await saveFile(`${base}.xlsx`, await writeWorkbook(graph), XLSX);
      else await saveFile(`${base}.json`, JSON.stringify({ contentType: graph.contentType, nodes: graph.nodes, edges: graph.edges }, null, 2), "application/json");
    } catch (e) { setProblem((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="pw-files">
      {!readOnly && <button onClick={() => pick.current?.click()}>Upload Excel or JSON</button>}
      <button disabled={busy} onClick={() => download("excel")}>Download Excel</button>
      <button disabled={busy} onClick={() => download("json")}>Download JSON</button>
      <input ref={pick} type="file" hidden accept=".xlsx,.json" aria-label="Rule file" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
      {problem && <p className="pw-error" role="alert">{problem}</p>}
      {file && <ImportDialog key={file.name + file.lastModified} file={file} graph={graph} fields={fields} own={own} onClose={() => setFile(null)} onApply={(g) => { setFile(null); onImport(g); }} />}
    </div>
  );
}
