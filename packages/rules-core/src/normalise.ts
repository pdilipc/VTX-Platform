/**
 * Editor normaliser (finding R1).
 *
 * @gorules/jdm-editor adds default fields when it saves a graph
 * (content.schema on input/output nodes; passThrough, inputField, outputPath,
 * executionMode on decision tables). They change the hash without changing
 * clinical behaviour. Strip those defaults before hashing or diffing so an
 * unchanged rule always has the same hash.
 *
 * Only fields that equal the editor's default are removed. A non-default
 * value (e.g. passThrough: true) is kept, because it changes behaviour.
 */
type Json = Record<string, unknown>;

const DECISION_TABLE_DEFAULTS: Json = {
  passThrough: false,
  inputField: null,
  outputPath: null,
  executionMode: "single",
};

function stripDefaults(content: Json, defaults: Json): Json {
  const out: Json = {};
  for (const [k, v] of Object.entries(content)) {
    if (k in defaults && v === defaults[k]) continue;
    out[k] = v;
  }
  return out;
}

export function normaliseJdmGraph<T>(graph: T): T {
  const g = structuredClone(graph) as unknown as Json;
  const nodes = (g.nodes as Json[] | undefined) ?? [];
  g.nodes = nodes.map((node) => {
    const n = { ...node };
    const content = n.content as Json | undefined;
    if (!content) return n;
    if (n.type === "inputNode" || n.type === "outputNode") {
      const rest = stripDefaults(content, { schema: "" });
      if (Object.keys(rest).length === 0) delete n.content;
      else n.content = rest;
    } else if (n.type === "decisionTableNode") {
      n.content = stripDefaults(content, DECISION_TABLE_DEFAULTS);
    }
    return n;
  });
  return g as unknown as T;
}
