/**
 * Pathways written by a clinician (MOD-02, session 6). One document holds everything the author decides:
 * the readings, the check-in, the rules, the follow-up (CIFU) schedule and the safety tests.
 *
 * What the author cannot change: a missing or impossible reading is never read as normal, and the checks
 * that prove it are added to every pathway. A rule row can name what may be missing for its patients (CAN_BE_MISSING). Nothing here can be used on patients. It has no sign-off route yet.
 */
import type { JdmGraph } from "@vtx/rules-core";
import { checkInProblems, checkInShapeProblem, TEAM_ONLY, virtualWardCheckIn, type BandsUsed, type CheckIn } from "./check-in.js";
import { graphProblem, unconnectedSteps } from "./graph-policy.js";
import { describeProblems, getPath, setPath } from "./input.js";
import { badCells, tableNodes, tableOf, type CellCheck } from "./spreadsheet.js";
import { sleep } from "./sleep.js";
import type { InputField, InputProblem, Json, Outcome, PathwayDefinition, SafetyCase } from "./types.js";
import { interpretAlert, virtualWard } from "./virtual-ward.js";

type NumberField = Extract<InputField, { kind: "number" }>;
const reading = (key: string, label: string, unit: string, min: number, max: number): NumberField => ({ path: `telemetry.${key}`, label, unit, min, max, group: "Readings", kind: "number" });
/** Readings a rule can use. min and max are what is possible, not what is normal: the author decides what is normal. */
export const READINGS: NumberField[] = [
  reading("spo2", "SpO2", "%", 0, 100), reading("rr", "Respiratory rate", "/min", 0, 150), reading("hr", "Heart rate", "bpm", 0, 350),
  reading("systolic", "Blood pressure, upper", "mmHg", 0, 350), reading("diastolic", "Blood pressure, lower", "mmHg", 0, 250),
  ...TEAM_ONLY.filter((f) => f.path !== "teamOnly.steps").map((f) => ({ ...f, path: f.path.replace("teamOnly.", "telemetry."), group: "Readings" })),
];

/** Other information VTX already knows how to hold, such as scores and blood tests. An author can also add their own. */
export const DETAILS: InputField[] = sleep.fields;
/** Null limits mean the author has not said yet what is possible. */
export type Detail = { path: string; label: string; unit: string } & ({ kind: "number"; min: number | null; max: number | null } | { kind: "boolean" } | { kind: "choice"; options: string[] });
export const detailFrom = (f: InputField): Detail => ({ path: f.path, label: f.label, unit: f.unit ?? "", ...(f.kind === "number" ? { kind: f.kind, min: f.min, max: f.max } : f.kind === "choice" ? { kind: f.kind, options: f.options } : { kind: f.kind }) });

export const EXPECTED = { RED_ALERT: "Red alert", AMBER_ALERT: "Amber alert", GREEN_STABLE: "Green, stable", HOLD: "Hold for review" } as const;
type Expected = keyof typeof EXPECTED;
/** `values` is keyed by path. Null is missing. `expected` is an alert level, HOLD, or one of the results the rules can give. */
export interface AuthoredTest { id: string; name: string; values: Record<string, TestValue>; expected: string }
export type TestValue = number | boolean | string | null;

export const FOLLOW_UP_ASKS = { checkIn: "Check-in", questionnaire: "Questionnaire", photo: "Photo", video: "Short video", audio: "Audio clip" } as const;
export type FollowUpAsk = keyof typeof FOLLOW_UP_ASKS;
/** One clinician-initiated follow-up (FR-40). If nothing arrives, the MDT coordinator gets a task after OVERDUE_HOURS. */
export interface FollowUp { id: string; name: string; after: number; unit: "days" | "weeks"; asks: FollowUpAsk[]; text: string }
export const OVERDUE_HOURS = 72;
export const followUpDay = (f: FollowUp) => f.after * (f.unit === "weeks" ? 7 : 1);

export interface AuthoredPathway {
  name: string;
  /** Who it is for and what it should achieve. */
  purpose: string;
  readings: string[];
  /** Everything else the rules look at. The care team gives it. The check-in does not ask for it. */
  details: Detail[];
  /** The column that holds the pathway's answer: an alert level, or a track in the author's own words. */
  resultField: string;
  /** Set when it started as a copy. A Virtual Ward copy keeps the patient's own thresholds. */
  copiedFrom: string | null;
  graph: JdmGraph;
  checkIn: CheckIn;
  followUps: FollowUp[];
  tests: AuthoredTest[];
}

const LIMITS = { name: 80, purpose: 1000, tests: 200, followUps: 30, text: 600, maxAfter: 730 };
/** The same number the CSO submission needs. */
export const MIN_TESTS = 18;
const RULE_TABLE = "alert-level";
const uuid = () => crypto.randomUUID();
export const ALERT_FIELD = "alert.tier";
const text = () => ({ type: "string" });
const column = (f: { path: string; label: string; unit?: string }) => ({ id: `in-${f.path}`, name: f.unit ? `${f.label} (${f.unit})` : f.label, field: f.path });
const readingOf = (path: string) => READINGS.find((r) => r.path === path)!;

/** No rows, so every patient is held for review until the author writes a rule. */
const blankGraph = (readings: string[]): JdmGraph => ({
  contentType: "application/vnd.gorules.decision",
  nodes: [
    { id: "start", type: "inputNode", name: "Readings", position: { x: 60, y: 120 } },
    {
      id: RULE_TABLE, type: "decisionTableNode", name: "Alert level", position: { x: 400, y: 120 },
      content: {
        hitPolicy: "first", passThrough: true, rules: [], inputs: readings.map(readingOf).map(column),
        outputs: [
          { id: "out-tier", name: "Alert", field: "alert.tier", outputFieldType: { type: "string", enum: { type: "inline", values: (["RED_ALERT", "AMBER_ALERT", "GREEN_STABLE"] as const).map((value) => ({ label: EXPECTED[value], value })) } } },
          { id: "out-action", name: "What the team does", field: "alert.action", outputFieldType: text() },
          { id: "out-sla", name: "How soon", field: "alert.sla", outputFieldType: text() },
        ],
      },
    },
    { id: "end", type: "outputNode", name: "Result", position: { x: 740, y: 120 } },
  ],
  edges: [
    { id: "e1", type: "edge", sourceId: "start", targetId: RULE_TABLE },
    { id: "e2", type: "edge", sourceId: RULE_TABLE, targetId: "end" },
  ],
} as unknown as JdmGraph);

export const blankCheckIn = (): CheckIn => ({ steps: [], links: [], positions: { start: { x: 147, y: 0 }, end: { x: 147, y: 260 } } });

export function newPathway(name: string, purpose: string, readings: string[]): AuthoredPathway {
  return { name, purpose, readings, details: [], resultField: ALERT_FIELD, copiedFrom: null, graph: blankGraph(readings), checkIn: blankCheckIn(), followUps: [], tests: [] };
}
/** A copy is a starting point. Its tests come too, so the author can see what they change. */
export function copyVirtualWard(name: string, purpose: string, graph: JdmGraph): AuthoredPathway {
  const readings = ["telemetry.spo2", "telemetry.rr", "telemetry.hr"];
  const standard = virtualWard.cases.filter((c) => c.input.patient.hasCustomThresholds === false && c.expected in BY_LABEL);
  return {
    name, purpose, readings, details: [], resultField: ALERT_FIELD, copiedFrom: virtualWard.ruleId, graph: structuredClone(graph), checkIn: structuredClone(virtualWardCheckIn), followUps: [],
    tests: standard.map((c) => ({ id: uuid(), name: c.name, values: Object.fromEntries(readings.map((r) => [r, getPath(c.input, r) as number | null])), expected: BY_LABEL[c.expected]! })),
  };
}
const BY_LABEL: Record<string, Expected> = Object.fromEntries(Object.entries(EXPECTED).map(([k, l]) => [l, k as Expected]));

/** One step for each reading, joined in order, with wording left for the author. */
export function checkInFromReadings(readings: string[]): CheckIn {
  const steps: CheckIn["steps"] = readings.map((field) => ({ id: uuid(), type: "measure", name: READINGS.find((r) => r.path === field)!.label, text: "", field, form: "device", branch: false, comment: false }));
  const next = (i: number) => steps[i]?.id ?? "end";
  return {
    steps,
    links: [{ from: "start", port: "next", to: next(0) }, ...steps.flatMap((s, i) => ["skip", "next"].map((port) => ({ from: s.id, port, to: next(i + 1) })))],
    positions: { start: { x: 147, y: 0 }, ...Object.fromEntries(steps.map((s, i) => [s.id, { x: 80, y: 90 + i * 130 }])), end: { x: 147, y: 90 + steps.length * 130 } },
  };
}

/** Changes what the pathway collects. In the starting table, a new item gets a column, and an unused column goes with its item. */
export function setItems(p: AuthoredPathway, readings: string[], details: Detail[]): AuthoredPathway {
  const items = [...readings.map(readingOf), ...details];
  const before = new Set([...p.readings, ...p.details.map((d) => d.path)]);
  const nodes = p.graph.nodes.map((n) => {
    const t = n.id === RULE_TABLE ? tableOf(n) : null;
    if (!t) return n;
    const kept = t.inputs.filter((c) => items.some((i) => i.path === c.field) || !before.has(c.field) || t.rules.some((r) => r[c.id]?.trim()));
    return { ...n, content: { ...t, inputs: [...kept, ...items.filter((i) => !before.has(i.path) && !kept.some((c) => c.field === i.path)).map(column)] } } as unknown as typeof n;
  });
  return { ...p, readings, details, graph: { ...p.graph, nodes } };
}

/** Puts an uploaded graph in place, and starts collecting whatever its rules ask about. */
export function useGraph(p: AuthoredPathway, graph: JdmGraph): AuthoredPathway {
  const outputs = resultColumns(graph);
  const made = new Set(tableNodes(graph).flatMap((n) => tableOf(n)!.outputs.map((c) => c.field)));
  const known = new Set([...p.readings, ...p.details.map((d) => d.path), ...PLAN_FIELDS.map((f) => f.path)]);
  const readings = [...p.readings], details = [...p.details];
  for (const n of tableNodes(graph)) for (const c of tableOf(n)!.inputs) {
    if (!c.field || made.has(c.field) || known.has(c.field)) continue;
    known.add(c.field);
    const cells = tableOf(n)!.rules.map((r) => r[c.id]?.trim() ?? "").filter(Boolean);
    const listed = DETAILS.find((f) => f.path === c.field);
    if (READINGS.some((r) => r.path === c.field)) readings.push(c.field);
    else if (listed) details.push(detailFrom(listed));
    else if (cells.length && cells.every((x) => /^(true|false)$/.test(x))) details.push({ path: c.field, label: c.name, unit: "", kind: "boolean" });
    else if (cells.length && cells.every((x) => /^"[^"]*"$/.test(x))) details.push({ path: c.field, label: c.name, unit: "", kind: "choice", options: [...new Set(cells.map((x) => x.slice(1, -1)))] });
    else details.push({ path: c.field, label: c.name.replace(/\s*\([^)]*\)\s*$/, ""), unit: /\(([^)]*)\)\s*$/.exec(c.name)?.[1] ?? "", kind: "number", min: null, max: null });
  }
  const resultField = outputs.some((c) => c.field === p.resultField) ? p.resultField
    : (outputs.find((c) => c.field === ALERT_FIELD) ?? outputs.find((c) => /track|tier|alert|result$/i.test(c.field)) ?? outputs[0])?.field ?? p.resultField;
  return { ...p, graph, readings, details, resultField };
}
export const resultColumns = (graph: JdmGraph) => tableNodes(graph).flatMap((n) => tableOf(n)!.outputs).filter((c) => c.field);
/** Every answer the rules can give, as [value, wording]. */
export function resultsOf(p: AuthoredPathway): [string, string][] {
  const cells = tableNodes(p.graph).flatMap((n) => { const t = tableOf(n)!; const c = t.outputs.find((o) => o.field === p.resultField); return c ? t.rules.map((r) => r[c.id]?.trim() ?? "") : []; });
  const values = [...new Set(cells.filter((x) => /^"[^"]+"$/.test(x)).map((x) => x.slice(1, -1)))];
  const levels = p.resultField === ALERT_FIELD ? (["RED_ALERT", "AMBER_ALERT", "GREEN_STABLE"] as string[]) : [];
  return [...new Set([...levels, ...values])].map((v) => [v, (EXPECTED as Record<string, string>)[v] ?? v]);
}

const PLAN_FIELDS = virtualWard.fields.filter((f) => f.path.startsWith("patient."));
const PLAN = virtualWard.patients[0]!.input.patient as Json;

/**
 * A rule column with a field that starts like this says what may be missing for the patients in that row:
 * the name of an item, several with commas, or "Everything" for an answer that cannot wait, such as a red flag.
 * Without it a missing value always holds the patient. A name that matches nothing changes nothing.
 */
export const CAN_BE_MISSING = "canBeMissing.";
const ANYTHING = "Everything";
const canBeMissing = (p: AuthoredPathway, out: Json) => new Set(resultColumns(p.graph).filter((c) => c.field.startsWith(CAN_BE_MISSING))
  .flatMap((c) => { const v = getPath(out, c.field); return typeof v === "string" ? v.split(",").map((x) => x.trim()) : []; }));

/** The rule's answer in the author's words. Anything missing holds the patient, and what the rule said is still shown. */
const interpretResult = (p: AuthoredPathway) => (out: Json, _input: Json, problems: InputProblem[]): Outcome => {
  const said = getPath(out, p.resultField);
  // What belongs to the answer comes first, then what the other steps found.
  const tables = tableNodes(p.graph).map((n) => tableOf(n)!.outputs);
  const answers = tables.filter((t) => t.some((c) => c.field === p.resultField));
  const columns = new Map([...answers, ...tables].flat().filter((c) => c.field && c.field !== p.resultField && !c.field.startsWith(CAN_BE_MISSING)).map((c) => [c.field, c.name]));
  const others = [...columns].flatMap(([field, name]) => { const v = getPath(out, field); return v === undefined || v === null || v === "" ? [] : [{ label: name, value: v === true ? "Yes" : v === false ? "No" : String(v) }]; });
  const cautions: string[] = [];
  const answered = typeof said === "string" && said !== "";
  const allowed = canBeMissing(p, out);
  const gaps = allowed.has(ANYTHING) ? [] : problems.filter((x) => x.reason !== "missing" || !allowed.has(x.label));
  if (!answered || gaps.length) {
    if (answered) cautions.push(`On what was given, the rules say "${said}". Check that first if it is urgent.`);
    return { kind: "HOLD", label: "Hold for review", decidedBy: "RUNTIME_GATE", details: others, cautions, action: gaps.length ? `Something is missing. Check: ${describeProblems(gaps)}.` : "No rule row matched this patient. A clinician must review." };
  }
  if (problems.length) cautions.push(`Decided without: ${describeProblems(problems)}.`);
  return { kind: "TRACK", label: said, action: others[0] ? `${others[0].label}: ${others[0].value}` : "", decidedBy: "RULE", details: others.slice(1), cautions };
};

/** What the shared engine, simulator and check-in need to run this pathway. */
export function definitionOf(ruleId: string, p: AuthoredPathway): PathwayDefinition {
  const details = p.details.map((d): InputField => ({ group: "Other information", path: d.path, label: d.label, ...(d.unit ? { unit: d.unit } : {}),
    ...(d.kind === "number" ? { kind: d.kind, min: d.min ?? -Infinity, max: d.max ?? Infinity, step: 0.1 } : d.kind === "choice" ? { kind: d.kind, options: d.options } : { kind: d.kind }) }));
  const fields: InputField[] = [...READINGS.filter((r) => p.readings.includes(r.path)), ...details];
  const ownThresholds = p.copiedFrom === virtualWard.ruleId;
  const input = (values: Record<string, TestValue>): Json => fields.reduce((acc, f) => setPath(acc, f.path, values[f.path] ?? null), (ownThresholds ? { patient: PLAN } : {}) as Json);
  const alerts = p.resultField === ALERT_FIELD;
  const complete = p.tests.filter((t) => t.expected);
  const is = (expected: string): SafetyCase["passes"] => (o) => (expected === "HOLD" ? o.kind === "HOLD" : alerts ? o.kind === expected : o.kind === "TRACK" && o.label === expected);
  const notReassuring: SafetyCase["passes"] = (o: Outcome) => o.kind !== "GREEN_STABLE" && o.kind !== "TRACK";
  const normal = complete.find((t) => (alerts ? t.expected === "GREEN_STABLE" : t.expected !== "HOLD") && fields.every((f) => t.values[f.path] != null));
  const auto = (id: string, name: string, values: Record<string, TestValue>, expected = "Not called safe", passes = notReassuring): SafetyCase => ({ id: `AUTO-${id}`, name, hazardId: "HAZ-VTX-006", input: input(values), expected, passes });
  const cases: SafetyCase[] = [
    ...complete.map((t, i) => ({ id: `T-${String(i + 1).padStart(2, "0")}`, name: t.name, hazardId: "HAZ-VTX-003", input: input(t.values), expected: (EXPECTED as Record<string, string>)[t.expected] ?? t.expected, passes: is(t.expected) })),
    auto("00", "Nothing given at all", {}, "Hold for review", is("HOLD")),
    ...(normal ? fields.flatMap((f, i) => [
      auto(`${i + 1}A`, `${f.label} missing, the rest as in "${normal.name}"`, { ...normal.values, [f.path]: null }, "Not called safe, unless a rule says it can be missing", (o, out) => notReassuring(o, out) || (!alerts && canBeMissing(p, out).has(f.label))),
      ...(f.kind === "number" && Number.isFinite(f.max) ? [auto(`${i + 1}B`, `${f.label} of ${f.max * 10}, which is impossible`, { ...normal.values, [f.path]: f.max * 10 })] : []),
    ]) : []),
  ];
  return {
    key: ruleId, name: p.name, ruleId, suiteId: `SIM-${ruleId}`, cases, interpret: alerts ? interpretAlert : interpretResult(p),
    fields: [...fields, ...(ownThresholds ? PLAN_FIELDS : [])],
    patients: [...complete.map((t) => ({ name: t.name, input: input(t.values) })), { name: "Nothing given", input: input({}) }],
  };
}

export type Part = "readings" | "check-in" | "rules" | "follow-up" | "tests";
export interface AuthoredProblem { part: Part; message: string }

/** What is left before the pathway could go to the CSO. A draft with problems can be saved. */
export function authoredProblems(ruleId: string, p: AuthoredPathway, used: BandsUsed = {}, check: CellCheck = () => null): AuthoredProblem[] {
  const out: AuthoredProblem[] = [];
  const add = (part: Part, message: string) => out.push({ part, message });
  const items = [...p.readings.map(readingOf), ...p.details];
  if (!items.length) add("readings", "Choose what the pathway collects.");
  for (const d of p.details) if (!d.label.trim() || (d.kind === "number" && (d.min === null || d.max === null || d.min >= d.max)) || (d.kind === "choice" && d.options.filter((o) => o.trim()).length < 2))
    add("readings", d.kind === "number" ? `Say the lowest and highest possible ${d.label || "value"}, so a typing mistake is caught.` : `Finish "${d.label || "the item with no name"}".`);

  const inCheckIn = checkInProblems(p.checkIn, used, definitionOf(ruleId, p));
  if (inCheckIn.length) add("check-in", p.checkIn.steps.length ? `${inCheckIn.length} ${inCheckIn.length === 1 ? "thing" : "things"} to put right in the check-in.` : "Build the check-in.");

  const tables = tableNodes(p.graph).map((n) => tableOf(n)!);
  const made = new Set(tables.flatMap((t) => t.outputs.map((c) => c.field)));
  if (!tables.some((t) => t.rules.length)) add("rules", "Write the first rule.");
  else for (const i of items) if (!tables.some((t) => t.inputs.some((c) => c.field === i.path && t.rules.some((r) => r[c.id]?.trim())))) add("rules", `No rule looks at ${i.label}.`);
  for (const c of tables.flatMap((t) => t.inputs)) if (c.field && !made.has(c.field) && !items.some((i) => i.path === c.field) && !c.field.startsWith("patient.")) add("rules", `A rule uses "${c.name}", which this pathway does not collect.`);
  if (!made.has(p.resultField)) add("rules", "Choose which column holds the result.");
  for (const b of badCells(p.graph, check)) add("rules", `${b.table}, row ${b.row}, "${b.column}" cannot be read, so that row would not work.`);
  for (const name of unconnectedSteps(p.graph)) add("rules", `Connect or remove the step "${name}".`);

  for (const f of p.followUps) if (!f.name.trim() || !f.asks.length || !f.text.trim() || f.after < 1) add("follow-up", `Finish the follow-up ${f.name.trim() ? `"${f.name.trim()}"` : "with no name"}.`);
  if (new Set(p.followUps.map(followUpDay)).size < p.followUps.length) add("follow-up", "Two follow-ups are due on the same day.");

  const ready = p.tests.filter((t) => t.expected && t.name.trim());
  if (ready.length < p.tests.length) add("tests", "Give every safety test a name and an expected result.");
  for (const [value, label] of resultsOf(p)) if (!ready.some((t) => t.expected === value)) add("tests", `Write a safety test that expects "${label}".`);
  if (ready.length < MIN_TESTS) add("tests", `Write ${MIN_TESTS - ready.length} more safety ${MIN_TESTS - ready.length === 1 ? "test" : "tests"}. ${MIN_TESTS} are needed.`);
  return out;
}

/** Rejects anything that is not a pathway at all. Unfinished work passes. */
export function authoredShapeProblem(x: unknown): string | null {
  const bad = "This pathway is not valid.";
  const obj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
  const str = (v: unknown, max: number) => typeof v === "string" && v.length <= max;
  const only = (o: Json, keys: string[]) => Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));
  const unique = (l: unknown[]) => new Set(l).size === l.length;
  const known = (v: unknown) => READINGS.some((r) => r.path === v);
  // A path is used to build objects, so names such as __proto__ are refused.
  const path = (v: unknown) => str(v, 120) && /^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/.test(v as string) && !/(^|\.)(constructor|prototype)(\.|$)/.test(v as string);
  const limit = (v: unknown) => v === null || Number.isFinite(v);
  if (!obj(x) || !only(x, ["name", "purpose", "readings", "details", "resultField", "copiedFrom", "graph", "checkIn", "followUps", "tests"])) return bad;
  if (!str(x.name, LIMITS.name) || x.name.trim().length < 3) return "Give the pathway a name of at least 3 characters.";
  if (!str(x.purpose, LIMITS.purpose) || x.purpose.trim().length < 10) return "Say who the pathway is for and what it should achieve.";
  if (!Array.isArray(x.readings) || !x.readings.every(known) || !unique(x.readings) || !(x.copiedFrom === null || x.copiedFrom === virtualWard.ruleId)) return bad;
  if (!path(x.resultField) || !Array.isArray(x.details) || x.details.length > 60 || !unique(x.details.map((d) => d?.path))) return bad;
  for (const d of x.details as unknown[])
    if (!obj(d) || !path(d.path) || known(d.path) || !str(d.label, LIMITS.name) || !str(d.unit, 30)
      || !(d.kind === "number" ? only(d, ["path", "label", "unit", "kind", "min", "max"]) && limit(d.min) && limit(d.max)
        : d.kind === "boolean" ? only(d, ["path", "label", "unit", "kind"])
        : d.kind === "choice" && only(d, ["path", "label", "unit", "kind", "options"]) && Array.isArray(d.options) && d.options.length <= 30 && d.options.every((o: unknown) => str(o, 120)))) return bad;
  if (!Array.isArray(x.followUps) || x.followUps.length > LIMITS.followUps || !unique(x.followUps.map((f) => f?.id))) return bad;
  for (const f of x.followUps as unknown[])
    if (!obj(f) || !only(f, ["id", "name", "after", "unit", "asks", "text"]) || !str(f.id, 60) || !str(f.name, LIMITS.name) || !str(f.text, LIMITS.text)
      || !Number.isInteger(f.after) || f.after < 0 || f.after > LIMITS.maxAfter || !["days", "weeks"].includes(f.unit)
      || !Array.isArray(f.asks) || !unique(f.asks) || !f.asks.every((a: unknown) => typeof a === "string" && Object.hasOwn(FOLLOW_UP_ASKS, a))) return bad;
  if (!Array.isArray(x.tests) || x.tests.length > LIMITS.tests || !unique(x.tests.map((t) => t?.id))) return bad;
  for (const t of x.tests as unknown[])
    if (!obj(t) || !only(t, ["id", "name", "values", "expected"]) || !str(t.id, 60) || !str(t.name, 120) || !str(t.expected, 200)
      || !obj(t.values) || !Object.entries(t.values).every(([k, v]) => path(k) && (v === null || typeof v === "boolean" || str(v, 200) || Number.isFinite(v)))) return bad;
  return checkInShapeProblem(x.checkIn) ?? graphProblem(x.graph);
}
