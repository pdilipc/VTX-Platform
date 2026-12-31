/** The four MDT tracks (MDT-FR-03) and what the board needs to know about a patient. No server imports, so the portal can use it. */
import { findInputProblems, setPath, sleep, type InputField, type Json } from "@vtx/mod-02-pathways";
import { usable, type CheckCode, type Results } from "./readiness.js";

export const SLEEP_RULE_ID = sleep.ruleId;
export type Track = 1 | 2 | 3 | 4;
export const TRACKS: Record<Track, string> = { 1: "Urgent", 2: "COMISA, stabilise first", 3: "Airway", 4: "Non-OSA" };
export const TRACK_IDS = [1, 2, 3, 4] as const;

/** Results recorded on the MDT list that the sleep rule reads. ODI is shown to the MDT, but the rule does not use it. */
const FROM_RESULTS: Partial<Record<CheckCode, string>> = { bmi: "vitals.bmi", awakeSpo2: "vitals.awakeSpo2", ahi: "diagnostics.ahi", venousHco3: "labs.venousHco3", ferritin: "labs.ferritin" };
export const RULE_RESULTS = Object.keys(FROM_RESULTS) as CheckCode[];
/** Everything else the rule reads. Staff enter it on the case until MOD-03 collects the questionnaires. */
export const ASSESSMENT_FIELDS: InputField[] = sleep.fields.filter((f) => !Object.values(FROM_RESULTS).includes(f.path));

/** Answers by field path. Null: not known. It is passed on as missing, never as normal. */
export type Answers = Record<string, number | boolean | string | null>;

/** Why these answers cannot be saved, or null. Every question needs an answer or "not known". */
export function answersProblem(a: Answers): string | null {
  const known = new Set(ASSESSMENT_FIELDS.map((f) => f.path));
  const extra = Object.keys(a).find((k) => !known.has(k));
  if (extra) return `Unknown question: ${extra}.`;
  const left = ASSESSMENT_FIELDS.filter((f) => a[f.path] === undefined);
  if (left.length) return `Answer every question, or choose "Not known": ${left.map((f) => f.label).join(", ")}.`;
  const bad = findInputProblems(ASSESSMENT_FIELDS, toInput(a, {})).filter((p) => p.reason === "impossible value");
  return bad.length ? `Not possible: ${bad.map((p) => p.label).join(", ")}.` : null;
}

export function toInput(a: Answers, results: Results): Json {
  let input: Json = {};
  for (const f of ASSESSMENT_FIELDS) input = setPath(input, f.path, a[f.path] ?? null);
  for (const code of RULE_RESULTS) input = setPath(input, FROM_RESULTS[code]!, usable(results[code]));
  return input;
}

export interface AdviceResult {
  /** SIGNED: the live signed rule. DRAFT: an unsigned candidate, on made-up patients only. NONE: no rule could run. */
  source: "SIGNED" | "DRAFT" | "NONE";
  kind: "TRACK_URGENT" | "TRACK" | "NOT_ELIGIBLE" | "HOLD" | "NOT_RUN";
  /** Null: the rule gave no track, so the team chooses one. */
  track: Track | null;
  label: string; action: string; sla: string | null; cautions: string[]; details: { label: string; value: string }[];
  ruleId: string; semanticVersion: string | null; jdmGraphSha256: string | null; compositionUid: string | null;
}
export const trackOf = (label: string): Track | null => {
  const n = Number(/^Track ([1-4])\b/.exec(label)?.[1]);
  return n ? n as Track : null;
};
