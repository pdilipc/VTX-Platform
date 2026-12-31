/**
 * Append-only audit log. Each entry carries the hash of the one before it, so an
 * entry that is altered or removed breaks the chain. The database also refuses UPDATE and DELETE.
 */
import { randomUUID } from "node:crypto";
import { canonicalSha256 } from "@vtx/rules-core";
import type { Db, Queryable } from "./db.js";
import type { StaffUser } from "./rbac.js";

export interface AuditEntry {
  eventId: string;
  type: string;
  priority: "NORMAL" | "HIGH";
  atUtc: string;
  orgId: string;
  actor: { userId: string; name: string; registration: string } | { system: string };
  subject: Record<string, string>;
  detail: Record<string, unknown>;
}
export type AuditInput = Omit<AuditEntry, "eventId" | "atUtc" | "actor" | "priority"> & {
  actor: StaffUser | { system: string };
  priority?: AuditEntry["priority"];
};

const GENESIS = "sha256:" + "0".repeat(64);

export async function appendAudit(q: Queryable, input: AuditInput): Promise<AuditEntry> {
  const { actor: who } = input;
  const actor = "system" in who ? who : { userId: who.userId, name: who.name, registration: who.registration };
  // The JSON round-trip drops undefined values, so the stored entry hashes the same when read back.
  const entry = JSON.parse(JSON.stringify({
    eventId: `VTX-AUD-${randomUUID()}`, priority: "NORMAL", ...input, atUtc: new Date().toISOString(), actor,
  })) as AuditEntry;
  await q.query("SELECT pg_advisory_xact_lock(860002)"); // one writer at a time keeps the chain linear
  const [last] = await q.query<{ seq: string | number; hash: string }>("SELECT seq, hash FROM audit_log ORDER BY seq DESC LIMIT 1");
  const seq = Number(last?.seq ?? 0) + 1;
  const prev = last?.hash ?? GENESIS;
  await q.query("INSERT INTO audit_log (seq, event_id, entry, prev_hash, hash) VALUES ($1, $2, $3::text::jsonb, $4, $5)",
    [seq, entry.eventId, JSON.stringify(entry), prev, canonicalSha256({ seq, prev, entry })]);
  return entry;
}

/** For events outside a transaction, such as a refused attempt. */
export const recordAudit = (db: Db, input: AuditInput) => db.tx((q) => appendAudit(q, input));

export async function listAudit(q: Queryable, limit = 100): Promise<(AuditEntry & { seq: number; hash: string })[]> {
  const rows = await q.query<{ seq: string | number; entry: AuditEntry; hash: string }>(
    "SELECT seq, entry, hash FROM audit_log ORDER BY seq DESC LIMIT $1", [limit]);
  return rows.map((r) => ({ ...r.entry, seq: Number(r.seq), hash: r.hash }));
}

/** Detects edits, gaps and re-ordering. Removing the newest entries needs an external copy of the last hash to detect. */
export async function verifyAuditChain(q: Queryable): Promise<{ ok: boolean; entries: number; brokenAtSeq: number | null; lastHash: string }> {
  const rows = await q.query<{ seq: string | number; entry: AuditEntry; prev_hash: string; hash: string }>("SELECT * FROM audit_log ORDER BY seq");
  let prev = GENESIS;
  for (const [i, r] of rows.entries()) {
    const seq = Number(r.seq);
    if (seq !== i + 1 || r.prev_hash !== prev || r.hash !== canonicalSha256({ seq, prev, entry: r.entry })) {
      return { ok: false, entries: rows.length, brokenAtSeq: i + 1, lastHash: prev };
    }
    prev = r.hash;
  }
  return { ok: true, entries: rows.length, brokenAtSeq: null, lastHash: prev };
}
