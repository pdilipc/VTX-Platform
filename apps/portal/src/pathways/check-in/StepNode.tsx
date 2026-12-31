import { Handle, Position, type NodeProps } from "reactflow";
import { isBand, type Port } from "@vtx/mod-02-pathways";

export interface StepNodeData {
  title: string; type?: string; ports: Port[]; problem?: boolean;
  /** Threshold dots the current rule never uses. */
  faded?: string[];
  onSettings?: () => void; onRemove?: () => void;
}

/** Where the threshold dots sit: high on the left, low on the right, as in OpenTeleHealth. */
const SIDE: Record<string, { position: Position; top: string }> = {
  "red-high": { position: Position.Left, top: "42%" }, "amber-high": { position: Position.Left, top: "80%" },
  "red-low": { position: Position.Right, top: "42%" }, "amber-low": { position: Position.Right, top: "80%" },
};

/** A box on the diagram: name, kind of step, its settings and bin, and one dot for each way out. */
export function StepNode({ id, data }: NodeProps<StepNodeData>) {
  const { ports, title, faded = [] } = data;
  const below = ports.filter((p) => !isBand(p.id));
  const sides = ports.filter((p) => isBand(p.id));
  const sideTop = sides.length ? "14%" : "50%";
  return (
    <div className="ci-node" data-step={!!data.type} data-sides={sides.length > 0}>
      {id !== "start" && <>
        <Handle id="top" type="target" position={Position.Top} />
        <Handle id="left" type="target" position={Position.Left} style={{ top: sideTop }} />
        <Handle id="right" type="target" position={Position.Right} style={{ top: sideTop }} />
      </>}
      <b>{title}</b>
      {data.type && <span>{data.type}{data.problem && <em> · to put right</em>}</span>}
      {data.type && (
        <div className="ci-tools">
          <button className="nodrag" title="Settings" aria-label={`Settings for ${title}`} onClick={data.onSettings}><Gear /></button>
          <span className="ci-ports">{below.some((p) => p.label) && below.map((p) => <span key={p.id}>{p.label || "?"}</span>)}</span>
          {data.onRemove && <button className="nodrag ci-bin" title="Delete" aria-label={`Delete ${title}`} onClick={data.onRemove}><Bin /></button>}
        </div>
      )}
      {below.map((p, i) => (
        <Handle key={p.id} id={p.id} type="source" position={Position.Bottom} aria-label={`Join from ${p.label || title}`}
          style={{ left: data.type ? `calc(34px + (100% - 68px) * ${(i + 0.5) / below.length})` : "50%" }} />
      ))}
      {sides.map((p) => {
        const { position, top } = SIDE[p.id]!;
        const unused = faded.includes(p.id);
        return [
          <Handle key={p.id} id={p.id} type="source" position={position} style={{ top }} data-alert={p.alert} data-faded={unused} aria-label={`Join from ${p.label}`} />,
          <span key={`${p.id}-label`} className="ci-side" data-side={position} data-alert={p.alert} data-faded={unused} style={{ top }}>{p.label}</span>,
        ];
      })}
    </div>
  );
}

const Gear = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <circle cx="12" cy="12" r="3.2" /><circle cx="12" cy="12" r="7" />
    <path strokeLinecap="round" d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.2 2.2M16.9 16.9l2.2 2.2M4.9 19.1l2.2-2.2M16.9 7.1l2.2-2.2" />
  </svg>
);
const Bin = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
  </svg>
);
