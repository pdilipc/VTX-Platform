import { useEffect, useMemo, useRef, useState } from "react";
import { DecisionGraph, JdmConfigProvider, type DecisionGraphRef, type DecisionGraphType } from "@gorules/jdm-editor";
import "@gorules/jdm-editor/dist/style.css";
import { pathways, runPathway, type Json, type PathwayDefinition, type PathwayRun, type RuleEngine } from "@vtx/mod-02-pathways";
import { graphHash, normalisedGraphHash, type JdmGraph } from "@vtx/rules-core";
import { loadEngine } from "./engine";
import { rules } from "./rules";
import { RunPanel } from "./RunPanel";
import { SafetyTests } from "./SafetyTests";
import "./pathways.css";

/** Pathway configurator (MOD-02): edit a candidate rule and see what it does to a test patient. */
export function Pathways() {
  const [key, setKey] = useState<PathwayDefinition["key"]>("virtual-ward");
  const [engine, setEngine] = useState<RuleEngine>();
  const [engineError, setEngineError] = useState<string>();
  useEffect(() => { loadEngine().then(setEngine, (e) => setEngineError(String(e?.message ?? e))); }, []);
  const pathway = pathways.find((p) => p.key === key)!;

  return (
    <div className="pw">
      <p className="pw-banner" role="note">
        <b>Not approved for patient use.</b> These are unsigned candidate rules, run on made-up patients. They need safety testing and Clinical Safety Officer sign-off.
      </p>
      <nav className="pw-tabs" aria-label="Pathway">
        {pathways.map((p) => (
          <button key={p.key} aria-current={p.key === key ? "page" : undefined} onClick={() => setKey(p.key)}>{p.name}</button>
        ))}
      </nav>
      {engineError && <p className="pw-error" role="alert">The rules engine could not start, so nothing can be run: {engineError}</p>}
      <Workspace key={key} pathway={pathway} engine={engine} />
    </div>
  );
}

function Workspace({ pathway, engine }: { pathway: PathwayDefinition; engine?: RuleEngine }) {
  const { candidate, candidateVersion, signed, mainTable } = rules[pathway.key];
  const storageKey = `vtx.pathways.${pathway.key}.${graphHash(candidate).slice(7, 19)}`;
  const saved = useMemo(() => readSaved(storageKey), [storageKey]);

  const [graph, setGraph] = useState<JdmGraph>(saved?.graph ?? candidate);
  const [input, setInput] = useState<Json>(saved?.input ?? pathway.patients[1]!.input);
  const [run, setRun] = useState<PathwayRun>();
  const [runError, setRunError] = useState<string>();
  const [signedRun, setSignedRun] = useState<PathwayRun>();
  const [view, setView] = useState<"rules" | "tests">("rules");
  const [confirmReset, setConfirmReset] = useState(false);
  const editor = useRef<DecisionGraphRef | null>(null);

  const hash = useMemo(() => normalisedGraphHash(graph), [graph]);
  const edited = hash !== normalisedGraphHash(candidate);

  useEffect(() => {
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
      runPathway(engine, pathway, signed.jdmGraph, input).then((r) => { if (current) setSignedRun(r); }, () => { if (current) setSignedRun(undefined); });
    }, 120);
    return () => { current = false; clearTimeout(t); };
  }, [engine, pathway, graph, input, signed]);

  const openNode = (id: string) => { setView("rules"); editor.current?.openTab(id); };

  return (
    <>
      <header className="pw-head">
        <div>
          <h1>{pathway.name}</h1>
          <p>{pathway.ruleId} · candidate v{candidateVersion} · {edited ? <b>edited by you</b> : "unchanged"} · <code title={hash}>{hash.slice(0, 19)}…</code></p>
        </div>
        <div className="pw-actions">
          {edited && (confirmReset
            ? <><button onClick={() => { setGraph(candidate); setConfirmReset(false); }}>Discard my edits</button><button onClick={() => setConfirmReset(false)}>Keep them</button></>
            : <button onClick={() => setConfirmReset(true)}>Undo all edits</button>)}
          <div className="pw-switch" role="group" aria-label="View">
            <button aria-pressed={view === "rules"} onClick={() => setView("rules")}>Rules</button>
            <button aria-pressed={view === "tests"} onClick={() => setView("tests")}>Safety tests</button>
          </div>
        </div>
      </header>
      <div className="pw-body">
        <section className="pw-main" aria-label={view === "rules" ? "Rule editor" : "Safety tests"}>
          <div className="pw-editor" hidden={view !== "rules"}>
            <JdmConfigProvider theme={{ token: { colorPrimary: "#C2185B" } }}>
              <DecisionGraph
                ref={(r) => { if (r && !editor.current) { editor.current = r; r.openTab(mainTable); } }}
                mode="business"
                hideLeftToolbar
                value={graph as unknown as DecisionGraphType}
                onChange={(g) => setGraph({ contentType: "application/vnd.gorules.decision", ...(g as unknown as Omit<JdmGraph, "contentType">) })}
                simulate={run ? { result: { performance: run.performance, result: run.ruleOutput, trace: run.trace as never, snapshot: graph as unknown as DecisionGraphType } } : undefined}
              />
            </JdmConfigProvider>
          </div>
          {view === "tests" && <SafetyTests engine={engine} pathway={pathway} graph={graph} onOpen={(i) => { setInput(i); setView("rules"); }} />}
        </section>
        <RunPanel pathway={pathway} input={input} onInput={setInput} run={run} error={runError} signed={signedRun && { version: signed.semanticVersion, run: signedRun }} onOpenNode={openNode} />
      </div>
    </>
  );
}

function readSaved(key: string): { graph?: JdmGraph; input?: Json } | undefined {
  try { return JSON.parse(localStorage.getItem(key) ?? "null") ?? undefined; } catch { return undefined; }
}
