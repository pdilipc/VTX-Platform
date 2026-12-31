/**
 * Canonical SHA-256 for jdmGraph (NFR-02).
 *
 * Rule: recursively sort object keys, serialise as compact JSON (no spaces),
 * keep non-ASCII characters as-is, hash the UTF-8 bytes. Prefix "sha256:".
 * This matches json.dumps(g, sort_keys=True, separators=(',',':'), ensure_ascii=False)
 * and both released envelopes (Sleep v2.9.1, VW EWS v1.0).
 */
import { createHash } from "node:crypto";

export function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortKeysDeep((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeysDeep(value));
}

export function canonicalSha256(value: unknown): string {
  return "sha256:" + createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}
