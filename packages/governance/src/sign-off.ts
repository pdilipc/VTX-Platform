/**
 * CSO review and sign-off (FR-22 to FR-27, US-09, US-10).
 *
 * The security key signs a challenge that is the SHA-256 of the full sign-off
 * payload: rule, version, graph hash, guardrail envelope, simulator report,
 * hazard, the live version it was compared with, and the attestation text. The
 * key's signature is therefore over what the CSO approved, and can be checked
 * again later from the stored evidence.
 */
import { createHash, randomUUID } from "node:crypto";
import { generateAuthenticationOptions, verifyAuthenticationResponse, type AuthenticationResponseJSON } from "@simplewebauthn/server";
import {
  assertEnvelopeIntegrity, canonicalJson, diffGraphs,
  type CsoGuardrailEnvelope, type GraphDiff, type VtxRuleEnvelope,
} from "@vtx/rules-core";
import { appendAudit, recordAudit } from "./audit.js";
import type { Db } from "./db.js";
import { GovernanceError } from "./errors.js";
import { addHazard, findHazard } from "./hazard-register.js";
import type { Hazard, NewHazard } from "./hazards.js";
import { assertNotContributor, requirePermission, type StaffUser } from "./rbac.js";
import { releaseTag, type PublishedRelease, type ReleasePublisher } from "./release-publisher.js";
import { compareVersions, evidenceProblem, getVersion, liveVersion, listVersions, matchesItsHashes, toEnvelope, type RuleVersion, type Verification } from "./rules-store.js";
import { credentialsOf, saveChallenge, takeChallenge, type RelyingParty } from "./webauthn.js";

export const MIN_ATTESTATION = 15;
export const MIN_FEEDBACK = 15;

export interface SignOffPayload {
  purpose: "VTX_CSO_RELEASE_SIGN_OFF";
  ruleId: string;
  semanticVersion: string;
  jdmGraphSha256: string;
  /** Null, or not there on older sign-offs, unless it is a written pathway. */
  pathwaySha256?: string | null;
  csoGuardrailEnvelope: CsoGuardrailEnvelope | null;
  simulatorReportHash: string;
  hazardLogId: string;
  /** The hazard as the CSO saw it. Not there on older sign-offs. */
  hazard?: Hazard;
  comparedWith: { semanticVersion: string; jdmGraphSha256: string } | null;
  attestation: string;
  signer: { name: string; registration: string };
  requestedAtUtc: string;
  nonce: string;
}

/** What a security key signed, kept so that it can be checked again. */
export interface KeyEvidence<P> {
  payload: P;
  /** base64url SHA-256 of the canonical payload: what the security key signed. */
  challenge: string;
  rpId: string;
  origin: string;
  credentialId: string;
  publicKey: string;
  assertion: AuthenticationResponseJSON;
}
export type SignOffEvidence = KeyEvidence<SignOffPayload>;

export const payloadChallenge = (p: object) => createHash("sha256").update(canonicalJson(p), "utf8").digest();

export interface QueueItem {
  ruleId: string; semanticVersion: string; status: string; authoredBy: RuleVersion["authoredBy"]; changeSummary: string; submittedAtUtc: string | null; hazardLogId: string | null; liveVersion: string | null;
  /** Written pathways have a name. */
  name: string | null;
}
export interface Review {
  ruleId: string; semanticVersion: string; status: string; jdmGraphSha256: string;
  live: { semanticVersion: string; jdmGraphSha256: string } | null;
  authoredBy: RuleVersion["authoredBy"]; authoredAtUtc: string; changeSummary: string; contributors: string[];
  verification: Verification | null; hazard: Hazard | null; safetyRationale: string | null;
  /** Whether this person may link one now, and the one the version before this had. */
  canLinkHazard: boolean; previousHazardId: string | null;
  guardrail: { before: CsoGuardrailEnvelope | null; after: CsoGuardrailEnvelope | null; changed: boolean };
  diff: GraphDiff;
  /** Written pathways only: everything besides the rules, now and in the live version. */
  pathwayContent: Record<string, unknown> | null; livePathwayContent: Record<string, unknown> | null; pathwaySha256: string | null;
  feedback: { notes: string; returnedBy: { name: string }; returnedAt: string }[];
  /** Why this person cannot sign now. Empty means they can. */
  blockers: { code: string; message: string }[];
  csoApproval: RuleVersion["csoApproval"];
}

function assertOrg(u: StaffUser, v: RuleVersion): void {
  // 404, so that people outside the owning organisation do not learn that the rule exists.
  if (!u.orgIds.includes(v.ownerOrg)) throw new GovernanceError(404, "RULE_NOT_FOUND", `${v.ruleId} v${v.semanticVersion} was not found.`);
}

/** Only someone who could sign this version decides its hazard, and only while it is being reviewed. */
function linkingProblem(u: StaffUser, v: RuleVersion): GovernanceError | null {
  try {
    requirePermission(u, "rule:sign");
    assertNotContributor(u, v.contributors);
    return v.status === "PENDING_CSO_REVIEW" ? null : new GovernanceError(409, "NOT_AWAITING_REVIEW", `This version is ${v.status}, not awaiting CSO review.`);
  } catch (e) { return e as GovernanceError; }
}

/** Every condition for sign-off apart from the attestation and the key. Order: who, then state, then evidence. */
function signingChecks(u: StaffUser, v: RuleVersion, live: RuleVersion | null, h: Hazard | null): GovernanceError[] {
  const out: GovernanceError[] = [];
  const attempt = (fn: () => void) => { try { fn(); } catch (e) { out.push(e as GovernanceError); } };
  attempt(() => requirePermission(u, "rule:sign"));
  attempt(() => assertNotContributor(u, v.contributors));
  attempt(() => { if (v.status !== "PENDING_CSO_REVIEW") throw new GovernanceError(409, "NOT_AWAITING_REVIEW", `This version is ${v.status}, not awaiting CSO review.`); });
  attempt(() => { if (!matchesItsHashes(v)) throw new GovernanceError(500, "GRAPH_HASH_MISMATCH", "What is stored does not match its hash."); });
  attempt(() => { const p = evidenceProblem(v); if (p) throw new GovernanceError(422, "EVIDENCE_INCOMPLETE", p); });
  attempt(() => {
    if (!h) throw new GovernanceError(422, "HAZARD_REQUIRED", "The CSO must first choose the danger this pathway controls.");
    if (h.residual.band === "UNACCEPTABLE") throw new GovernanceError(422, "RISK_UNACCEPTABLE", `${h.id} has an unacceptable residual risk.`);
  });
  attempt(() => {
    if (live && compareVersions(v.semanticVersion, live.semanticVersion) <= 0) {
      throw new GovernanceError(409, "VERSION_NOT_NEWER", `v${v.semanticVersion} is not newer than the live v${live.semanticVersion}.`);
    }
  });
  return out;
}

export class SignOffService {
  constructor(private readonly db: Db, private readonly rp: RelyingParty, private readonly publisher: ReleasePublisher) {}

  async queue(u: StaffUser): Promise<QueueItem[]> {
    requirePermission(u, "rule:read");
    const rows = (await listVersions(this.db, ["DRAFT", "VERIFIED", "PENDING_CSO_REVIEW"])).filter((v) => u.orgIds.includes(v.ownerOrg));
    return Promise.all(rows.map(async (v) => ({
      ruleId: v.ruleId, semanticVersion: v.semanticVersion, status: v.status, authoredBy: v.authoredBy, changeSummary: v.changeSummary,
      submittedAtUtc: v.submittedAtUtc, hazardLogId: v.hazardLogId, liveVersion: (await liveVersion(this.db, v.ruleId))?.semanticVersion ?? null, name: nameOf(v),
    })));
  }

  async review(u: StaffUser, ruleId: string, version: string): Promise<Review> {
    requirePermission(u, "rule:read");
    const v = await getVersion(this.db, ruleId, version);
    assertOrg(u, v);
    const current = await liveVersion(this.db, ruleId);
    // A signed version is shown against what the CSO compared it with. Anything else is compared with the live rule.
    const [signed] = await this.db.query<{ evidence: SignOffEvidence }>("SELECT evidence FROM sign_off_evidence WHERE rule_id = $1 AND semantic_version = $2", [ruleId, version]);
    const replaced = signed?.evidence.payload.comparedWith;
    const live = replaced ? await getVersion(this.db, ruleId, replaced.semanticVersion)
      : signed || current?.semanticVersion === version ? null : current;
    const feedback = await this.db.query<Review["feedback"][number]>(
      `SELECT notes, returned_by AS "returnedBy", returned_at AS "returnedAt" FROM review_feedback WHERE rule_id = $1 AND semantic_version = $2 ORDER BY returned_at DESC`, [ruleId, version]);
    const before = live?.guardrailEnvelope ?? null;
    const hazard = await findHazard(this.db, v.hazardLogId);
    return {
      ruleId, semanticVersion: version, status: v.status, jdmGraphSha256: v.jdmSha256,
      live: live && { semanticVersion: live.semanticVersion, jdmGraphSha256: live.jdmSha256 },
      authoredBy: v.authoredBy, authoredAtUtc: v.authoredAtUtc, changeSummary: v.changeSummary, contributors: v.contributors,
      verification: v.verification, hazard, safetyRationale: v.safetyRationale,
      canLinkHazard: linkingProblem(u, v) === null, previousHazardId: live?.hazardLogId ?? null,
      guardrail: { before, after: v.guardrailEnvelope, changed: live !== null && canonicalJson(before) !== canonicalJson(v.guardrailEnvelope) },
      diff: diffGraphs(live?.jdmGraph ?? null, v.jdmGraph), feedback,
      pathwayContent: v.pathwayContent, livePathwayContent: live?.pathwayContent ?? null, pathwaySha256: v.pathwaySha256,
      blockers: signingChecks(u, v, live, hazard).map((e) => ({ code: e.code, message: e.message })),
      csoApproval: v.csoApproval,
    };
  }

  /** The CSO judges which hazard this answers: one from the register, or a new one. The author only says what could go wrong. */
  async linkHazard(u: StaffUser, ruleId: string, version: string, choice: { hazardLogId: string } | { hazard: NewHazard }): Promise<Hazard> {
    return this.auditRefusals(u, ruleId, version, () => this.db.tx(async (q) => {
      const v = await getVersion(q, ruleId, version, true);
      assertOrg(u, v);
      const problem = linkingProblem(u, v);
      if (problem) throw problem;
      const hazard = "hazard" in choice ? await addHazard(q, u, v.ownerOrg, choice.hazard) : await findHazard(q, choice.hazardLogId);
      if (!hazard) throw new GovernanceError(422, "UNKNOWN_HAZARD", "That hazard is not in the register.");
      if (hazard.software) throw new GovernanceError(422, "SOFTWARE_HAZARD", "That danger is in the software itself, so a pathway cannot control it. Choose a danger to the patient.");
      await q.query("UPDATE rule_versions SET hazard_log_id = $3 WHERE rule_id = $1 AND semantic_version = $2", [ruleId, version, hazard.id]);
      await appendAudit(q, { type: "HAZARD_LINKED", orgId: v.ownerOrg, actor: u, subject: { ruleId, semanticVersion: version }, detail: { hazardLogId: hazard.id, before: v.hazardLogId } });
      return hazard;
    }));
  }

  /** Step 1: checks everything, then returns a challenge bound to the exact payload. */
  async begin(u: StaffUser, sessionId: string, ruleId: string, version: string, attestation: string) {
    return this.auditRefusals(u, ruleId, version, async () => {
      const v = await getVersion(this.db, ruleId, version);
      assertOrg(u, v);
      const live = await liveVersion(this.db, ruleId);
      const hazard = await findHazard(this.db, v.hazardLogId);
      const [problem] = signingChecks(u, v, live, hazard);
      if (problem) throw problem;
      // A code or password pasted into the wrong box is long enough, so count words too.
      if (attestation.trim().length < MIN_ATTESTATION || attestation.trim().split(/\s+/).length < 4) throw new GovernanceError(422, "ATTESTATION_REQUIRED", "Write a sentence saying what you checked and why this is safe to use.");
      const keys = await credentialsOf(this.db, u.userId);
      if (!keys.length) throw new GovernanceError(409, "NO_SECURITY_KEY", "Enrol a security key before signing.");
      const payload: SignOffPayload = {
        purpose: "VTX_CSO_RELEASE_SIGN_OFF", ruleId, semanticVersion: version, jdmGraphSha256: v.jdmSha256, pathwaySha256: v.pathwaySha256, csoGuardrailEnvelope: v.guardrailEnvelope,
        simulatorReportHash: v.verification!.simulatorReportHash, hazardLogId: v.hazardLogId!, hazard: hazard!,
        comparedWith: live && { semanticVersion: live.semanticVersion, jdmGraphSha256: live.jdmSha256 },
        attestation: attestation.trim(), signer: { name: u.name, registration: u.registration }, requestedAtUtc: new Date().toISOString(), nonce: randomUUID(),
      };
      const options = await generateAuthenticationOptions({
        rpID: this.rp.rpId, challenge: new Uint8Array(payloadChallenge(payload)), userVerification: "required",
        allowCredentials: keys.map((k) => ({ id: k.credentialId, transports: k.transports })),
      });
      const challengeId = await saveChallenge(this.db, { kind: "SIGN_OFF", userId: u.userId, sessionId, challenge: options.challenge, payload });
      return { challengeId, payload, options };
    });
  }

  /** Step 2: verifies the key, then releases in one transaction. If any part fails, nothing goes live. */
  async complete(u: StaffUser, sessionId: string, ruleId: string, version: string, challengeId: string, assertion: AuthenticationResponseJSON): Promise<{ approval: NonNullable<RuleVersion["csoApproval"]>; commit: string; pushed: boolean }> {
    return this.auditRefusals(u, ruleId, version, async () => {
      const { challenge, payload } = await takeChallenge<SignOffPayload>(this.db, challengeId, "SIGN_OFF", u.userId, sessionId);
      if (payload.ruleId !== ruleId || payload.semanticVersion !== version) throw new GovernanceError(409, "CHALLENGE_MISMATCH", "This sign-off was started for another rule.");
      const key = (await credentialsOf(this.db, u.userId)).find((k) => k.credentialId === assertion.id);
      if (!key) throw new GovernanceError(401, "KEY_NOT_VERIFIED", "That security key is not enrolled for you.");
      const evidence: SignOffEvidence = { payload, challenge, rpId: this.rp.rpId, origin: this.rp.origin, credentialId: key.credentialId, publicKey: key.publicKey, assertion };
      const newCounter = await verifyAssertion(evidence, key.counter);

      let published: PublishedRelease | undefined;
      try {
        const approval = await this.db.tx(async (q) => {
          const v = await getVersion(q, ruleId, version, true);
          assertOrg(u, v);
          const live = await liveVersion(q, ruleId, true);
          const [problem] = signingChecks(u, v, live, await findHazard(q, v.hazardLogId));
          if (problem) throw problem;
          const comparedWith = live && { semanticVersion: live.semanticVersion, jdmGraphSha256: live.jdmSha256 };
          if (v.jdmSha256 !== payload.jdmGraphSha256 || v.pathwaySha256 !== (payload.pathwaySha256 ?? null) || canonicalJson(v.guardrailEnvelope) !== canonicalJson(payload.csoGuardrailEnvelope)
            || v.verification!.simulatorReportHash !== payload.simulatorReportHash || v.hazardLogId !== payload.hazardLogId || canonicalJson(comparedWith) !== canonicalJson(payload.comparedWith)) {
            throw new GovernanceError(409, "CHANGED_SINCE_REVIEW", "The rule or the live version changed after you started signing. Review it again.");
          }
          const spent = await q.query("UPDATE webauthn_credentials SET counter = $2 WHERE credential_id = $1 AND counter = $3 RETURNING 1", [key.credentialId, newCounter, key.counter]);
          if (!spent.length) throw new GovernanceError(409, "KEY_USED_ELSEWHERE", "The security key was used by another request at the same time. Try again.");
          const approval = {
            signedBy: u.name, registration: u.registration, signedAtUtc: new Date().toISOString(), mfaMethod: "WEBAUTHN_FIDO2" as const,
            hazardLogId: payload.hazardLogId, attestation: payload.attestation, jdmGraphSha256: v.jdmSha256, gitReleaseTag: releaseTag(ruleId, version),
            ...(v.pathwaySha256 ? { pathwaySha256: v.pathwaySha256 } : {}),
          };
          if (live) await q.query("UPDATE rule_versions SET status = 'SUPERSEDED' WHERE rule_id = $1 AND semantic_version = $2", [ruleId, live.semanticVersion]);
          await q.query("UPDATE rule_versions SET status = 'APPROVED_ACTIVE', cso_approval = $3::text::jsonb WHERE rule_id = $1 AND semantic_version = $2", [ruleId, version, JSON.stringify(approval)]);
          await q.query("INSERT INTO sign_off_evidence (rule_id, semantic_version, evidence) VALUES ($1,$2,$3::text::jsonb)", [ruleId, version, JSON.stringify(evidence)]);
          published = await this.publisher.publish(toEnvelope({ ...v, status: "APPROVED_ACTIVE", csoApproval: approval }), evidence);
          await appendAudit(q, {
            type: "CSO_CRYPTOGRAPHIC_RELEASE", priority: "HIGH", orgId: v.ownerOrg, actor: u, subject: { ruleId, semanticVersion: version },
            detail: { ...approval, supersedes: live?.semanticVersion ?? null, credentialId: key.credentialId, gitCommit: published.commit },
          });
          return approval;
        });
        const pushed = await published!.push().then(() => true, async (e: Error) => {
          await recordAudit(this.db, { type: "RELEASE_PUSH_FAILED", priority: "HIGH", orgId: actorOrg(u), actor: { system: "release-publisher" }, subject: { ruleId, semanticVersion: version }, detail: { reason: e.message.split("\n")[0] } });
          return false;
        });
        return { approval, commit: published!.commit, pushed };
      } catch (e) {
        await published?.undo();
        throw e;
      }
    });
  }

  /** FR-27: back to the author, with reasons. */
  async returnToDraft(u: StaffUser, ruleId: string, version: string, notes: string): Promise<void> {
    await this.auditRefusals(u, ruleId, version, () => this.db.tx(async (q) => {
      requirePermission(u, "rule:review");
      const v = await getVersion(q, ruleId, version, true);
      assertOrg(u, v);
      if (v.status !== "PENDING_CSO_REVIEW") throw new GovernanceError(409, "NOT_AWAITING_REVIEW", `This version is ${v.status}, not awaiting CSO review.`);
      if (notes.trim().length < MIN_FEEDBACK) throw new GovernanceError(422, "FEEDBACK_REQUIRED", `Tell the author what to change, in at least ${MIN_FEEDBACK} characters.`);
      await q.query("INSERT INTO review_feedback (id, rule_id, semantic_version, notes, returned_by, returned_at, jdm_sha256) VALUES ($1,$2,$3,$4,$5::text::jsonb,$6,$7)",
        [randomUUID(), ruleId, version, notes.trim(), JSON.stringify({ name: u.name, registration: u.registration }), new Date().toISOString(), v.jdmSha256]);
      await q.query("UPDATE rule_versions SET status = 'DRAFT' WHERE rule_id = $1 AND semantic_version = $2", [ruleId, version]);
      await appendAudit(q, { type: "RETURNED_TO_DRAFT", orgId: v.ownerOrg, actor: u, subject: { ruleId, semanticVersion: version }, detail: { notes: notes.trim(), jdmGraphSha256: v.jdmSha256 } });
    }));
  }

  /** Refused attempts (401, 403) go on the audit log. */
  private async auditRefusals<T>(u: StaffUser, ruleId: string, version: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof GovernanceError && (e.statusCode === 401 || e.statusCode === 403)) {
        await recordAudit(this.db, { type: "SIGN_OFF_REFUSED", priority: "HIGH", orgId: actorOrg(u), actor: u, subject: { ruleId, semanticVersion: version }, detail: { code: e.code, message: e.message } });
      }
      throw e;
    }
  }
}

const nameOf = (v: RuleVersion) => (typeof v.pathwayContent?.name === "string" ? v.pathwayContent.name : null);
const actorOrg = (u: StaffUser) => u.orgIds[0] ?? "unknown";

export async function verifyAssertion<P extends object>(e: KeyEvidence<P>, storedCounter: number): Promise<number> {
  const refuse = (why: string) => new GovernanceError(401, "KEY_NOT_VERIFIED", `The security key could not be verified: ${why}`);
  if (e.challenge !== payloadChallenge(e.payload).toString("base64url")) throw refuse("the signed payload was altered.");
  const r = await verifyAuthenticationResponse({
    response: e.assertion, expectedChallenge: e.challenge, expectedOrigin: e.origin, expectedRPID: e.rpId, requireUserVerification: true,
    credential: { id: e.credentialId, publicKey: new Uint8Array(Buffer.from(e.publicKey, "base64url")), counter: storedCounter },
  }).catch((err: Error) => { throw refuse(err.message); });
  if (!r.verified) throw refuse("wrong signature.");
  return r.authenticationInfo.newCounter;
}

/**
 * Re-checks a stored sign-off offline: the key's signature covers this envelope's
 * graph, guardrail envelope, hazard and attestation. The caller must still confirm
 * that publicKey belongs to the CSO, from the key register.
 */
export async function verifySignOffEvidence(envelope: VtxRuleEnvelope, e: SignOffEvidence): Promise<void> {
  assertEnvelopeIntegrity(envelope);
  const a = envelope.csoApproval!;
  const p = e.payload;
  const signed = [p.ruleId, p.semanticVersion, p.jdmGraphSha256, p.pathwaySha256 ?? null, p.csoGuardrailEnvelope, p.simulatorReportHash, p.hazardLogId, p.attestation, p.signer.registration];
  const claimed = [envelope.ruleId, envelope.semanticVersion, a.jdmGraphSha256, a.pathwaySha256 ?? null, envelope.csoGuardrailEnvelope ?? null, envelope.verificationAudit?.simulatorReportHash, a.hazardLogId, a.attestation, a.registration];
  if (canonicalJson(signed) !== canonicalJson(claimed)) throw new GovernanceError(500, "SIGN_OFF_MISMATCH", "The envelope does not match what the CSO signed.");
  await verifyAssertion(e, 0);
}
