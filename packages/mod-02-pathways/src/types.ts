import type { JdmGraph } from "@vtx/rules-core";

export type Json = Record<string, any>;

/** The part of @gorules/zen-engine we use. Node (native) and browser (WebAssembly) builds both satisfy it. */
export interface RuleEngine {
  createDecision(graph: any): {
    evaluate(input: any, opts?: any): Promise<{ performance: string; result: any; trace?: any }>;
  };
}

export type InputField = {
  path: string;
  label: string;
  group: string;
  unit?: string;
} & (
  | { kind: "number"; step?: number; min: number; max: number } // min/max are what is possible, not what is normal
  | { kind: "boolean" }
  | { kind: "choice"; options: string[] }
);

export type OutcomeKind =
  | "RED_ALERT" | "AMBER_ALERT" | "GREEN_STABLE"
  | "TRACK" | "TRACK_URGENT" | "NOT_ELIGIBLE"
  | "HOLD";

export interface Outcome {
  kind: OutcomeKind;
  /** Tier or track as the clinician reads it. */
  label: string;
  action: string;
  sla?: string;
  /** "RULE" when the graph's own answer stands, "RUNTIME_GATE" when the data-quality gate held it. */
  decidedBy: "RULE" | "RUNTIME_GATE";
  /** Other things the rule returned that the clinician should see. */
  details: { label: string; value: string }[];
  cautions: string[];
}

export interface TestPatient { name: string; input: Json }

export interface SafetyCase {
  id: string;
  name: string;
  hazardId: string;
  input: Json;
  expected: string;
  passes(outcome: Outcome, ruleOutput: Json): boolean;
}

export interface PathwayDefinition {
  /** "virtual-ward", "sleep", or the id of a pathway a clinician wrote. */
  key: string;
  name: string;
  ruleId: string;
  fields: InputField[];
  patients: TestPatient[];
  suiteId: string;
  cases: SafetyCase[];
  /** Turns raw rule output into an outcome. `problems` lists missing or impossible inputs. */
  interpret(ruleOutput: Json, input: Json, problems: InputProblem[]): Outcome;
}

export interface InputProblem { path: string; label: string; reason: "missing" | "impossible value" }

export interface MatchedRow { nodeId: string; nodeName: string; ruleId: string; rowNumber: number }

export interface PathwayRun {
  outcome: Outcome;
  ruleOutput: Json;
  problems: InputProblem[];
  matched: MatchedRow[];
  trace: Json;
  performance: string;
  latencyMs: number;
  jdmGraphSha256: string;
}

export interface SafetyReport {
  testSuiteId: string;
  totalCases: number;
  passedCases: number;
  jdmGraphSha256: string;
  simulatorReportHash: string;
  verifiedAtUtc: string;
  averageLatencyMs: number;
  rows: { id: string; name: string; hazardId: string; expected: string; actual: string; decidedBy: Outcome["decidedBy"]; passed: boolean }[];
}

export type { JdmGraph };
