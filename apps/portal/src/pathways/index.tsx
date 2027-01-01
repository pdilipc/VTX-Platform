import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DecisionGraph, DecisionTable, JdmConfigProvider, type DecisionGraphRef, type DecisionGraphType } from "@gorules/jdm-editor";
import "@gorules/jdm-editor/dist/style.css";
import { pathways, runPathway, unconnectedSteps, type Json, type PathwayDefinition, type PathwayRun, type RuleEngine } from "@vtx/mod-02-pathways";
import { graphHash, normalisedGraphHash, type JdmGraph } from "@vtx/rules-core";
import type { Me } from "../api";
import { loadEngine } from "./engine";
import { Library } from "./Library";
import { CheckInBuilder } from "./check-in";
import { StepPalette } from "./StepPalette";
import { StoredVersion } from "./StoredVersion";
import { rules, type BuiltIn } from "./rules";
import { OwnPathways } from "./authored/Home";
import { AuthoredPage } from "./authored/AuthoredPage";
import { browserStore, serverStore } from "./authored/store";
import { FileMenu } from "./files/FileMenu";
import { forEditor, fromEditor } from "./output-ids";
import { RunPanel } from "./RunPanel";
import { SafetyTests } from "./SafetyTests";
import "./pathways.css";

/**
 * Pathway configurator (MOD-02). Signed in: the pathway library, and any version
 * of a rule opened from the server. Without sign-in: the candidates only, for trying out.
 */
/** The file chosen for a new pathway, handed from the list to the page that opens. */
let chosenFile: { id: string; file: File } | undefined;

export function Pathways({ me }: { me?: Me }) {
  const [engine, setEngine] = useState<RuleEngine>();
  const [engineError, setEngineError] = useState<string>();
  useEffect(() => { loadEngine().then(setEngine, (e) => setEngineError(String(e?.message ?? e))); }, []);
  const [hash, setHash] = useState(location.hash);
  useEffect(() => { const f = () => setHash(location.hash); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  const own = /^#\/pathways\/own\/([^/]+)$/.exec(hash)?.[1];
  const [, ruleId, version] = /^#\/pathways\/([^/]+)\/([^/]+)$/.exec(hash) ?? [];

  return (
    <div className="pw">
      {/* Signed in, the portal's top bar carries this warning on every screen. */}
      {!me && <p className="pw-banner" role="note"><b>Not approved for patient use.</b> These are unsigned candidate rules, run on made-up patients. They need safety testing and Clinical Safety Officer sign-off.</p>}
      {engineError && <p className="pw-error" role="alert">The rules engine could not start, so nothing can be run: {engineError}</p>}
      {!me ? <Candidates engine={engine} />
        : hash === "#/pathways/ward-check-in" ? <><p className="pw-back pw-pad-top"><a className="pw-link" href="#/pathways">Back to pathways</a></p><CheckInBuilder me={me} engine={engine} /></>
        : own ? <AuthoredPage key={own} id={decodeURIComponent(own)} store={serverStore} author={me.permissions.includes("rule:author")} engine={engine} file={chosenFile?.id === decodeURIComponent(own) ? chosenFile.file : undefined} onBack={() => { chosenFile = undefined; location.hash = "#/pathways"; }} />
        : ruleId && version ? <StoredVersion key={`${ruleId}/${version}`} me={me} engine={engine} ruleId={decodeURIComponent(ruleId)} version={decodeURIComponent(version)} />
        : <>
            <div className="pw-work"><OwnPathways store={serverStore} author={me.permissions.includes("rule:author")} onOpen={(id, file) => { chosenFile = file && { id, file }; location.hash = `#/pathways/own/${encodeURIComponent(id)}`; }} /></div>
            <Library me={me} />
          </>}
    </div>
  );
}

/** Without signing in: write a pathway in this browser, or open the examples from Verada's own documents. */
function Candidates({ engine }: { engine?: RuleEngine | undefined }) {
  const [at, setAt] = useState<{ own: string; file?: File | undefined } | { example: BuiltIn; checkIn?: boolean } | null>(null);
  if (!at) return (
    <div className="pw-work">
      <OwnPathways store={browserStore} author onOpen={(own, file) => setAt({ own, file })} />
      <section aria-label="Examples">
        <h2>Examples</h2>
        <p className="pw-meta">Built from Verada's own documents, to look at or copy.</p>
        <div className="pw-scroll"><table><tbody>{pathways.map((p) => (
          <tr key={p.key}><td><b>{p.name}</b><small>Unsigned candidate v{rules[p.key as BuiltIn].candidateVersion}</small></td><td><div className="pw-row-actions">
            {p.key === "virtual-ward" && <button className="pw-open" onClick={() => setAt({ example: "virtual-ward", checkIn: true })}>Check-in</button>}
            <button className="pw-open" onClick={() => setAt({ example: p.key as BuiltIn })}>Rules</button></div></td></tr>
        ))}</tbody></table></div>
      </section>
    </div>
  );
  if ("own" in at) return <AuthoredPage key={at.own} id={at.own} store={browserStore} author engine={engine} file={at.file} onBack={() => setAt(null)} />;
  const { candidate, candidateVersion, signed } = rules[at.example];
  return (
    <>
      <nav className="pw-tabs" aria-label="Parts of the example">
        <button onClick={() => setAt(null)}>← All pathways</button>
        {at.example === "virtual-ward" && <button aria-current={at.checkIn ? "page" : undefined} onClick={() => setAt({ ...at, checkIn: true })}>Check-in</button>}
        <button aria-current={at.checkIn ? undefined : "page"} onClick={() => setAt({ example: at.example })}>Rules</button>
      </nav>
      {at.checkIn ? <CheckInBuilder engine={engine} /> : <Workspace key={at.example} pathway={pathways.find((p) => p.key === at.example)!} engine={engine} start={candidate} label={`candidate v${candidateVersion}`}
        signed={{ version: signed.semanticVersion, graph: signed.jdmGraph }} />}
    </>
  );
}

export interface Governance {
  /** The one thing to do next. "act" runs at once, otherwise the button opens the panel. */
  next: (edited: boolean) => { label: string; busy?: boolean; act?: () => void } | null;
  panel: (graph: JdmGraph, edited: boolean, hash: string) => ReactNode;
}

/** Kept outside the component: saving opens a new workspace, and the author should stay on the same panel. */
let lastPanel: "patient" | "governance" = "patient";

interface WorkspaceProps {
  pathway: PathwayDefinition;
  engine?: RuleEngine | undefined;
  /** The graph as opened. Edits are compared with it. */
  start: JdmGraph;
  label: string;
  signed?: { version: string; graph: JdmGraph } | undefined;
  readOnly?: boolean;
  /** Save, test and submit controls, for a version held on the server. */
  governance?: Governance | undefined;
  /** Inside a pathway the author is writing. That page has the heading, the tests and the saving. */
  own?: { onGraph: (g: JdmGraph) => void; onUpload: (g: JdmGraph) => void } | undefined;
}

export function Workspace({ pathway, engine, start, label, signed, readOnly = false, governance, own }: WorkspaceProps) {
  const mainTable = rules[pathway.key as BuiltIn]?.mainTable ?? "";
  const storageKey = draftKey(pathway.key, start);
  const saved = useMemo(() => (own ? undefined : readSaved(storageKey)), [storageKey]); // eslint-disable-line react-hooks/exhaustive-deps -- own never changes

  const [graph, setGraph] = useState<JdmGraph>((readOnly ? undefined : saved?.graph) ?? start);
  const [input, setInput] = useState<Json>(saved?.input ?? (pathway.patients[1] ?? pathway.patients[0]!).input);
  const [run, setRun] = useState<PathwayRun>();
  const [runError, setRunError] = useState<string>();
  const [signedRun, setSignedRun] = useState<PathwayRun>();
  const [view, setView] = useState<"rules" | "tests">("rules");
  const [confirmReset, setConfirmReset] = useState(false);
  const [panel, showPanel] = useState(lastPanel);
  const setPanel = (p: typeof lastPanel) => { lastPanel = p; showPanel(p); };
  const [stage, setStage] = useState(mainTable);
  const watched = useRef<DecisionGraphRef | null>(null);
  const attach = useCallback((r: DecisionGraphRef | null) => {
    if (!r || watched.current) return;
    watched.current = r;
    // "Edit table" on a step opens it in the table card below the graph, not in a tab over the graph.
    r.stateStore.subscribe((st) => {
      const tab = st.activeTab;
      if (tab === "graph" || st.decisionGraph.nodes.find((n) => n.id === tab)?.type !== "decisionTableNode") return;
      setStage(tab);
      queueMicrotask(() => r.closeTab(tab));
    });
  }, []);

  const hash = useMemo(() => normalisedGraphHash(graph), [graph]);
  const edited = hash !== normalisedGraphHash(start);

  useEffect(() => { if (own && edited) own.onGraph(graph); }, [graph]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the rules change

  useEffect(() => {
    if (own) return;
    try { localStorage.setItem(storageKey, JSON.stringify({ graph: edited ? graph : undefined, input })); } catch { /* storage is optional */ }
  }, [storageKey, graph, input, edited]);

  // Re-run on every change to the rule or the patient. Late answers from an older state are dropped.
  useEffect(() => {
    if (!engine) return;
    let current = true;
    const t = setTimeout(() => {
      runPathway(engine, pathway, graph, input).then(
        (r) => { if (current) { setRun(r); setRunError(undefined); } },
        (e) => { if (current) { setRun(undefined); setRunError(String(e?.message ?? e)); } },
      );
      if (signed) runPathway(engine, pathway, signed.graph, input).then((r) => { if (current) setSignedRun(r); }, () => { if (current) setSignedRun(undefined); });
    }, 120);
    return () => { current = false; clearTimeout(t); };
  }, [engine, pathway, graph, input, signed?.graph]);

  const openNode = (id: string) => { setView("rules"); setStage(id); };
  const tables = graph.nodes.filter((n) => n.type === "decisionTableNode");
  const table = tables.find((n) => n.id === stage) ?? tables[0];
  const editTable = (id: string, val: object) => setGraph((g) => ({ ...g, nodes: g.nodes.map((n) => n.id === id ? { ...n, content: { ...(n.content as object), ...val } } : n) }));
  const loose = useMemo(() => unconnectedSteps(graph), [graph]);
  const next = governance?.next(edited);
  const trace = table && (run?.trace as Record<string, unknown> | undefined)?.[table.id as string];
  const shown = useMemo(() => table && forEditor(table.content as object), [table]);
  const theme = { token: { colorPrimary: "#4A1030", colorInfo: "#4A1030", colorLink: "#4A1030", fontFamily: "var(--vtx-font)" } };

  return (
    <div className={own ? "pw-part" : "pw-work"}>
      {governance && <p className="pw-back"><a className="pw-link" href="#/pathways">Back to the pathway library</a></p>}
      {!own && <header className="pw-head">
        <div>
          <h1>{pathway.name}</h1>
          <p>{pathway.ruleId} · {label} · {readOnly ? "read only" : edited ? <b>edited by you</b> : "unchanged"}</p>
        </div>
        <div className="pw-actions">
          {edited && (confirmReset
            ? <><button onClick={() => { setGraph(start); setConfirmReset(false); }}>Discard my edits</button><button onClick={() => setConfirmReset(false)}>Keep them</button></>
            : <button onClick={() => setConfirmReset(true)}>Undo all edits</button>)}
          <div className="pw-switch" role="group" aria-label="View">
            <button aria-pressed={view === "rules"} onClick={() => setView("rules")}>Rules</button>
            <button aria-pressed={view === "tests"} onClick={() => setView("tests")}>Safety tests</button>
          </div>
          {next && <button className="pw-primary" disabled={next.busy} onClick={() => { setPanel("governance"); if (next.act) { setView("tests"); next.act(); } }}>{next.label}</button>}
        </div>
      </header>}
      <JdmConfigProvider theme={theme}>
            <section className="pw-card" hidden={view !== "rules"} aria-label="Decision graph">
              <div className="pw-card-head"><h2>Steps</h2>
                <FileMenu graph={graph} fields={pathway.fields} name={pathway.name} readOnly={readOnly} own={!!own} onImport={(g) => (own ? own.onUpload(g) : setGraph(g))} /></div>
              <div className="pw-canvas" data-palette={!readOnly}>
              {!readOnly && <StepPalette pathway={pathway} graph={graph} onAdd={(g, id) => { setGraph(g); setStage(id); }} />}
              <div className="pw-graph">
                <DecisionGraph
                  ref={attach}
                  mode="business"
                  hideLeftToolbar
                  disabled={readOnly}
                  value={graph as unknown as DecisionGraphType}
                  onReactFlowInit={(f) => { setTimeout(() => f.fitView({ padding: 0.05, maxZoom: 1 }), 50); }}
                  onChange={(g) => !readOnly && setGraph({ contentType: "application/vnd.gorules.decision", ...(g as unknown as Omit<JdmGraph, "contentType">) })}
                  simulate={run ? { result: { performance: run.performance, result: run.ruleOutput, trace: run.trace as never, snapshot: graph as unknown as DecisionGraphType } } : undefined}
                />
              </div>
              </div>
            </section>
      </JdmConfigProvider>
      <div className="pw-body">
        <div className="pw-main">
          <JdmConfigProvider theme={theme}>
            {view === "rules" && table && (
              <section className="pw-card" aria-label="Decision table">
                <h2>Rules in this step</h2>
                <div className="pw-stages" role="group" aria-label="Step to edit">
                  {tables.map((t) => <button key={t.id as string} aria-pressed={t === table} onClick={() => setStage(t.id as string)}>{t.name as string}</button>)}
                </div>
                {loose.includes(String(table.name ?? table.id))
                  && <p className="pw-caution">This step is not connected from start to end, so it does not affect any patient. Connect or remove it before you submit.</p>}
                <div className="pw-table">
                  <DecisionTable
                    key={table.id as string}
                    id={table.id as string}
                    mode="business"
                    tableHeight="100%"
                    disabled={readOnly}
                    value={shown as never}
                    onChange={(val) => !readOnly && editTable(table.id as string, fromEditor(val))}
                    {...(trace ? { debug: { trace: trace as never, snapshot: shown as never } } : {})}
                  />
                </div>
              </section>
            )}
          </JdmConfigProvider>
          {view === "tests" && <SafetyTests engine={engine} pathway={pathway} graph={graph} onOpen={(i) => { setInput(i); setView("rules"); setPanel("patient"); }} />}
        </div>
        <aside className="pw-card pw-side" aria-label="Test patient and governance">
          {governance && (
            <div className="pw-switch" role="group" aria-label="Panel">
              <button aria-pressed={panel === "patient"} onClick={() => setPanel("patient")}>Test patient</button>
              <button aria-pressed={panel === "governance"} onClick={() => setPanel("governance")}>Governance</button>
            </div>
          )}
          {governance && panel === "governance" ? governance.panel(graph, edited, hash)
            : <RunPanel pathway={pathway} input={input} onInput={setInput} run={run} error={runError} signed={signed && signedRun && { version: signed.version, run: signedRun }} onOpenNode={openNode} />}
        </aside>
      </div>
    </div>
  );
}

/** Unsaved edits and the test patient are kept in this browser, separately for each opened graph. */
export const draftKey = (pathway: string, start: JdmGraph) => `vtx.pathways.${pathway}.${graphHash(start).slice(7, 19)}`;

function readSaved(key: string): { graph?: JdmGraph; input?: Json } | undefined {
  try { return JSON.parse(localStorage.getItem(key) ?? "null") ?? undefined; } catch { return undefined; }
}
