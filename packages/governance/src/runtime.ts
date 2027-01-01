/**
 * Runs the live signed rule on a patient (FR-28 to FR-30, US-11).
 *
 * The live version is read from the database for every evaluation. A release or
 * rollback therefore takes effect on the next evaluation, on every server, with
 * nothing to restart or refresh. An evaluation already running finishes on the
 * version it started with, and is recorded against that version.
 */
import { randomUUID } from "node:crypto";
import type { JdmGraph } from "@vtx/rules-core";
import { recordAudit } from "./audit.js";
import type { Db } from "./db.js";
import { GovernanceError } from "./errors.js";
import { requirePermission, type StaffUser } from "./rbac.js";
import { compareVersions, isAsSigned, listVersions, liveVersion, runProblem, RULE_OWNER_ORG, type RuleVersion } from "./rules-store.js";

export interface EvaluatorResult {
  outcome: { kind: string; label: string; action: string; sla?: string; decidedBy: string; cautions: string[] };
  matched: { nodeName: string; ruleId: string; rowNumber: number }[];
  ruleOutput: Record<string, unknown>;
}
/** The engine and the data-quality gate. Null: this rule has no gate, so it must not run. */
export type Evaluator = (v: RuleVersion) => ((graph: JdmGraph, input: Record<string, unknown>) => Promise<EvaluatorResult>) | null;
/** Commits to the patient's record. decisionId is the same on every retry, so the record can drop duplicates. */
export type RecordWriter = (d: Decision) => Promise<{ compositionUid: string }>;

export interface EvaluationRequest {
  orgId: string; patientRef: string; episodeRef: string | null; ruleId: string; input: Record<string, unknown>;
  requestedBy: { userId: string; registration: string };
}
export interface Decision extends EvaluationRequest, EvaluatorResult {
  decisionId: string; semanticVersion: string; verifiedJdmSha256: string; evaluatedAtUtc: string; latencyMs: number;
}
export interface RecordedDecision extends Decision {
  /** Null while the record is unreachable. The decision is kept and sent again. */
  compositionUid: string | null;
}

export interface LedgerVersion {
  semanticVersion: string; status: "APPROVED_ACTIVE" | "SUPERSEDED"; jdmGraphSha256: string; signedBy: string; signedAtUtc: string; gitReleaseTag: string;
  tests: string | null; runProblem: string | null; canRollBackTo: boolean; hazardLogId: string | null;
}
export interface ProductionRule { ruleId: string; /** Written pathways have a name. */ name: string | null; live: LedgerVersion | null; versions: LedgerVersion[] }
export interface StreamItem {
  seq: number; decisionId: string; atUtc: string; patientRef: string | null; ruleId: string; semanticVersion: string; jdmGraphSha256: string;
  matched: string | null; outcome: string; kind: string; compositionUid: string | null; latencyMs: number;
}

export class RuntimeService {
  constructor(private readonly db: Db, private readonly evaluator: Evaluator, private readonly write: RecordWriter) {}

  async evaluate(req: EvaluationRequest): Promise<RecordedDecision> {
    const started = performance.now();
    const v = await liveVersion(this.db, req.ruleId);
    if (!v) throw new GovernanceError(503, "NO_LIVE_RULE", `${req.ruleId} has no live version. A clinician must assess this patient.`);
    const run = this.evaluator(v);
    const tampered = v.csoApproval && !isAsSigned(v);
    const problem = runProblem(v) ?? (run ? null : "It has no data-quality gate.");
    if (problem || !run) {
      await recordAudit(this.db, {
        type: tampered ? "RULE_TAMPERING_BLOCKED" : "RULE_RUN_BLOCKED", priority: "HIGH", orgId: req.orgId, actor: { system: "rule-runtime" },
        subject: { ruleId: v.ruleId, semanticVersion: v.semanticVersion }, detail: { reason: problem },
      });
      throw new GovernanceError(tampered ? 500 : 503, tampered ? "CRYPTOGRAPHIC_INTEGRITY_ERROR" : "RULE_BLOCKED", `${v.ruleId} v${v.semanticVersion} was not run. ${problem} A clinician must assess this patient.`);
    }
    const result = await run(v.jdmGraph, req.input);
    const decision: Decision = {
      ...req, ...result, decisionId: `dec-${randomUUID()}`, semanticVersion: v.semanticVersion, verifiedJdmSha256: v.jdmSha256,
      evaluatedAtUtc: new Date().toISOString(), latencyMs: Math.round((performance.now() - started) * 100) / 100,
    };
    await this.db.query(
      "INSERT INTO rule_decisions (decision_id, org_id, patient_ref, rule_id, semantic_version, jdm_sha256, content, at_utc) VALUES ($1,$2,$3,$4,$5,$6,$7::text::jsonb,$8)",
      [decision.decisionId, req.orgId, req.patientRef, v.ruleId, v.semanticVersion, v.jdmSha256, JSON.stringify(decision), decision.evaluatedAtUtc]);
    // An urgent result must still reach the clinician when the record is down.
    const compositionUid = await this.record(decision).catch((e: Error) => { console.error("Patient record not written, will retry:", decision.decisionId, e.message); return null; });
    return { ...decision, compositionUid };
  }

  private async record(d: Decision): Promise<string> {
    const { compositionUid } = await this.write(d);
    await this.db.query("INSERT INTO decision_records (decision_id, composition_uid, recorded_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [d.decisionId, compositionUid, new Date().toISOString()]);
    return compositionUid;
  }

  /** Sends decisions the record has not accepted yet, oldest first. The minute's grace avoids racing one still being written. */
  async retryUnrecorded(graceMs = 60_000): Promise<{ sent: number; waiting: number }> {
    const rows = await this.db.query<{ content: Decision }>(
      `SELECT d.content FROM rule_decisions d LEFT JOIN decision_records r USING (decision_id)
       WHERE r.decision_id IS NULL AND d.at_utc <= $1 ORDER BY d.seq LIMIT 200`, [new Date(Date.now() - graceMs).toISOString()]);
    let sent = 0;
    let failedInARow = 0;
    for (const { content } of rows) {
      try { await this.record(content); sent++; failedInARow = 0; } catch { if (++failedInARow === 5) break; } // still down: try again next time
    }
    return { sent, waiting: rows.length - sent };
  }

  /** Every rule with a signed version, its live version and its history. */
  async production(u: StaffUser): Promise<ProductionRule[]> {
    requirePermission(u, "rule:read");
    const all = await listVersions(this.db, ["APPROVED_ACTIVE", "SUPERSEDED"]);
    return [...new Set(all.map((v) => v.ruleId))].map((ruleId) => {
      const mine = all.filter((v) => v.ruleId === ruleId).sort((a, b) => compareVersions(b.semanticVersion, a.semanticVersion));
      const live = mine.find((v) => v.status === "APPROVED_ACTIVE");
      const versions = mine.map((v) => this.ledger(v, live));
      const name = (live ?? mine[0])?.pathwayContent?.name;
      return { ruleId, name: typeof name === "string" ? name : null, live: versions.find((v) => v.status === "APPROVED_ACTIVE") ?? null, versions };
    });
  }

  private ledger(v: RuleVersion, live: RuleVersion | undefined): LedgerVersion {
    const problem = runProblem(v) ?? (this.evaluator(v) ? null : "It has no data-quality gate.");
    const a = v.csoApproval!;
    return {
      semanticVersion: v.semanticVersion, status: v.status as LedgerVersion["status"], jdmGraphSha256: v.jdmSha256, signedBy: a.signedBy, signedAtUtc: a.signedAtUtc,
      gitReleaseTag: a.gitReleaseTag, tests: v.verification && `${v.verification.passedCases}/${v.verification.totalCases}`, runProblem: problem,
      canRollBackTo: !problem && !!live && compareVersions(v.semanticVersion, live.semanticVersion) < 0,
      hazardLogId: v.hazardLogId ?? a.hazardLogId ?? null,
    };
  }

  /** Latest decisions. Patient references are shown only to staff of the organisation caring for that patient. */
  async stream(u: StaffUser, limit = 50): Promise<{ items: StreamItem[]; unrecorded: number }> {
    requirePermission(u, "audit:read");
    const seesAll = u.orgIds.includes(RULE_OWNER_ORG);
    const orgs = JSON.stringify(u.orgIds);
    const rows = await this.db.query<{ seq: string | number; org_id: string; content: Decision; composition_uid: string | null }>(
      `SELECT d.seq, d.org_id, d.content, r.composition_uid FROM rule_decisions d LEFT JOIN decision_records r USING (decision_id)
       WHERE $1 OR d.org_id = ANY(SELECT jsonb_array_elements_text($2::text::jsonb)) ORDER BY d.seq DESC LIMIT $3`, [seesAll, orgs, limit]);
    const [n] = await this.db.query<{ n: string | number }>(
      `SELECT count(*) AS n FROM rule_decisions d LEFT JOIN decision_records r USING (decision_id)
       WHERE r.decision_id IS NULL AND ($1 OR d.org_id = ANY(SELECT jsonb_array_elements_text($2::text::jsonb)))`, [seesAll, orgs]);
    return {
      unrecorded: Number(n!.n),
      items: rows.map(({ seq, org_id, content: c, composition_uid }) => ({
        seq: Number(seq), decisionId: c.decisionId, atUtc: c.evaluatedAtUtc, patientRef: u.orgIds.includes(org_id) ? c.patientRef : null,
        ruleId: c.ruleId, semanticVersion: c.semanticVersion, jdmGraphSha256: c.verifiedJdmSha256, matched: c.matched.map((m) => m.ruleId || `row ${m.rowNumber}`).join(", ") || null,
        outcome: c.outcome.label, kind: c.outcome.kind, compositionUid: composition_uid, latencyMs: c.latencyMs,
      })),
    };
  }
}
