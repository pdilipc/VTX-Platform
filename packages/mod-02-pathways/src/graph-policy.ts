/** What an authored graph may contain. Script and nested nodes are refused: a clinician cannot review them as a table (FR-11, US-05). */
import type { JdmGraph } from "@vtx/rules-core";

const ALLOWED = ["inputNode", "outputNode", "decisionTableNode", "expressionNode", "switchNode"];

/** Null when the graph is acceptable, otherwise the reason in plain words. */
export function graphProblem(graph: JdmGraph): string | null {
  if (graph?.contentType !== "application/vnd.gorules.decision" || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) return "This is not a rule graph.";
  if (graph.nodes.length > 60 || graph.edges.length > 200) return "This rule has too many steps.";
  const ids = new Set<unknown>();
  for (const n of graph.nodes) {
    if (typeof n?.id !== "string" || ids.has(n.id)) return "Every step needs its own id.";
    ids.add(n.id);
    if (!ALLOWED.includes(n.type as string)) return `"${n.name ?? n.id}" is a script or custom step. Pathway rules can use decision tables, expressions and switches only.`;
  }
  if (graph.edges.some((e) => !ids.has(e?.sourceId) || !ids.has(e?.targetId))) return "A connection points to a step that does not exist.";
  for (const [type, label] of [["inputNode", "start"], ["outputNode", "end"]] as const)
    if (graph.nodes.filter((n) => n.type === type).length !== 1) return `The rule needs exactly one ${label} step.`;
  return null;
}

/**
 * Names of steps that are not on a route from the start to the end, so no patient reaches them or their answer is lost.
 * A draft may be saved like this. It cannot be submitted, because the CSO would be reading a step that does nothing.
 */
export function unconnectedSteps(graph: JdmGraph): string[] {
  const reach = (type: string, from: "sourceId" | "targetId", to: "sourceId" | "targetId") => {
    const seen = new Set(graph.nodes.filter((n) => n.type === type).map((n) => n.id));
    for (const id of seen) for (const e of graph.edges) if (e[from] === id) seen.add(e[to] as string);
    return seen;
  };
  const fromStart = reach("inputNode", "sourceId", "targetId");
  const toEnd = reach("outputNode", "targetId", "sourceId");
  return graph.nodes.filter((n) => !fromStart.has(n.id) || !toEnd.has(n.id)).map((n) => String(n.name ?? n.id));
}
