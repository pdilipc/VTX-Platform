import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  canonicalSha256, normaliseJdmGraph, graphHash, normalisedGraphHash,
  assertEnvelopeIntegrity, CryptographicIntegrityError, type VtxRuleEnvelope, type JdmGraph,
} from "../src/index.js";

const load = <T>(rel: string): T => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8")) as T;
const sleep = load<VtxRuleEnvelope>("../../../rules/released/vtx-sleep-pathway-v2.9.1.vtx.json");
const vw = load<VtxRuleEnvelope>("../../../rules/released/vtx-virtual-ward-ews-v1.0.vtx.json");
const editorRoundTrip = load<JdmGraph>("./fixtures/sleep-v2.9-editor-roundtrip.json");

describe("canonical hash (NFR-02)", () => {
  it("is independent of key order", () => {
    expect(canonicalSha256({ b: 2, a: { z: 1, y: [3, 1] } })).toBe(canonicalSha256({ a: { y: [3, 1], z: 1 }, b: 2 }));
  });
  it("keeps array order significant", () => {
    expect(canonicalSha256([1, 2])).not.toBe(canonicalSha256([2, 1]));
  });
  it("matches the signed Sleep v2.9.1 envelope", () => {
    expect(graphHash(sleep.jdmGraph)).toBe(sleep.csoApproval!.jdmGraphSha256);
  });
  it("matches the signed Virtual Ward EWS v1.0 envelope", () => {
    expect(graphHash(vw.jdmGraph)).toBe(vw.csoApproval!.jdmGraphSha256);
  });
});

describe("editor normaliser (R1)", () => {
  it("an editor round-trip changes the raw hash", () => {
    expect(graphHash(editorRoundTrip)).not.toBe(sleep.csoApproval!.jdmGraphSha256);
  });
  it("after normalising, the round-trip hashes the same as the signed graph", () => {
    expect(normalisedGraphHash(editorRoundTrip)).toBe(sleep.csoApproval!.jdmGraphSha256);
  });
  it("is a no-op on the signed graphs", () => {
    expect(normaliseJdmGraph(sleep.jdmGraph)).toEqual(sleep.jdmGraph);
    expect(normaliseJdmGraph(vw.jdmGraph)).toEqual(vw.jdmGraph);
  });
  it("keeps a non-default value, because it changes behaviour", () => {
    const g = structuredClone(editorRoundTrip);
    (g.nodes[1]!.content as Record<string, unknown>).passThrough = true;
    expect(normalisedGraphHash(g)).not.toBe(sleep.csoApproval!.jdmGraphSha256);
  });
});

describe("fail-closed integrity (FR-28)", () => {
  it("accepts both released envelopes", () => {
    expect(() => assertEnvelopeIntegrity(sleep)).not.toThrow();
    expect(() => assertEnvelopeIntegrity(vw)).not.toThrow();
  });
  it("rejects a tampered threshold", () => {
    const t = structuredClone(vw);
    const ladder = t.jdmGraph.nodes.find((n) => n.id === "node-ews-ladder")!;
    ((ladder.content as { rules: Record<string, string>[] }).rules[1]!)["in-rr"] = ">= 30";
    expect(() => assertEnvelopeIntegrity(t)).toThrow(CryptographicIntegrityError);
  });
  it("rejects an unsigned envelope", () => {
    const t = structuredClone(vw);
    delete t.csoApproval;
    expect(() => assertEnvelopeIntegrity(t)).toThrow(CryptographicIntegrityError);
  });
});
