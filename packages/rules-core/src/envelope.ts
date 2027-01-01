/** .vtx.json v1.2 envelope types and integrity check (FR-28). */
import { canonicalSha256 } from "./canonical.js";
import { normaliseJdmGraph } from "./normalise.js";

export type RuleLifecycleStatus =
  | "DRAFT" | "VERIFIED" | "PENDING_CSO_REVIEW" | "APPROVED_ACTIVE" | "SUPERSEDED" | "REJECTED";

export interface JdmGraph {
  contentType: "application/vnd.gorules.decision";
  nodes: Record<string, unknown>[];
  edges: Record<string, unknown>[];
}

export interface CsoGuardrailEnvelope {
  spo2RedMin: number;
  spo2RedMax: number;
  rrAmberMin: number;
  rrAmberMax: number;
}

export interface VtxRuleEnvelope {
  vtxEnvelopeVersion: "1.2";
  ruleId: string;
  semanticVersion: string;
  status: RuleLifecycleStatus;
  csoGuardrailEnvelope?: CsoGuardrailEnvelope;
  authoringAudit: {
    authoredBy: string;
    registration: string;
    role: string;
    authoredAtUtc: string;
    changeSummary: string;
  };
  verificationAudit?: {
    testSuiteId: string;
    totalCases: number;
    passedCases: number;
    simulatorReportHash?: string;
    verifiedAtUtc: string;
  };
  csoApproval?: {
    signedBy: string;
    registration: string;
    signedAtUtc: string;
    mfaMethod: "WEBAUTHN_FIDO2";
    hazardLogId: string;
    attestation: string;
    jdmGraphSha256: string;
    gitReleaseTag: string;
    /** Only for a pathway written in the configurator: what the CSO signed besides the rules. */
    pathwaySha256?: string;
  };
  /** Everything else in a pathway written in the configurator: readings, limits, check-in, follow-up and safety tests. */
  pathwayContent?: Record<string, unknown>;
  jdmGraph: JdmGraph;
}

export class CryptographicIntegrityError extends Error {
  readonly statusCode = 500;
  constructor(readonly ruleId: string, readonly expected: string, readonly actual: string) {
    super(`Rule ${ruleId} failed SHA-256 verification. Expected ${expected}, computed ${actual}. Execution blocked.`);
    this.name = "CryptographicIntegrityError";
  }
}

/** Hash of the graph exactly as stored. Signed envelopes are checked with this. */
export function graphHash(graph: JdmGraph): string {
  return canonicalSha256(graph);
}

/** Hash after removing editor defaults. Use this to compare drafts with releases. */
export function normalisedGraphHash(graph: JdmGraph): string {
  return canonicalSha256(normaliseJdmGraph(graph));
}

/** Fail closed: throws unless the envelope is signed and its graph matches the signature. */
export function assertEnvelopeIntegrity(env: VtxRuleEnvelope): string {
  if (!env.csoApproval) {
    throw new CryptographicIntegrityError(env.ruleId, "<csoApproval missing>", graphHash(env.jdmGraph));
  }
  const actual = graphHash(env.jdmGraph);
  if (actual !== env.csoApproval.jdmGraphSha256) {
    throw new CryptographicIntegrityError(env.ruleId, env.csoApproval.jdmGraphSha256, actual);
  }
  const content = env.pathwayContent ? canonicalSha256(env.pathwayContent) : undefined;
  if (content !== env.csoApproval.pathwaySha256) {
    throw new CryptographicIntegrityError(env.ruleId, env.csoApproval.pathwaySha256 ?? "<no pathway content signed>", content ?? "<pathway content missing>");
  }
  return actual;
}
