/** Rule versions and their life cycle up to submission. MOD-02 calls these from the editor and simulator. */
import { assertEnvelopeIntegrity, canonicalSha256, graphHash, type CsoGuardrailEnvelope, type JdmGraph, type RuleLifecycleStatus, type VtxRuleEnvelope } from "@vtx/rules-core";
import { appendAudit } from "./audit.js";
import type { Db, Queryable } from "./db.js";
import { GovernanceError } from "./errors.js";
import { normaliseRegistration, requirePermission, type StaffUser } from "./rbac.js";

/** HAZ-VTX-001 control: the synthetic safety suite has 18 mandatory cases. */
export const MIN_SAFETY_CASES = 18;
/** Verada Health Ltd supplies the platform and owns the clinical rules (D4). */
export const RULE_OWNER_ORG = "verada-health-ltd";
/** Organisations whose clinicians may read the owner's pathways, drafts included, because they help to write them (ADR 0015). */
const RULE_READER_ORGS = [RULE_OWNER_ORG, "verada-clinics-ltd"];
/** Reading only. Saving, sending and signing still need the owning organisation and the matching role. */
export const canReadRules = (u: { orgIds: string[] }) => u.orgIds.some((o) => RULE_READER_ORGS.includes(o));

export interface Verification {
  testSuiteId: string;
  totalCases: number;
  passedCases: number;
  simulatorReportHash: string;
  verifiedAtUtc: string;
  /** Hash of the graph that was tested. Null on imported releases, whose envelopes do not record it. */
  jdmGraphSha256: string | null;
  /** Hash of the rest of the pathway that was tested, when it is a written one. */
  pathwaySha256?: string | null;
}

export interface RuleVersion {
  ruleId: string;
  semanticVersion: string;
  ownerOrg: string;
  status: RuleLifecycleStatus;
  authoredBy: { name: string; registration: string; role: string };
  authoredAtUtc: string;
  changeSummary: string;
  contributors: string[];
  guardrailEnvelope: CsoGuardrailEnvelope | null;
  jdmGraph: JdmGraph;
  jdmSha256: string;
  verification: Verification | null;
  hazardLogId: string | null;
  safetyRationale: string | null;
  submittedAtUtc: string | null;
  csoApproval: VtxRuleEnvelope["csoApproval"] | null;
  /** The rest of a pathway written in the configurator. Null for the rules from Verada's own documents. */
  pathwayContent: Record<string, unknown> | null;
  pathwaySha256: string | null;
}

const COLUMNS = `rule_id AS "ruleId", semantic_version AS "semanticVersion", owner_org AS "ownerOrg", status,
  authored_by AS "authoredBy", authored_at AS "authoredAtUtc", change_summary AS "changeSummary", contributors,
  guardrail_envelope AS "guardrailEnvelope", jdm_graph AS "jdmGraph", jdm_sha256 AS "jdmSha256", verification,
  hazard_log_id AS "hazardLogId", safety_rationale AS "safetyRationale", submitted_at AS "submittedAtUtc", cso_approval AS "csoApproval",
  pathway_content AS "pathwayContent", pathway_sha256 AS "pathwaySha256"`;

const json = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v));

/** Ids become file names and Git tags, so the format is strict. */
export function assertRuleRef(ruleId: string, semanticVersion: string): void {
  if (!/^[A-Z0-9](?:[A-Z0-9-]{1,58}[A-Z0-9])$/.test(ruleId) || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(semanticVersion)) {
    throw new GovernanceError(422, "INVALID_RULE_REFERENCE", "Rule id must be capital letters, digits and hyphens; version must be like 1.2.3.");
  }
}

export function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number)) as [number[], number[]];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}

export async function findVersion(q: Queryable, ruleId: string, semanticVersion: string, lock = false): Promise<RuleVersion | null> {
  const [row] = await q.query<RuleVersion>(
    `SELECT ${COLUMNS} FROM rule_versions WHERE rule_id = $1 AND semantic_version = $2 ${lock ? "FOR UPDATE" : ""}`, [ruleId, semanticVersion]);
  return row ?? null;
}

export async function getVersion(q: Queryable, ruleId: string, semanticVersion: string, lock = false): Promise<RuleVersion> {
  const row = await findVersion(q, ruleId, semanticVersion, lock);
  if (!row) throw new GovernanceError(404, "RULE_NOT_FOUND", `${ruleId} v${semanticVersion} was not found.`);
  return row;
}

export async function liveVersion(q: Queryable, ruleId: string, lock = false): Promise<RuleVersion | null> {
  const [row] = await q.query<RuleVersion>(
    `SELECT ${COLUMNS} FROM rule_versions WHERE rule_id = $1 AND status = 'APPROVED_ACTIVE' ${lock ? "FOR UPDATE" : ""}`, [ruleId]);
  return row ?? null;
}

export async function listVersions(q: Queryable, statuses: RuleLifecycleStatus[]): Promise<RuleVersion[]> {
  return q.query<RuleVersion>(
    `SELECT ${COLUMNS} FROM rule_versions WHERE status = ANY(SELECT jsonb_array_elements_text($1::text::jsonb)) ORDER BY rule_id, semantic_version`, [JSON.stringify(statuses)]);
}

export function toEnvelope(v: RuleVersion): VtxRuleEnvelope {
  const ver = v.verification;
  return {
    vtxEnvelopeVersion: "1.2", ruleId: v.ruleId, semanticVersion: v.semanticVersion, status: v.status,
    ...(v.guardrailEnvelope ? { csoGuardrailEnvelope: v.guardrailEnvelope } : {}),
    authoringAudit: {
      authoredBy: v.authoredBy.name, registration: v.authoredBy.registration, role: v.authoredBy.role,
      authoredAtUtc: v.authoredAtUtc, changeSummary: v.changeSummary,
    },
    ...(ver ? { verificationAudit: { testSuiteId: ver.testSuiteId, totalCases: ver.totalCases, passedCases: ver.passedCases, simulatorReportHash: ver.simulatorReportHash, verifiedAtUtc: ver.verifiedAtUtc } } : {}),
    ...(v.csoApproval ? { csoApproval: v.csoApproval } : {}),
    ...(v.pathwayContent ? { pathwayContent: v.pathwayContent } : {}),
    jdmGraph: v.jdmGraph,
  };
}

/**
 * Loads signed envelopes from rules/released. Fails closed on a bad hash. The highest version of each rule goes live.
 * An envelope does not say which graph its simulator tested, so an imported rule cannot run on patients (see runProblem).
 * `testedHere` is for demo data whose suite the caller has just run on these exact graphs.
 */
export async function importReleased(db: Db, envelopes: VtxRuleEnvelope[], opts: { testedHere?: boolean } = {}): Promise<void> {
  const hashes = envelopes.map((e) => { assertRuleRef(e.ruleId, e.semanticVersion); return assertEnvelopeIntegrity(e); });
  await db.tx(async (q) => {
    for (const [i, env] of envelopes.entries()) {
      const existing = await findVersion(q, env.ruleId, env.semanticVersion);
      if (existing) {
        if (existing.jdmSha256 !== hashes[i]) throw new GovernanceError(500, "RELEASE_MISMATCH", `${env.ruleId} v${env.semanticVersion} on disk differs from the database.`);
        continue;
      }
      const newest = !envelopes.some((o) => o.ruleId === env.ruleId && compareVersions(o.semanticVersion, env.semanticVersion) > 0);
      const live = newest && !(await liveVersion(q, env.ruleId));
      const { authoringAudit: a, verificationAudit: ver } = env;
      await insert(q, {
        ruleId: env.ruleId, semanticVersion: env.semanticVersion, ownerOrg: RULE_OWNER_ORG, status: live ? "APPROVED_ACTIVE" : "SUPERSEDED",
        authoredBy: { name: a.authoredBy, registration: a.registration, role: a.role }, authoredAtUtc: a.authoredAtUtc, changeSummary: a.changeSummary,
        contributors: [a.registration], guardrailEnvelope: env.csoGuardrailEnvelope ?? null, jdmGraph: env.jdmGraph, jdmSha256: hashes[i]!,
        verification: ver ? { ...ver, simulatorReportHash: ver.simulatorReportHash ?? "", jdmGraphSha256: opts.testedHere ? hashes[i]! : null, pathwaySha256: env.csoApproval!.pathwaySha256 ?? null } : null,
        hazardLogId: env.csoApproval!.hazardLogId, safetyRationale: null, submittedAtUtc: null, csoApproval: env.csoApproval!,
        pathwayContent: env.pathwayContent ?? null, pathwaySha256: env.csoApproval!.pathwaySha256 ?? null,
      });
      await appendAudit(q, {
        type: "SIGNED_RELEASE_IMPORTED", orgId: RULE_OWNER_ORG, actor: { system: "release-import" },
        subject: { ruleId: env.ruleId, semanticVersion: env.semanticVersion }, detail: { jdmGraphSha256: hashes[i], live },
      });
    }
  });
}

async function insert(q: Queryable, v: RuleVersion): Promise<void> {
  await q.query(
    `INSERT INTO rule_versions (rule_id, semantic_version, owner_org, status, authored_by, authored_at, change_summary, contributors,
       guardrail_envelope, jdm_graph, jdm_sha256, verification, hazard_log_id, safety_rationale, submitted_at, cso_approval, pathway_content, pathway_sha256)
     VALUES ($1,$2,$3,$4,$5::text::jsonb,$6,$7,$8::text::jsonb,$9::text::jsonb,$10::text::jsonb,$11,$12::text::jsonb,$13,$14,$15,$16::text::jsonb,$17::text::jsonb,$18)`,
    [v.ruleId, v.semanticVersion, v.ownerOrg, v.status, json(v.authoredBy), v.authoredAtUtc, v.changeSummary, json(v.contributors),
      json(v.guardrailEnvelope), json(v.jdmGraph), v.jdmSha256, json(v.verification), v.hazardLogId, v.safetyRationale, v.submittedAtUtc, json(v.csoApproval), json(v.pathwayContent), v.pathwaySha256]);
}

export interface DraftInput {
  ruleId: string; semanticVersion: string; changeSummary: string; jdmGraph: JdmGraph; guardrailEnvelope?: CsoGuardrailEnvelope | null;
  /** Hash of the draft the author started from, or null if the version must not exist yet. Stops one author overwriting another. */
  expectedSha256?: string | null;
  /** The rest of a written pathway, and everyone else who has worked on it. None of them can sign it. */
  pathwayContent?: Record<string, unknown>;
  contributors?: string[];
}

/** Creates or updates a draft (FR-13, FR-14). Editing clears earlier test evidence. */
export async function saveDraft(db: Db, author: StaffUser, input: DraftInput): Promise<RuleVersion> {
  requirePermission(author, "rule:author");
  assertRuleRef(input.ruleId, input.semanticVersion);
  if (input.changeSummary.trim().length < 10) throw new GovernanceError(422, "CHANGE_SUMMARY_REQUIRED", "Describe the change in at least 10 characters.");
  const role = author.roles.find((r) => r === "PATHWAY_AUTHOR" || r === "SPECIALTY_AUTHOR")!;
  return db.tx(async (q) => {
    const old = await findVersion(q, input.ruleId, input.semanticVersion, true);
    if (input.expectedSha256 !== undefined && input.expectedSha256 !== (old?.jdmSha256 ?? null)) {
      throw new GovernanceError(409, "CHANGED_SINCE_OPENED", "Someone else saved this rule after you opened it. Open the latest version and make your change there.");
    }
    if (old && old.status !== "DRAFT" && old.status !== "VERIFIED") {
      throw new GovernanceError(409, "VERSION_LOCKED", `${input.ruleId} v${input.semanticVersion} is ${old.status} and cannot be edited. Start a new version.`);
    }
    if (old) await q.query("DELETE FROM rule_versions WHERE rule_id = $1 AND semantic_version = $2", [input.ruleId, input.semanticVersion]);
    const contributors = [...new Set([...(old?.contributors ?? []), ...(input.contributors ?? []), author.registration])];
    await insert(q, {
      ruleId: input.ruleId, semanticVersion: input.semanticVersion, ownerOrg: RULE_OWNER_ORG, status: "DRAFT",
      authoredBy: { name: author.name, registration: author.registration, role }, authoredAtUtc: new Date().toISOString(), changeSummary: input.changeSummary.trim(),
      contributors, guardrailEnvelope: input.guardrailEnvelope ?? null, jdmGraph: input.jdmGraph, jdmSha256: graphHash(input.jdmGraph),
      verification: null, hazardLogId: null, safetyRationale: null, submittedAtUtc: null, csoApproval: null,
      pathwayContent: input.pathwayContent ?? null, pathwaySha256: input.pathwayContent ? canonicalSha256(input.pathwayContent) : null,
    });
    const saved = await getVersion(q, input.ruleId, input.semanticVersion);
    await appendAudit(q, {
      type: "DRAFT_SAVED", orgId: RULE_OWNER_ORG, actor: author, subject: { ruleId: input.ruleId, semanticVersion: input.semanticVersion },
      detail: { jdmGraphSha256: saved.jdmSha256, ...(saved.pathwaySha256 ? { pathwaySha256: saved.pathwaySha256 } : {}), changeSummary: saved.changeSummary },
    });
    return saved;
  });
}

/**
 * Stores a simulator result. Server-side callers only: never expose this as a
 * route that accepts pass counts from a browser.
 */
export async function recordVerification(db: Db, ruleId: string, semanticVersion: string, result: Verification): Promise<void> {
  await db.tx(async (q) => {
    const v = await getVersion(q, ruleId, semanticVersion, true);
    if (v.status !== "DRAFT" && v.status !== "VERIFIED") throw new GovernanceError(409, "VERSION_LOCKED", `This version is ${v.status}.`);
    if (result.jdmGraphSha256 !== v.jdmSha256 || (result.pathwaySha256 ?? null) !== v.pathwaySha256) throw new GovernanceError(409, "EVIDENCE_FOR_OTHER_GRAPH", "The simulator tested a different version of this graph.");
    const passed = evidenceProblem({ ...v, verification: result }) === null;
    await q.query("UPDATE rule_versions SET verification = $3::text::jsonb, status = $4 WHERE rule_id = $1 AND semantic_version = $2",
      [ruleId, semanticVersion, json(result), passed ? "VERIFIED" : "DRAFT"]);
    await appendAudit(q, {
      type: "SIMULATOR_RESULT", orgId: RULE_OWNER_ORG, actor: { system: "simulator" }, subject: { ruleId, semanticVersion }, detail: { ...result },
    });
  });
}

/** Null when the simulator evidence is complete and belongs to this exact graph. */
export function evidenceProblem(v: RuleVersion): string | null {
  const e = v.verification;
  if (!e) return "No simulator evidence is attached.";
  if (e.totalCases < MIN_SAFETY_CASES) return `The safety suite ran ${e.totalCases} cases; at least ${MIN_SAFETY_CASES} are required.`;
  if (e.passedCases !== e.totalCases) return `Only ${e.passedCases} of ${e.totalCases} safety cases passed.`;
  if (!e.simulatorReportHash || e.jdmGraphSha256 !== v.jdmSha256 || (e.pathwaySha256 ?? null) !== v.pathwaySha256) return "The simulator evidence is not tied to this exact graph.";
  return null;
}

/** Pre-CSO gate (FR-19, FR-20, FR-21, US-08). */
export async function submitForReview(db: Db, author: StaffUser, ruleId: string, semanticVersion: string, safetyRationale: string): Promise<RuleVersion> {
  requirePermission(author, "rule:submit");
  return db.tx(async (q) => {
    const v = await getVersion(q, ruleId, semanticVersion, true);
    if (v.status !== "DRAFT" && v.status !== "VERIFIED") throw new GovernanceError(409, "VERSION_LOCKED", `This version is already ${v.status}.`);
    const problem = evidenceProblem(v) ?? (v.status === "VERIFIED" ? null : "This draft was returned. Run the safety suite again before resubmitting.");
    if (problem) throw new GovernanceError(422, "EVIDENCE_INCOMPLETE", problem);
    if (safetyRationale.trim().length < 15) throw new GovernanceError(422, "RATIONALE_REQUIRED", "Say what could go wrong for the patient and how this prevents it, in at least 15 characters.");
    const contributors = v.contributors.map(normaliseRegistration).includes(normaliseRegistration(author.registration)) ? v.contributors : [...v.contributors, author.registration];
    await q.query(`UPDATE rule_versions SET status = 'PENDING_CSO_REVIEW', hazard_log_id = NULL, safety_rationale = $3, submitted_at = $4, contributors = $5::text::jsonb
      WHERE rule_id = $1 AND semantic_version = $2`, [ruleId, semanticVersion, safetyRationale.trim(), new Date().toISOString(), json(contributors)]);
    await appendAudit(q, {
      type: "SUBMITTED_FOR_CSO_REVIEW", orgId: RULE_OWNER_ORG, actor: author, subject: { ruleId, semanticVersion }, detail: { jdmGraphSha256: v.jdmSha256 },
    });
    return getVersion(q, ruleId, semanticVersion);
  });
}

/** False when what is stored is no longer what was hashed: the rules, or the rest of a written pathway. */
export const matchesItsHashes = (v: RuleVersion) =>
  graphHash(v.jdmGraph) === v.jdmSha256 && (v.pathwayContent ? canonicalSha256(v.pathwayContent) : null) === v.pathwaySha256;

/** True when the stored version is exactly what the CSO signed. */
export const isAsSigned = (v: RuleVersion) =>
  matchesItsHashes(v) && v.jdmSha256 === v.csoApproval?.jdmGraphSha256 && v.pathwaySha256 === (v.csoApproval.pathwaySha256 ?? null);

/**
 * Why a signed version must not run on patients, or null when it may (FR-28). Checked before every
 * evaluation and before a rollback. The stored graph is hashed again each time.
 */
export function runProblem(v: RuleVersion): string | null {
  if (!v.csoApproval) return "It has no CSO approval.";
  if (!isAsSigned(v)) return "It does not match the hash the CSO signed.";
  return evidenceProblem(v);
}
