import type { PathwayDefinition } from "@vtx/mod-02-pathways";
import type { JdmGraph } from "@vtx/rules-core";

/** The step types a clinician can add (FR-12, Figure 3). Each starts as an empty table with the matching columns. */
const TYPES = [
  { name: "Questionnaire", paths: /^(scores|symptoms)\./ },
  { name: "Device or vitals check", paths: /^(telemetry|vitals)\./ },
  { name: "Lab result check", paths: /^labs\./ },
  { name: "Decision table", paths: null },
];

export function StepPalette({ pathway, graph, onAdd }: { pathway: PathwayDefinition; graph: JdmGraph; onAdd: (graph: JdmGraph, id: string) => void }) {
  const add = (name: string, paths: RegExp | null) => {
    const id = crypto.randomUUID();
    const inputs = pathway.fields.filter((f) => paths?.test(f.path)).map((f) => ({ id: crypto.randomUUID(), name: f.label, field: f.path }));
    const lowest = Math.max(...graph.nodes.map((n) => (n as { position?: { y: number } }).position?.y ?? 0));
    onAdd({ ...graph, nodes: [...graph.nodes, {
      id, type: "decisionTableNode", name, position: { x: 360, y: lowest + 140 },
      content: {
        hitPolicy: "first", passThrough: true, inputField: null, outputPath: null, executionMode: "single", rules: [],
        inputs: inputs.length ? inputs : [{ id: crypto.randomUUID(), name: "Input", field: "" }],
        outputs: [{ id: crypto.randomUUID(), name: "Output", field: "output" }],
      },
    } as unknown as JdmGraph["nodes"][number]] }, id);
  };
  return (
    <section className="pw-palette" aria-label="Add a step">
      <h3>Add a step</h3>
      {TYPES.filter((t) => !t.paths || pathway.fields.some((f) => t.paths!.test(f.path))).map((t) => (
        <button key={t.name} onClick={() => add(t.name, t.paths)}>{t.name}</button>
      ))}
      <p>Drag from one step's edge to the next to connect them.</p>
    </section>
  );
}
