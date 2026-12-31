/**
 * Patient check-in (MOD-02, session 5): a diagram of what a patient is asked, what they measure and where each answer leads.
 * Laid out like the OpenTeleHealth questionnaire editor, with these safety rules:
 *  - Every route must ask for every reading the pathway rule needs. "I feel fine" cannot skip one.
 *  - A reading the patient cannot take is recorded as missing. It is never read as normal, and the rule then holds the result.
 *  - An arrow marked amber or red raises an alert. It can never lower the one the rule gives.
 *  - Arrows cannot form a loop, so a check-in always finishes.
 */
import { findInputProblems, setPath } from "./input.js";
import { runPathway } from "./runtime.js";
import type { InputField, JdmGraph, Json, Outcome, OutcomeKind, PathwayDefinition, RuleEngine } from "./types.js";
import { virtualWard } from "./virtual-ward.js";

export type AlertLevel = "amber" | "red";
/** Set by clicking an arrow. Green means the author has looked at it and wants no alert. */
export type Severity = "green" | AlertLevel;
export interface CheckInOption { id: string; label: string; teamLabel: string }
export type CheckInStep = {
  id: string;
  /** Short name on the diagram and in the care team's view. The patient does not see it. */
  name: string;
  /** What the patient reads. */
  text: string;
  /** Extra guidance the patient can open. */
  help?: string;
} & (
  | { type: "message" }
  | { type: "question" }
  /** `branch`: one arrow for each answer. */
  | { type: "choice"; options: CheckInOption[]; branch: boolean }
  | { type: "score"; max: number; minLabel: string; maxLabel: string }
  /**
   * `branch`: separate arrows for a red, amber or normal reading, high or low. The pathway rule and the patient's own
   * thresholds decide which, never limits typed in here. `comment`: the patient can add a note to the reading.
   */
  | { type: "measure"; field: string; form: "manual" | "device"; branch: boolean; comment: boolean }
  | { type: "wait"; minutes: number }
);
export type CheckInStepType = CheckInStep["type"];
export interface Link { from: string; port: string; to: string; severity?: Severity }
export interface CheckIn {
  steps: CheckInStep[];
  /** One for each step's way out. "start" and "end" are always there and are not in `steps`. */
  links: Link[];
  positions: Record<string, { x: number; y: number }>;
}

export interface Port { id: string; label: string; alert?: AlertLevel }
export type Answer = string | number | null;
/** `port` is the way out the patient took. */
export interface Answered { stepId: string; answer: Answer; port: string; comment?: string }
export interface CheckInProblem { stepId: string | null; message: string }
export type ThresholdBand = "red-high" | "amber-high" | "red-low" | "amber-low";
export type ReadingBand = ThresholdBand | "normal" | "skip";
/** The bands the rule can give each reading. A reading missing from this has not been worked out. */
export type BandsUsed = Record<string, ThresholdBand[]>;

export const STEP_TYPES: Record<CheckInStepType, string> = {
  measure: "Measurement", message: "Text", question: "Question", choice: "Multiple choice", score: "Score", wait: "Wait",
};
export const asksSomething = (s: CheckInStep) => s.type !== "message" && s.type !== "wait";

const LIMITS = { steps: 40, name: 40, text: 600, label: 120, options: 6, maxScore: 10, waitMinutes: 1440 };

/** The readings a device can send to this pathway's rule. */
export const measurements = (p: PathwayDefinition): InputField[] => p.fields.filter((f) => f.kind === "number" && f.path.startsWith("telemetry."));

type NumberField = Extract<InputField, { kind: "number" }>;
/** Readings no pathway rule uses yet. The care team sees them, but they cannot branch or raise a threshold alert. min and max are what is possible. */
export const TEAM_ONLY: NumberField[] = ([
  ["weight", "Weight", "kg", 1, 500, 1], ["temperature", "Temperature", "°C", 20, 45, 0.1], ["bloodSugar", "Blood sugar", "mmol/L", 0, 60, 0.1],
  ["peakFlow", "Peak expiratory flow", "L/min", 0, 1000, 1], ["steps", "Activity tracker", "steps", 0, 200000, 1],
] as const).map(([key, label, unit, min, max, step]) => ({ path: `teamOnly.${key}`, label, unit, min, max, step, group: "Care team only", kind: "number" }));
/** The ones this pathway's rule does not already use. */
export const teamOnlyFor = (p: PathwayDefinition) => TEAM_ONLY.filter((t) => !p.fields.some((f) => f.path === t.path.replace("teamOnly.", "telemetry.")));
export const readingField = (path: string, p: PathwayDefinition = virtualWard) => [...measurements(p), ...TEAM_ONLY].find((f) => f.path === path) as NumberField | undefined;
const isTaken = (s: Extract<CheckInStep, { type: "measure" }>, a: Answer, p: PathwayDefinition) => { const f = readingField(s.field, p); return typeof a === "number" && !!f && a >= f.min && a <= f.max; };

const BANDS: Record<ThresholdBand, Port> = {
  "red-high": { id: "red-high", label: "Red high", alert: "red" }, "amber-high": { id: "amber-high", label: "Amber high", alert: "amber" },
  "red-low": { id: "red-low", label: "Red low", alert: "red" }, "amber-low": { id: "amber-low", label: "Amber low", alert: "amber" },
};
export const isBand = (port: string): port is ThresholdBand => Object.hasOwn(BANDS, port);

/** The ways out of a step. Each needs its own arrow. */
export function portsOf(s: CheckInStep | "start"): Port[] {
  if (s === "start") return [{ id: "next", label: "" }];
  if (s.type === "choice" && s.branch) return s.options.map((o) => ({ id: o.id, label: o.label }));
  if (s.type === "measure") return [{ id: "skip", label: "Skip" }, ...(s.branch ? [{ id: "normal", label: "Normal" }, ...Object.values(BANDS)] : [{ id: "next", label: "Done" }])];
  return [{ id: "next", label: "" }];
}

/** Rejects anything that is not a check-in at all. Unfinished work passes: see checkInProblems. */
export function checkInShapeProblem(x: unknown): string | null {
  const bad = "This check-in is not valid.";
  const obj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
  const str = (v: unknown, max: number) => typeof v === "string" && v.length <= max;
  const id = (v: unknown) => str(v, 60) && v !== "";
  const only = (o: Json, keys: string[]) => Object.keys(o).every((k) => keys.includes(k));
  if (!obj(x) || !only(x, ["steps", "links", "positions"]) || !Array.isArray(x.steps) || !Array.isArray(x.links) || !obj(x.positions)) return bad;
  if (x.steps.length > LIMITS.steps) return `A check-in can have ${LIMITS.steps} steps at most.`;
  const own: Record<CheckInStepType, string[]> = { message: [], question: [], choice: ["options", "branch"], score: ["max", "minLabel", "maxLabel"], measure: ["field", "form", "branch", "comment"], wait: ["minutes"] };
  const ids = new Set(["start", "end"]);
  for (const s of x.steps as unknown[]) {
    if (!obj(s) || !Object.hasOwn(own, s.type) || !only(s, ["id", "type", "name", "text", "help", ...own[s.type as CheckInStepType]])) return bad;
    if (!id(s.id) || ids.has(s.id) || !str(s.name, LIMITS.name) || !str(s.text, LIMITS.text) || !(s.help === undefined || str(s.help, LIMITS.text))) return bad;
    ids.add(s.id);
    if (s.type === "choice") {
      if (typeof s.branch !== "boolean" || !Array.isArray(s.options) || s.options.length > LIMITS.options) return bad;
      if (!s.options.every((o: unknown) => obj(o) && only(o, ["id", "label", "teamLabel"]) && id(o.id) && str(o.label, LIMITS.label) && str(o.teamLabel, LIMITS.label))) return bad;
      if (new Set(s.options.map((o: Json) => o.id)).size < s.options.length) return bad;
    }
    if (s.type === "score" && !(Number.isInteger(s.max) && str(s.minLabel, LIMITS.label) && str(s.maxLabel, LIMITS.label))) return bad;
    if (s.type === "measure" && !(typeof s.branch === "boolean" && typeof s.comment === "boolean" && ["manual", "device"].includes(s.form) && str(s.field, 80))) return bad;
    if (s.type === "wait" && !Number.isInteger(s.minutes)) return bad;
  }
  if (x.links.length > LIMITS.steps * LIMITS.options) return bad;
  const used = new Set<string>();
  for (const l of x.links as unknown[]) {
    if (!obj(l) || !only(l, ["from", "port", "to", "severity"]) || ![undefined, "green", "amber", "red"].includes(l.severity) || !id(l.port) || !ids.has(l.from) || !ids.has(l.to) || l.from === "end" || l.to === "start") return bad;
    const key = JSON.stringify([l.from, l.port]);
    if (used.has(key)) return bad;
    used.add(key);
  }
  if (!Object.entries(x.positions).every(([k, p]) => ids.has(k) && obj(p) && only(p, ["x", "y"]) && Number.isFinite(p.x) && Number.isFinite(p.y))) return bad;
  return null;
}

const target = (c: CheckIn, from: string, port: string) => c.links.find((l) => l.from === from && l.port === port)?.to;

/** Links from ways out that still exist. A link left behind by an edit is ignored. */
const liveLinks = (c: CheckIn) => c.links.filter((l) => {
  const s = l.from === "start" ? "start" : c.steps.find((x) => x.id === l.from);
  return s && portsOf(s).some((p) => p.id === l.port);
});

/** Every place a patient can get to from `from`. Routes stop at a step that `blocked` accepts. */
function reachable(c: CheckIn, from: string, blocked: (id: string) => boolean = () => false): Set<string> {
  const links = liveLinks(c);
  const seen = new Set([from]);
  for (const id of seen) if (!blocked(id)) for (const l of links) if (l.from === id) seen.add(l.to);
  return seen;
}

/** Whether an arrow from one step to another would let a patient go round for ever. */
export const wouldLoop = (c: CheckIn, from: string, to: string) => reachable(c, to).has(from);

/**
 * What still has to be put right before the check-in could be used. A draft with problems can be saved.
 * With `used`, a threshold dot the rule can reach also needs an arrow. One it never reaches does not.
 */
export function checkInProblems(c: CheckIn, used: BandsUsed = {}, pathway: PathwayDefinition = virtualWard): CheckInProblem[] {
  const out: CheckInProblem[] = [];
  const fields = measurements(pathway);
  if (!c.steps.length) return [{ stepId: null, message: "Add a first step." }];
  if (!target(c, "start", "next")) out.push({ stepId: null, message: "Start is not joined to a step." });
  const reached = reachable(c, "start");

  for (const s of c.steps) {
    const add = (message: string) => out.push({ stepId: s.id, message: `${s.name.trim() || STEP_TYPES[s.type]}: ${message}` });
    if (!s.name.trim()) add("give it a short name.");
    if (!s.text.trim()) add("write what the patient reads.");
    if (s.type === "choice") {
      const labels = s.options.map((o) => o.label.trim().toLowerCase());
      if (labels.length < 2 || labels.some((l) => !l)) add("give at least two answers, each with wording.");
      else if (new Set(labels).size < labels.length) add("two answers are the same.");
    }
    if (s.type === "score" && (s.max < 1 || s.max > LIMITS.maxScore)) add(`the highest score must be from 1 to ${LIMITS.maxScore}.`);
    if (s.type === "measure" && !readingField(s.field, pathway)) add("choose what to measure.");
    if (s.type === "measure" && s.branch && s.field.startsWith("teamOnly.")) add("no rule uses this reading, so it cannot branch on thresholds.");
    if (s.type === "wait" && (s.minutes < 1 || s.minutes > LIMITS.waitMinutes)) add("wait between 1 minute and 24 hours.");
    const open = portsOf(s).filter((p) => !target(c, s.id, p.id) && (!isBand(p.id) || (s.type === "measure" && used[s.field]?.includes(p.id))));
    if (open.length) add(open.some((p) => p.label) ? `join an arrow from ${open.map((p) => `"${p.label || "no wording"}"`).join(", ")}.` : "join it to a next step.");
    if (!reached.has(s.id)) add("no arrow leads here, so no patient gets to it.");
    if (portsOf(s).some((p) => { const to = target(c, s.id, p.id); return to && wouldLoop(c, s.id, to); })) add("its arrows go round in a loop.");
  }
  for (const f of fields)
    if (reachable(c, "start", (id) => c.steps.some((s) => s.id === id && s.type === "measure" && s.field === f.path)).has("end"))
      out.push({ stepId: null, message: `A patient can finish without being asked for ${f.label}. The ${pathway.name} rule needs it, so every route must include it.` });
  return out;
}

const scans = new WeakMap<JdmGraph, Map<string, Promise<{ low: number; high: number; used: ThresholdBand[] }>>>();
/**
 * Tries every value a reading could be, in steps of its precision, by itself, to find where the rule calls it normal and which bands it can give.
 * This is how "high" and "low" are told apart without writing a threshold anywhere but in the rule.
 */
function scan(engine: RuleEngine, graph: JdmGraph, field: string, patient: Json, pathway: PathwayDefinition) {
  const known = scans.get(graph) ?? new Map();
  scans.set(graph, known);
  const key = JSON.stringify([field, patient]);
  if (!known.has(key)) known.set(key, (async () => {
    const f = readingField(field, pathway)!;
    const step = f.step ?? 1;
    const values = Array.from({ length: Math.floor((f.max - f.min) / step + 1e-9) + 1 }, (_, i) => Number((f.min + i * step).toFixed(2)));
    const decision = engine.createDecision(graph);
    const kinds = await Promise.all(values.map(async (v) => {
      const input = alone(pathway, field, v, patient);
      return pathway.interpret(((await decision.evaluate(input)).result ?? {}) as Json, input, findInputProblems(pathway.fields, input)).kind;
    }));
    const normal = values.filter((_, i) => kinds[i] !== "RED_ALERT" && kinds[i] !== "AMBER_ALERT");
    const [low, high] = [normal[0] ?? Infinity, normal.at(-1) ?? -Infinity];
    const used = new Set(values.flatMap((v, i) => bandOf(kinds[i]!, v, low, high) ?? []));
    return { low, high, used: [...used] };
  })());
  return known.get(key) as Promise<{ low: number; high: number; used: ThresholdBand[] }>;
}
const alone = (pathway: PathwayDefinition, field: string, value: number, patient: Json) => measurements(pathway).reduce((acc, f) => setPath(acc, f.path, f.path === field ? value : null), patient);
const bandOf = (kind: OutcomeKind, v: number, low: number, high: number): ThresholdBand | null =>
  kind !== "RED_ALERT" && kind !== "AMBER_ALERT" ? null : `${kind === "RED_ALERT" ? "red" : "amber"}-${v - high > low - v ? "high" : "low"}`;

/** The threshold bands the rule can give each reading it uses, for this patient. */
export async function bandsUsed(engine: RuleEngine, graph: JdmGraph, patient: Json, pathway: PathwayDefinition = virtualWard): Promise<BandsUsed> {
  return Object.fromEntries(await Promise.all(measurements(pathway).map(async (f) => [f.path, (await scan(engine, graph, f.path, patient, pathway)).used])));
}

/** How the pathway rule judges one reading by itself, with this patient's thresholds. An impossible reading counts as not taken. */
export async function readingBand(engine: RuleEngine, graph: JdmGraph, field: string, value: number, patient: Json, pathway: PathwayDefinition = virtualWard): Promise<ReadingBand> {
  const { outcome, problems } = await runPathway(engine, pathway, graph, alone(pathway, field, value, patient));
  if (problems.some((p) => p.path === field)) return "skip";
  const { low, high } = await scan(engine, graph, field, patient, pathway);
  return bandOf(outcome.kind, value, low, high) ?? "normal";
}

/** The way out a patient takes with this answer. */
export async function portTaken(engine: RuleEngine, graph: JdmGraph, s: CheckInStep, answer: Answer, patient: Json, pathway: PathwayDefinition = virtualWard): Promise<string> {
  if (s.type === "choice" && s.branch) return String(answer);
  if (s.type !== "measure") return "next";
  if (!isTaken(s, answer, pathway)) return "skip";
  return s.branch && !s.field.startsWith("teamOnly.") ? readingBand(engine, graph, s.field, answer as number, patient, pathway) : s.branch ? "normal" : "next";
}

/** Where a way out leads. Null when the arrow is missing. A threshold dot without an arrow uses the Normal one: the rule still raises its alert. */
export function follow(c: CheckIn, from: string, port: string): CheckInStep | "end" | null {
  const to = target(c, from, port) ?? (isBand(port) ? target(c, from, "normal") : undefined);
  return to === "end" ? "end" : c.steps.find((s) => s.id === to) ?? null;
}

export interface CheckInResult {
  outcome: Outcome;
  /** Arrows the patient took that the author marked amber or red, most urgent first. */
  alerts: { step: CheckInStep; label: string; level: AlertLevel }[];
  missing: CheckInStep[];
  /** Labels of readings taken more than once. */
  repeated: string[];
}

const URGENCY: Partial<Record<OutcomeKind, number>> = { RED_ALERT: 3, AMBER_ALERT: 2, HOLD: 1, GREEN_STABLE: 0 };
const urgency = (o: Outcome) => URGENCY[o.kind] ?? 1;

/**
 * What the care team gets. `patient` supplies the escalation plan; its readings are cleared first, so an old one can never stand in.
 * A repeat reading cannot lower the result by itself: the rule runs on each one and the most urgent is kept.
 */
export async function runCheckIn(engine: RuleEngine, graph: JdmGraph, c: CheckIn, answered: Answered[], patient: Json, pathway: PathwayDefinition = virtualWard): Promise<CheckInResult> {
  const fields = measurements(pathway);
  const taken = new Map<string, Answer[]>();
  const missing: CheckInStep[] = [];
  const alerts: CheckInResult["alerts"] = [];
  for (const { stepId, answer, port } of answered) {
    const s = c.steps.find((x) => x.id === stepId);
    if (!s) continue;
    if (s.type === "measure" ? !isTaken(s, answer, pathway) : asksSomething(s) && (answer === null || answer === "")) missing.push(s);
    else if (s.type === "measure") taken.set(s.field, [...(taken.get(s.field) ?? []), answer]);
    // The rule alone decides about thresholds, so a severity on those arrows is not read.
    const level = isBand(port) ? undefined : c.links.find((l) => l.from === stepId && l.port === port)?.severity;
    if (level === "amber" || level === "red") {
      const o = s.type === "choice" ? s.options.find((x) => x.id === answer) : undefined;
      alerts.push({ step: s, level, label: o ? o.teamLabel || o.label : port === "skip" ? "Skipped" : "Reached" });
    }
  }
  alerts.sort((a, b) => Number(b.level === "red") - Number(a.level === "red"));

  const latest = fields.reduce((acc, f) => setPath(acc, f.path, taken.get(f.path)?.at(-1) ?? null), patient);
  const earlier = fields.flatMap((f) => (taken.get(f.path) ?? []).slice(0, -1).map((v) => setPath(latest, f.path, v)));
  const outcomes = (await Promise.all([latest, ...earlier].map((input) => runPathway(engine, pathway, graph, input)))).map((r) => r.outcome);
  let outcome = outcomes.reduce((a, b) => (urgency(b) > urgency(a) ? b : a));
  const top = alerts[0];
  if (top) {
    const kind = top.level === "red" ? "RED_ALERT" : "AMBER_ALERT";
    const raised: Outcome = { ...outcome, kind, label: top.level === "red" ? "Red alert" : "Amber alert", action: `Raised by the check-in. ${top.step.name}: ${top.label}.` };
    delete raised.sla;
    if (urgency(raised) > urgency(outcome)) outcome = raised;
  }
  return { outcome, alerts, missing, repeated: [...fields, ...TEAM_ONLY].filter((f) => (taken.get(f.path)?.length ?? 0) > 1).map((f) => f.label) };
}

/** Placeholder wording and alerts to try the builder with. Not reviewed by a clinician. */
export const virtualWardCheckIn: CheckIn = {
  steps: [
    { id: "welcome", type: "message", name: "Welcome", text: "Good morning. This is your daily check-in. It takes about three minutes." },
    {
      id: "feeling", type: "choice", name: "How are you today?", text: "Do you feel better than yesterday?", branch: true,
      options: [{ id: "yes", label: "Yes", teamLabel: "Better than yesterday" }, { id: "same", label: "Same", teamLabel: "Same as yesterday" }, { id: "no", label: "No", teamLabel: "Worse than yesterday" }],
    },
    { id: "symptoms", type: "question", name: "Symptoms", text: "Sorry to hear that. What has changed?" },
    { id: "spo2", type: "measure", name: "Oxygen level", field: "telemetry.spo2", form: "device", branch: true, comment: false, help: "Warm your hands first and take off any nail varnish.", text: "Put the oximeter on your finger and sit still for one minute." },
    { id: "red-note", type: "message", name: "Low oxygen message", text: "Thank you. Please stay near your phone and finish the last two readings." },
    { id: "rest", type: "wait", name: "Rest", minutes: 15, text: "Please sit and rest. We will ask for this reading once more." },
    { id: "spo2-again", type: "measure", name: "Oxygen level again", field: "telemetry.spo2", form: "device", branch: false, comment: false, text: "Put the oximeter back on your finger and sit still for one minute." },
    { id: "rr", type: "measure", name: "Breathing rate", field: "telemetry.rr", form: "device", branch: false, comment: false, text: "Stay still while your sensor counts your breathing." },
    { id: "hr", type: "measure", name: "Heart rate", field: "telemetry.hr", form: "device", branch: false, comment: false, text: "Keep the oximeter on while it reads your heart rate." },
    { id: "thanks", type: "message", name: "Thank you", text: "That is everything for today. Thank you." },
  ],
  links: ([
    ["start", "next", "welcome"], ["welcome", "next", "feeling"],
    ["feeling", "yes", "spo2"], ["feeling", "same", "spo2"], ["feeling", "no", "symptoms", "amber"], ["symptoms", "next", "spo2"],
    ["spo2", "skip", "rr"], ["spo2", "red-low", "red-note"], ["spo2", "amber-low", "rest"], ["spo2", "normal", "rr"],
    ["red-note", "next", "rr"], ["rest", "next", "spo2-again"], ["spo2-again", "skip", "rr"], ["spo2-again", "next", "rr"],
    ["rr", "skip", "hr"], ["rr", "next", "hr"], ["hr", "skip", "thanks"], ["hr", "next", "thanks"], ["thanks", "next", "end"],
  ] as [string, string, string, Severity?][]).map(([from, port, to, severity]) => ({ from, port, to, ...(severity ? { severity } : {}) })),
  positions: {
    start: { x: 147, y: 0 }, welcome: { x: 80, y: 80 }, feeling: { x: 80, y: 190 }, symptoms: { x: 440, y: 310 }, spo2: { x: 80, y: 430 },
    "red-note": { x: 740, y: 430 }, rest: { x: 440, y: 550 }, "spo2-again": { x: 440, y: 660 }, rr: { x: 80, y: 790 }, hr: { x: 80, y: 920 }, thanks: { x: 80, y: 1050 }, end: { x: 147, y: 1160 },
  },
};
