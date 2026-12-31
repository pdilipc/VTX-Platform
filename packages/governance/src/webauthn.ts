/**
 * Security keys (FR-25). A key can only be enrolled with a one-time code from a
 * platform admin. Otherwise anyone holding a CSO's signed-in browser could enrol
 * their own key and sign rules with it.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  type AuthenticatorTransport, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { appendAudit } from "./audit.js";
import type { Db, Queryable } from "./db.js";
import { GovernanceError } from "./errors.js";
import { requirePermission, type StaffUser } from "./rbac.js";
import { RULE_OWNER_ORG } from "./rules-store.js";

/** The site the keys belong to. rpId is the host name; origin is the exact address staff use. */
export interface RelyingParty { rpId: string; origin: string }

export interface Credential {
  credentialId: string; userId: string; publicKey: string; counter: number; transports: AuthenticatorTransport[]; backedUp: boolean; enrolledAt: string;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export type ChallengeKind = "ENROL" | "SIGN_OFF" | "ROLLBACK";
const CHALLENGE_MINUTES = 5;
const CODE_MINUTES = 30;

export async function credentialsOf(q: Queryable, userId: string): Promise<Credential[]> {
  const rows = await q.query<Credential>(
    `SELECT credential_id AS "credentialId", user_id AS "userId", public_key AS "publicKey", counter, transports,
       backed_up AS "backedUp", enrolled_at AS "enrolledAt" FROM webauthn_credentials WHERE user_id = $1 AND revoked_at IS NULL ORDER BY enrolled_at`, [userId]);
  return rows.map((r) => ({ ...r, counter: Number(r.counter) }));
}

export async function saveChallenge(q: Queryable, c: { kind: ChallengeKind; userId: string; sessionId: string; challenge: string; payload: unknown }): Promise<string> {
  const id = randomUUID();
  await q.query(`INSERT INTO webauthn_challenges (id, kind, user_id, session_id, challenge, payload, expires_at)
    VALUES ($1,$2,$3,$4,$5,$6::text::jsonb, now() + interval '${CHALLENGE_MINUTES} minutes')`, [id, c.kind, c.userId, c.sessionId, c.challenge, JSON.stringify(c.payload)]);
  return id;
}

/** Single use: spent on the first attempt, whether or not that attempt succeeds. */
export async function takeChallenge<P>(q: Queryable, id: string, kind: ChallengeKind, userId: string, sessionId: string): Promise<{ challenge: string; payload: P }> {
  const [row] = await q.query<{ challenge: string; payload: P }>(
    `UPDATE webauthn_challenges SET used_at = now() WHERE id = $1 AND kind = $2 AND user_id = $3 AND session_id = $4 AND used_at IS NULL AND expires_at > now()
     RETURNING challenge, payload`, [id, kind, userId, sessionId]);
  if (!row) throw new GovernanceError(409, "CHALLENGE_EXPIRED", "This request has expired or was already used. Start again.");
  return row;
}

export async function issueEnrolmentCode(db: Db, admin: StaffUser, target: StaffUser): Promise<{ code: string; expiresInMinutes: number }> {
  requirePermission(admin, "key:issue-code");
  requirePermission(target, "key:enrol");
  if (admin.userId === target.userId) throw new GovernanceError(403, "SELF_ENROLMENT_BLOCKED", "Another admin must issue your code.");
  const code = randomBytes(16).toString("base64url");
  await db.tx(async (q) => {
    await q.query(`INSERT INTO enrolment_codes (code_sha256, user_id, issued_by, expires_at) VALUES ($1,$2,$3, now() + interval '${CODE_MINUTES} minutes')`, [sha(code), target.userId, admin.userId]);
    await appendAudit(q, { type: "KEY_ENROLMENT_CODE_ISSUED", priority: "HIGH", orgId: RULE_OWNER_ORG, actor: admin, subject: { userId: target.userId }, detail: {} });
  });
  return { code, expiresInMinutes: CODE_MINUTES };
}

export async function startEnrolment(db: Db, rp: RelyingParty, user: StaffUser, sessionId: string, code: string) {
  requirePermission(user, "key:enrol");
  const [row] = await db.query<{ issued_by: string }>(
    "UPDATE enrolment_codes SET used_at = now() WHERE code_sha256 = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > now() RETURNING issued_by", [sha(code.trim()), user.userId]);
  if (!row) throw new GovernanceError(403, "ENROLMENT_CODE_INVALID", "That code is wrong, expired or already used. Ask a platform admin for a new one.");
  const options = await generateRegistrationOptions({
    rpName: "VTX", rpID: rp.rpId, userName: user.registration, userDisplayName: user.name, userID: new Uint8Array(Buffer.from(user.userId)),
    attestationType: "none", authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
    excludeCredentials: (await credentialsOf(db, user.userId)).map((c) => ({ id: c.credentialId, transports: c.transports })),
  });
  const challengeId = await saveChallenge(db, { kind: "ENROL", userId: user.userId, sessionId, challenge: options.challenge, payload: { approvedBy: row.issued_by } });
  return { challengeId, options };
}

export async function finishEnrolment(db: Db, rp: RelyingParty, user: StaffUser, sessionId: string, challengeId: string, response: RegistrationResponseJSON): Promise<void> {
  const { challenge, payload } = await takeChallenge<{ approvedBy: string }>(db, challengeId, "ENROL", user.userId, sessionId);
  const result = await verifyRegistrationResponse({
    response, expectedChallenge: challenge, expectedOrigin: rp.origin, expectedRPID: rp.rpId, requireUserVerification: true,
  }).catch((e: Error) => { throw new GovernanceError(401, "KEY_NOT_VERIFIED", `The security key could not be verified: ${e.message}`); });
  if (!result.verified || !result.registrationInfo) throw new GovernanceError(401, "KEY_NOT_VERIFIED", "The security key could not be verified.");
  const { credential, credentialBackedUp } = result.registrationInfo;
  await db.tx(async (q) => {
    await q.query("INSERT INTO webauthn_credentials (credential_id, user_id, public_key, counter, transports, backed_up, enrolled_at, approved_by) VALUES ($1,$2,$3,$4,$5::text::jsonb,$6,$7,$8)",
      [credential.id, user.userId, Buffer.from(credential.publicKey).toString("base64url"), credential.counter, JSON.stringify(credential.transports ?? []), credentialBackedUp, new Date().toISOString(), payload.approvedBy]);
    await appendAudit(q, { type: "SECURITY_KEY_ENROLLED", priority: "HIGH", orgId: RULE_OWNER_ORG, actor: user, subject: { credentialId: credential.id }, detail: { approvedBy: payload.approvedBy, syncedPasskey: credentialBackedUp } });
  });
}
