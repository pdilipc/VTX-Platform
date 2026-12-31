import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { diffGraphs, normalisedGraphHash, type GraphDiff, type JdmGraph, type VtxRuleEnvelope } from "../src/index.js";

const load = <T>(rel: string): T => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8")) as T;
const sleep = load<VtxRuleEnvelope>("../../../rules/released/vtx-sleep-pathway-v2.9.1.vtx.json").jdmGraph;
const vw = load<VtxRuleEnvelope>("../../../rules/released/vtx-virtual-ward-ews-v1.0.vtx.json").jdmGraph;
const vwCandidate = load<JdmGraph>("../../../rules/drafts/vtx-virtual-ward-ews-v1.0.1-candidate.jdm.json");
const roundTrip = load<JdmGraph>("./fixtures/sleep-v2.9-editor-roundtrip.json");

type Rules = Record<string, unknown>[];
const rulesOf = (g: JdmGraph, id: string) => (g.nodes.find((n) => n.id === id)!.content as { rules: Rules }).rules;
const reports = (d: GraphDiff) => {
  const s = d.summary;
  return s.added + s.removed + s.changed + s.moved + s.otherLogic + d.layout.length;
};
const ladder = (d: GraphDiff) => d.tables.find((t) => t.nodeId === "node-ews-ladder")!;

describe("visual diff (FR-22, US-09)", () => {
  it("reports nothing for the same graph, or for an editor round-trip (R1)", () => {
    expect(reports(diffGraphs(vw, vw))).toBe(0);
    const d = diffGraphs(sleep, roundTrip);
    expect(d.identical).toBe(true);
    expect(reports(d)).toBe(0);
  });

  it("highlights the exact cell that changed", () => {
    const g = structuredClone(vw);
    rulesOf(g, "node-ews-ladder")[1]!["in-rr"] = ">= 30";
    const row = ladder(diffGraphs(vw, g)).rows[1]!;
    expect(row).toMatchObject({ kind: "changed", changedKeys: ["in-rr"], moved: false });
    expect([row.before!["in-rr"], row.after!["in-rr"]]).toEqual([">= 28", ">= 30"]);
  });

  it("shows added and removed rows in place", () => {
    const g = structuredClone(vw);
    const r = rulesOf(g, "node-ews-ladder");
    r.splice(1, 1, { ...r[1]!, _id: "new", "in-rr": ">= 27" });
    const d = diffGraphs(vw, g);
    expect(d.summary).toMatchObject({ added: 1, removed: 1, changed: 0, moved: 0 });
    expect(ladder(d).rows.slice(0, 3).map((x) => x.kind)).toEqual(["unchanged", "removed", "added"]);
  });

  it("flags a re-ordered row, because the first match wins", () => {
    const g = structuredClone(vw);
    const r = rulesOf(g, "node-ews-ladder");
    r.unshift(r.pop()!); // GREEN_STABLE catch-all first: every patient would be green
    const d = diffGraphs(vw, g);
    expect(d.summary).toMatchObject({ added: 0, removed: 0, changed: 0, moved: 1 });
    expect(ladder(d).rows[0]).toMatchObject({ id: "ews6-green-stable", moved: true });
  });

  it("surfaces the S1 fix, which changes no row at all", () => {
    const d = diffGraphs(vw, vwCandidate);
    expect(d.summary).toMatchObject({ added: 0, removed: 0, changed: 0, moved: 0, otherLogic: 2 });
    expect(ladder(d).settings).toEqual([expect.objectContaining({ path: "passThrough", before: false, after: true })]);
  });

  it("treats a first release as all added", () => {
    const d = diffGraphs(null, vw);
    expect(d.beforeSha256).toBeNull();
    expect(d.tables.every((t) => t.change === "added" && t.rows.every((r) => r.kind === "added"))).toBe(true);
  });

  it("separates a canvas move from a logic change", () => {
    const g = structuredClone(vw);
    (g.nodes[0]!.position as { x: number }).x += 10;
    const d = diffGraphs(vw, g);
    expect(d.layout).toHaveLength(1);
    expect(reports(d)).toBe(1);
  });

  it.each([["sleep", sleep], ["virtual ward", vw]])("never misses a change: every value, key and row order in %s", (_n, base) => {
    let cases = 0;
    const missed: string[] = [];
    const check = (label: string, mutate: (g: JdmGraph) => void) => {
      const g = structuredClone(base);
      mutate(g);
      if (normalisedGraphHash(g) === normalisedGraphHash(base)) return;
      cases++;
      for (const d of [diffGraphs(base, g), diffGraphs(g, base)]) if (d.identical || reports(d) === 0) missed.push(label);
    };
    const at = (g: unknown, path: (string | number)[]) => path.reduce<any>((v, k) => v[k], g);
    const walk = (v: unknown, path: (string | number)[]) => {
      if (Array.isArray(v)) {
        v.forEach((x, i) => {
          check(`remove ${path.join(".")}[${i}]`, (g) => at(g, path).splice(i, 1));
          check(`repeat ${path.join(".")}[${i}]`, (g) => { const l = at(g, path); l.push(structuredClone(l[i])); });
          if (i > 0) check(`swap ${path.join(".")}[${i}]`, (g) => { const l = at(g, path); [l[i - 1], l[i]] = [l[i], l[i - 1]]; });
          walk(x, [...path, i]);
        });
      } else if (v && typeof v === "object") {
        check(`add key at ${path.join(".")}`, (g) => { at(g, path).unexpected = 1; });
        for (const [k, x] of Object.entries(v)) {
          check(`delete ${[...path, k].join(".")}`, (g) => { delete at(g, path)[k]; });
          walk(x, [...path, k]);
        }
      } else {
        check(`edit ${path.join(".")}`, (g) => { at(g, path.slice(0, -1))[path.at(-1)!] = "MUTATED"; });
      }
    };
    walk(base, []);
    expect(cases).toBeGreaterThan(300);
    expect(missed).toEqual([]);
  }, 30_000);
});
