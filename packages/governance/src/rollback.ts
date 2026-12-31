/**
 * Emergency rollback (FR-31, FR-32, US-12). The security key signs which version
 * is stopped, which is restored, and why. The switch is one database transaction,
 * so there is never a moment without a live version.
 */
import { randomUUID } from "node:crypto";
import { generateAuthenticationOptions, type AuthenticationResponseJSON } from "@simplewebauthn/server";
import { appendAudit, recordAudit } from "./audit.js";
import type { Db, Queryable } from "./db.js";
import { GovernanceError } from "./errors.js";
import { requirePermission, type StaffUser } from "./rbac.js";
import { compareVersions, getVersion, liveVersion, runProblem, type RuleVersion } from "./rules-store.js";
import { payloadChallenge, verifyAssertion, type KeyEvidence } from "./sign-off.js";
import { credentialsOf, saveChallenge, takeChallenge, type RelyingParty } from "./webauthn.js";

export const MIN_ROLLBACK_REASON = 15;
type Which = { semanticVersion: string; jdmGraphSha256: string };
export interface RollbackPayload {
  purpose: "VTX_EMERGENCY_ROLLBACK"; ruleId: string; stop: Which; restore: Which; reason: string;
  signer: { name: string; registration: string }; requestedAtUtc: string; nonce: string;
}
const which = (v: RuleVersion): Which => ({ semanticVersion: v.semanticVersion, jdmGraphSha256: v.jdmSha256 });

export class RollbackService {
  constructor(private readonly db: Db, private readonly rp: RelyingParty) {}

  private async check(q: Queryable, u: StaffUser, ruleId: string, version: string, lock = false) {
    requirePermission(u, "rule:sign");
    const live = await liveVersion(q, ruleId, lock);
    const target = await getVersion(q, ruleId, version, lock);
    if (!u.orgIds.includes(target.ownerOrg)) throw new GovernanceError(404, "RULE_NOT_FOUND", `${ruleId} v${version} was not found.`);
    if (!live) throw new GovernanceError(409, "NO_LIVE_RULE", `${ruleId} has no live version to roll back.`);
    if (target.status !== "SUPERSEDED" || compareVersions(version, live.semanticVersion) >= 0) {
      throw new GovernanceError(409, "NOT_A_PRIOR_RELEASE", `v${version} is not an earlier release than the live v${live.semanticVersion}.`);
    }
    const problem = runProblem(target);
    if (problem) throw new GovernanceError(409, "TARGET_CANNOT_RUN", `v${version} cannot be restored. ${problem}`);
    return { live, target };
  }

  async begin(u: StaffUser, sessionId: string, ruleId: string, version: string, reason: string) {
    return this.auditRefusals(u, ruleId, version, async () => {
      const { live, target } = await this.check(this.db, u, ruleId, version);
      if (reason.trim().length < MIN_ROLLBACK_REASON) throw new GovernanceError(422, "REASON_REQUIRED", `Give the reason in at least ${MIN_ROLLBACK_REASON} characters.`);
      const keys = await credentialsOf(this.db, u.userId);
      if (!keys.length) throw new GovernanceError(409, "NO_SECURITY_KEY", "Enrol a security key before rolling back.");
      const payload: RollbackPayload = {
        purpose: "VTX_EMERGENCY_ROLLBACK", ruleId, stop: which(live), restore: which(target), reason: reason.trim(),
        signer: { name: u.name, registration: u.registration }, requestedAtUtc: new Date().toISOString(), nonce: randomUUID(),
      };
      const options = await generateAuthenticationOptions({
        rpID: this.rp.rpId, challenge: new Uint8Array(payloadChallenge(payload)), userVerification: "required",
        allowCredentials: keys.map((k) => ({ id: k.credentialId, transports: k.transports })),
      });
      return { challengeId: await saveChallenge(this.db, { kind: "ROLLBACK", userId: u.userId, sessionId, challenge: options.challenge, payload }), payload, options };
    });
  }

  async complete(u: StaffUser, sessionId: string, ruleId: string, version: string, challengeId: string, assertion: AuthenticationResponseJSON) {
    const started = performance.now();
    return this.auditRefusals(u, ruleId, version, async () => {
      const { challenge, payload } = await takeChallenge<RollbackPayload>(this.db, challengeId, "ROLLBACK", u.userId, sessionId);
      if (payload.ruleId !== ruleId || payload.restore.semanticVersion !== version) throw new GovernanceError(409, "CHALLENGE_MISMATCH", "This rollback was started for another rule or version.");
      const key = (await credentialsOf(this.db, u.userId)).find((k) => k.credentialId === assertion.id);
      if (!key) throw new GovernanceError(401, "KEY_NOT_VERIFIED", "That security key is not enrolled for you.");
      const evidence: KeyEvidence<RollbackPayload> = { payload, challenge, rpId: this.rp.rpId, origin: this.rp.origin, credentialId: key.credentialId, publicKey: key.publicKey, assertion };
      const counter = await verifyAssertion(evidence, key.counter);
      return this.db.tx(async (q) => {
        const { live, target } = await this.check(q, u, ruleId, version, true);
        if (live.semanticVersion !== payload.stop.semanticVersion || live.jdmSha256 !== payload.stop.jdmGraphSha256 || target.jdmSha256 !== payload.restore.jdmGraphSha256) {
          throw new GovernanceError(409, "CHANGED_SINCE_REVIEW", "The live version changed after you started. Check it and try again.");
        }
        const spent = await q.query("UPDATE webauthn_credentials SET counter = $2 WHERE credential_id = $1 AND counter = $3 RETURNING 1", [key.credentialId, counter, key.counter]);
        if (!spent.length) throw new GovernanceError(409, "KEY_USED_ELSEWHERE", "The security key was used by another request at the same time. Try again.");
        await q.query("UPDATE rule_versions SET status = 'SUPERSEDED' WHERE rule_id = $1 AND semantic_version = $2", [ruleId, live.semanticVersion]);
        await q.query("UPDATE rule_versions SET status = 'APPROVED_ACTIVE' WHERE rule_id = $1 AND semantic_version = $2", [ruleId, version]);
        const durationMs = Math.round(performance.now() - started);
        await q.query("INSERT INTO rollback_log (id, rule_id, evidence, at_utc) VALUES ($1,$2,$3::text::jsonb,$4)", [randomUUID(), ruleId, JSON.stringify(evidence), new Date().toISOString()]);
        const entry = await appendAudit(q, {
          type: "EMERGENCY_ROLLBACK", priority: "HIGH", orgId: target.ownerOrg, actor: u, subject: { ruleId, semanticVersion: version },
          detail: { stopped: payload.stop, restored: payload.restore, reason: payload.reason, credentialId: key.credentialId, durationMs },
        });
        return { stopped: live.semanticVersion, restored: version, durationMs, auditEventId: entry.eventId };
      });
    });
  }

  private async auditRefusals<T>(u: StaffUser, ruleId: string, version: string, fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (e) {
      if (e instanceof GovernanceError && (e.statusCode === 401 || e.statusCode === 403)) {
        await recordAudit(this.db, { type: "ROLLBACK_REFUSED", priority: "HIGH", orgId: u.orgIds[0] ?? "unknown", actor: u, subject: { ruleId, semanticVersion: version }, detail: { code: e.code, message: e.message } });
      }
      throw e;
    }
  }
}
