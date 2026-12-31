import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactFlow, { applyNodeChanges, Background, Controls, MarkerType, ReactFlowProvider, useReactFlow, type Connection, type Edge, type Node, type NodeChange } from "reactflow";
import "reactflow/dist/style.css";
import { bandsUsed, checkInProblems, isBand, portsOf, STEP_TYPES, virtualWard, virtualWardCheckIn, wouldLoop, type CheckIn, type BandsUsed, type CheckInStep, type CheckInStepType, type JdmGraph, type Link, type PathwayDefinition, type RuleEngine } from "@vtx/mod-02-pathways";
import { canonicalSha256 } from "@vtx/rules-core";
import { post, when, type Me } from "../../api";
import { useGet } from "../../ui";
import { rules } from "../rules";
import { LineDialog } from "./LineDialog";
import { StepDialog, blankStep } from "./StepDialog";
import { StepNode, type StepNodeData } from "./StepNode";
import { TryIt } from "./TryIt";
import "./check-in.css";

interface Stored { version: number; content: CheckIn; savedBy: { name: string } | null; savedAt: string | null }
const URL = "/check-ins/virtual-ward";
const nodeTypes = { step: StepNode };
const COLOUR = { red: "#BA1A1A", amber: "#D08700", green: "#2E7D32", none: "#1F6FB5" };
const keyOf = (l: Link) => `${l.from}/${l.port}`;
/** The database returns keys in another order, so compare the canonical form. */
const same = (a: unknown, b: unknown) => canonicalSha256(a) === canonicalSha256(b);

/** The middle of a box, from its left edge. Start and End are narrower. */
const middle = (c: CheckIn, id: string) => (c.positions[id]?.x ?? 0) + (id === "start" || id === "end" ? 48 : 115);

/** The check-in of a pathway the author is writing. That page saves it. */
export interface Own { pathway: PathwayDefinition; graph: JdmGraph; checkIn: CheckIn; readOnly: boolean; onChange: (c: CheckIn) => void }
const EXAMPLE = { pathway: virtualWard, graph: rules["virtual-ward"].candidate };

/** Builds the check-in a Virtual Ward patient is taken through, as a diagram (after the OpenTeleHealth questionnaire editor). */
export function CheckInBuilder({ me, engine, own }: { me?: Me; engine: RuleEngine | undefined; own?: Own }) {
  return <ReactFlowProvider>{own ? <Builder engine={engine} own={own} readOnly={own.readOnly} stored={{ version: 0, content: own.checkIn, savedBy: null, savedAt: null }} /> : me ? <Saved me={me} engine={engine} /> : <Builder engine={engine} stored={{ version: 0, content: virtualWardCheckIn, savedBy: null, savedAt: null }} />}</ReactFlowProvider>;
}

function Saved({ me, engine }: { me: Me; engine: RuleEngine | undefined }) {
  const { data, error, reload } = useGet<Stored>(URL);
  if (error) return <p className="pw-error" role="alert">{error}</p>;
  if (!data) return <p className="pw-pad">Loading the check-in…</p>;
  const save = async (content: CheckIn) => { await post(`${URL}/save`, { content, openedVersion: data.version }); await reload(); };
  return <Builder engine={engine} stored={data} readOnly={!me.permissions.includes("rule:author")} save={save} />;
}

function Builder({ stored, engine, readOnly = false, save, own }: { own?: Own | undefined; stored: Stored; engine: RuleEngine | undefined; readOnly?: boolean; save?: (c: CheckIn) => Promise<void> }) {
  const [checkIn, setCheckIn] = useState(stored.content);
  const { pathway, graph } = own ?? EXAMPLE;
  useEffect(() => { if (own && checkIn !== stored.content) own.onChange(checkIn); }, [checkIn]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the check-in changes
  const [dialog, setDialog] = useState<{ step: CheckInStep; isNew: boolean } | null>(null);
  const [trying, setTrying] = useState(false);
  /** Steps the made-up patient has been through. The last one is where they are now. */
  const [route, setRoute] = useState<string[]>([]);
  const [arrow, setArrow] = useState<string | null>(null);
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const flow = useReactFlow();
  /** The check-in before the last deletion. */
  const [before, setBefore] = useState<CheckIn | null>(null);
  const [used, setUsed] = useState<BandsUsed>({});
  useEffect(() => { if (engine) bandsUsed(engine, graph, pathway.patients[0]!.input, pathway).then(setUsed, () => setUsed({})); }, [engine, graph]); // eslint-disable-line react-hooks/exhaustive-deps -- the pathway changes with the graph
  const problems = useMemo(() => checkInProblems(checkIn, used, pathway), [checkIn, used, pathway]);
  const edited = useMemo(() => !same(checkIn, stored.content), [checkIn, stored.content]);
  useEffect(() => {
    if (!edited || !save) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [edited, save]);
  /** Fits the width only and lets the page scroll, so that the words stay readable however long the check-in is. */
  const canvas = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const spots = [...checkIn.steps.map((s) => s.id), "start", "end"].map((id) => checkIn.positions[id] ?? { x: 0, y: 0 });
  const left = Math.min(...spots.map((p) => p.x)) - 60, top = Math.min(...spots.map((p) => p.y));
  const width = Math.max(...spots.map((p) => p.x)) - left + 330, height = Math.max(...spots.map((p) => p.y)) - top + 90;
  const refit = useCallback(() => {
    const w = canvas.current?.clientWidth;
    if (!w) return;
    const z = Math.min(1, Math.max(0.6, (w - 40) / width));
    setZoom(z);
    flow.setViewport({ x: Math.max(20, (w - width * z) / 2) - left * z, y: 24 - top * z, zoom: z });
  }, [flow, left, top, width]);
  useEffect(refit, [trying, stored]); // eslint-disable-line react-hooks/exhaustive-deps -- not while the author is moving boxes

  const forget = (what: string, change: (c: CheckIn) => CheckIn) => { setBefore(checkIn); setCheckIn(change); setMessage(`${what} deleted.`); };
  const remove = (id: string) => forget(`"${checkIn.steps.find((s) => s.id === id)?.name}"`, (c) => ({
    steps: c.steps.filter((s) => s.id !== id), links: c.links.filter((l) => l.from !== id && l.to !== id),
    positions: Object.fromEntries(Object.entries(c.positions).filter(([k]) => k !== id)),
  }));
  const canEdit = !readOnly && !trying;
  const nodes = useMemo<Node<StepNodeData>[]>(() => [
    { id: "start", data: { title: "Start", ports: portsOf("start") } },
    ...checkIn.steps.map((s) => ({ id: s.id, data: { title: s.name || "No name yet", type: STEP_TYPES[s.type], ports: portsOf(s),
      faded: s.type === "measure" && used[s.field] ? portsOf(s).filter((p) => isBand(p.id) && !used[s.field]!.includes(p.id)).map((p) => p.id) : [],
      onSettings: () => setDialog({ step: s, isNew: false }), ...(canEdit ? { onRemove: () => remove(s.id) } : {}), problem: problems.some((p) => p.stepId === s.id) } })),
    { id: "end", data: { title: "End", ports: [] } },
  ].map((n) => ({
    ...n, type: "step", position: checkIn.positions[n.id] ?? { x: 0, y: 0 }, deletable: false,
    ariaLabel: `${n.data.title}. Press Enter for its settings.`,
    className: route.at(-1) === n.id ? "ci-now" : route.includes(n.id) ? "ci-been" : "",
  })), [checkIn, problems, route, used, canEdit]); // eslint-disable-line react-hooks/exhaustive-deps -- remove changes with checkIn
  const [shown, setShown] = useState(nodes);
  useEffect(() => { setShown((old) => nodes.map((n) => ({ ...old.find((o) => o.id === n.id), ...n }))); }, [nodes]);

  const edges = useMemo<Edge[]>(() => checkIn.links.flatMap((l) => {
    const s = l.from === "start" ? "start" : checkIn.steps.find((x) => x.id === l.from);
    const port = s && portsOf(s).find((p) => p.id === l.port);
    if (!port) return [];
    const id = keyOf(l);
    const level = port.alert ?? (port.id === "normal" ? undefined : l.severity);
    const color = COLOUR[level ?? "none"];
    // Enter from the side when the next box is beside this one.
    const across = middle(checkIn, l.to) - middle(checkIn, l.from);
    return [{
      id, source: l.from, sourceHandle: l.port, target: l.to, targetHandle: across > 150 ? "left" : across < -150 ? "right" : "top", interactionWidth: 26, ariaLabel: `Line from ${s === "start" ? "Start" : s.name}${port.label ? `, ${port.label}` : ""}. ${level ?? "No"} severity. Press Enter to change.`, type: "smoothstep", pathOptions: { borderRadius: 6, offset: 14 },
      style: { stroke: arrow === id ? "#AE0070" : color, strokeWidth: arrow === id || level === "red" || level === "amber" ? 3 : 2 }, markerEnd: { type: MarkerType.ArrowClosed, color: arrow === id ? "#AE0070" : color, width: 26, height: 26, markerUnits: "userSpaceOnUse" },
    } as Edge];
  }), [checkIn, arrow]);

  const onNodesChange = (changes: NodeChange[]) => setShown((n) => applyNodeChanges(changes, n));
  const moved = (_: unknown, n: Node) => !readOnly && setCheckIn((c) => ({ ...c, positions: { ...c.positions, [n.id]: { x: Math.round(n.position.x), y: Math.round(n.position.y) } } }));
  const connect = ({ source, sourceHandle, target }: Connection) => {
    if (!source || !target || readOnly) return;
    const port = sourceHandle ?? "next";
    const links = checkIn.links.filter((l) => l.from !== source || l.port !== port);
    if (wouldLoop({ ...checkIn, links }, source, target)) return setMessage("That arrow would send the patient round in a loop, so it was not added.");
    setMessage(undefined);
    const severity = checkIn.links.find((l) => l.from === source && l.port === port)?.severity;
    setCheckIn({ ...checkIn, links: [...links, { from: source, port, to: target, ...(severity ? { severity } : {}) }] });
  };
  const line = checkIn.links.find((l) => keyOf(l) === arrow);
  const lineFrom = (l: Link) => {
    const s = checkIn.steps.find((x) => x.id === l.from);
    const label = s && portsOf(s).find((p) => p.id === l.port)?.label;
    return `From "${s?.name ?? "Start"}"${label ? `, answer "${label}",` : ""} to "${checkIn.steps.find((x) => x.id === l.to)?.name ?? "End"}"`;
  };
  const open = (id: string) => { const step = checkIn.steps.find((s) => s.id === id); if (step) setDialog({ step, isNew: false }); };
  const keep = (step: CheckInStep) => {
    setCheckIn((c) => {
      const before = c.steps.find((s) => s.id === step.id);
      // Threshold dots make the box taller, so everything below moves down to leave room for its lines.
      const grew = before?.type === "measure" && step.type === "measure" && step.branch && !before.branch;
      const top = c.positions[step.id]?.y ?? 0;
      const positions = grew ? Object.fromEntries(Object.entries(c.positions).map(([id, p]) => [id, p.y > top ? { ...p, y: p.y + 40 } : p])) : c.positions;
      if (before) return { ...c, positions, steps: c.steps.map((s) => (s.id === step.id ? step : s)), links: c.links.filter((l) => l.from !== step.id || portsOf(step).some((p) => p.id === l.port)) };
      // In the middle of the part of the diagram that is on the screen.
      const box = canvas.current!.getBoundingClientRect();
      let at = flow.screenToFlowPosition({ x: box.x + 30, y: (Math.max(box.top, 0) + Math.min(box.bottom, innerHeight)) / 2 });
      while (Object.values(c.positions).some((p) => Math.abs(p.x - at.x) < 200 && Math.abs(p.y - at.y) < 70)) at = { x: at.x, y: at.y + 80 };
      return { ...c, steps: [...c.steps, step], positions: { ...c.positions, [step.id]: { x: Math.round(at.x), y: Math.round(at.y) } } };
    });
    setDialog(null);
  };
  const doSave = async () => {
    setBusy(true); setMessage(undefined);
    try { await save!(checkIn); setMessage(problems.length ? "Draft saved. It still has things to put right." : "Draft saved."); } catch (e) { setMessage(`Not saved. ${(e as Error).message}`); } finally { setBusy(false); }
  };
  const showTry = (on: boolean) => { setTrying(on); setRoute([]); setArrow(null); };

  return (
    <div className={own ? "pw-part" : "pw-work"}>
      <header className="pw-head">
        <div>{!own && <>
          <h1>Virtual Ward check-in</h1>
          <p>{stored.version ? <>Draft {stored.version}, saved by {stored.savedBy?.name}, {when(stored.savedAt)}</> : "Example with placeholder wording"}{edited && <b> · not saved</b>}</p></>}
        </div>
        <div className="pw-actions">
          {edited && !own && <button onClick={() => { setCheckIn(stored.content); setMessage(undefined); }}>Undo all edits</button>}
          <button aria-pressed={trying} onClick={() => showTry(!trying)}>{trying ? "Close the patient view" : "Try it as the patient"}</button>
          {save && !readOnly && <button className="pw-primary" disabled={!edited || busy} onClick={doSave}>{busy ? "Saving…" : "Save draft"}</button>}
        </div>
      </header>
      {message && <p className="ci-message" role="status">{message}{before && message.endsWith("deleted.") && <button onClick={() => { setCheckIn(before); setBefore(null); setMessage(undefined); }}>Undo</button>}</p>}
      {problems.length > 0 && (
        <details className="ci-problems">
          <summary>{problems.length === 1 ? "1 thing" : `${problems.length} things`} to put right before this can be used</summary>
          <ul>{problems.map((p, i) => <li key={i}>{p.message}</li>)}</ul>
        </details>
      )}
      <div className="ci-layout" data-trying={trying}>
        {!readOnly && !trying && (
          <section className="ci-types" aria-label="Add a step">
            <h2>Add a step</h2>
            {(Object.keys(STEP_TYPES) as CheckInStepType[]).map((t) => <button key={t} onClick={() => setDialog({ step: blankStep(t), isNew: true })}>{STEP_TYPES[t]}</button>)}
            <p>The gear opens a box's settings. Drag from a dot to another box to join them. Click a line to set its severity.</p>
          </section>
        )}
        <div className="ci-canvas" ref={canvas} style={{ height: Math.max(560, height * zoom + 60) }}>
          <ReactFlow
            nodes={shown} edges={edges} nodeTypes={nodeTypes} minZoom={0.3} maxZoom={1.5} deleteKeyCode={null}
            onInit={refit} onNodesChange={onNodesChange} onNodeDragStop={moved} onConnect={connect}
            onNodeDoubleClick={(_, n) => { if (!trying) open(n.id); }} onEdgeClick={(_, e) => !trying && setArrow(e.id)} zoomOnDoubleClick={false} connectionRadius={70}
            nodesConnectable={canEdit} nodesDraggable={canEdit} preventScrolling={false} zoomOnScroll={false}
            onKeyDown={(e) => {
              const at = e.target as HTMLElement;
              if (e.key !== "Enter" || trying) return;
              if (at.matches(".react-flow__node")) open(at.dataset.id!);
              else if (at.matches(".react-flow__edge")) setArrow(at.dataset.testid!.replace("rf__edge-", ""));
            }}
            proOptions={{ hideAttribution: false }}
          >
            <Background gap={20} color="#ECEEF1" />
            <Controls showInteractive={false} onFitView={refit} />
          </ReactFlow>
        </div>
        {trying && <aside className="ci-try" aria-label="Try it as the patient"><TryIt checkIn={checkIn} pathway={pathway} graph={graph} about={own ? "Your draft rules, made-up patient." : undefined} engine={engine} onRoute={setRoute} /></aside>}
      </div>
      {dialog && <StepDialog key={dialog.step.id} {...dialog} pathway={pathway} readOnly={readOnly} onKeep={keep} onClose={() => setDialog(null)} />}
      {line && <LineDialog key={arrow} link={line} from={lineFrom(line)} readOnly={readOnly} onClose={() => setArrow(null)}
        onKeep={(severity) => { setCheckIn((c) => ({ ...c, links: c.links.map((l) => (keyOf(l) === arrow ? { from: l.from, port: l.port, to: l.to, ...(severity ? { severity } : {}) } : l)) })); setArrow(null); }}
        onRemove={() => { forget("Line", (c) => ({ ...c, links: c.links.filter((l) => keyOf(l) !== arrow) })); setArrow(null); }} />}
    </div>
  );
}
