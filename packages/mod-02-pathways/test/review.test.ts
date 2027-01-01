import { describe, expect, it } from "vitest";
import { describePathway, examplePathways, joinPathway, splitPathway } from "../src/index.js";

describe("a written pathway in plain lines, for the CSO", () => {
  for (const { id, content: p } of examplePathways()) it(`shows every wording, limit, answer and test in ${id}`, () => {
    const all = describePathway(splitPathway(p).content).flatMap((s) => s.lines).join("\n");
    const values = (x: unknown): string[] => (x === null || x === undefined || x === "" ? [] : typeof x === "object" ? Object.values(x).flatMap(values) : [String(x)]);
    for (const s of p.checkIn.steps) { expect(all).toContain(s.text); if (s.help) expect(all).toContain(s.help); if (s.type === "choice") for (const o of s.options) { expect(all).toContain(o.label); expect(all).toContain(o.teamLabel); } }
    for (const d of p.details) for (const v of values([d.label, d.unit, d.kind === "number" ? [d.min, d.max] : d.kind === "choice" ? d.options : []])) expect(all).toContain(v);
    for (const f of p.followUps) for (const v of [f.name, f.text, String(f.after)]) expect(all).toContain(v);
    for (const t of p.tests) expect(all).toContain(t.name);
    expect(all).not.toMatch(/undefined|\[object|NaN|nowhere/);
  });
  it("changes when an arrow, an alert, a limit or a test value changes", () => {
    const p = examplePathways()[0]!.content;
    const lines = (x: typeof p) => JSON.stringify(describePathway(x));
    const edits: ((x: typeof p) => void)[] = [
      (x) => { x.checkIn.links.at(-1)!.severity = x.checkIn.links.at(-1)!.severity === "red" ? "amber" : "red"; },
      (x) => { const l = x.checkIn.links.find((y) => y.to !== "end" && y.from !== "start")!; l.to = "end"; },
      (x) => { x.tests[0]!.values[Object.keys(x.tests[0]!.values)[0]!] = 77.7; },
      (x) => { x.resultField = "other.field"; },
      (x) => { x.followUps[0]!.after += 1; },
    ];
    for (const e of edits) { const c = structuredClone(p); e(c); expect(lines(c)).not.toBe(lines(p)); }
  });
  it("splits into rules and the rest, and joins back unchanged", () => {
    const p = examplePathways()[0]!.content;
    const { graph, content } = splitPathway(p);
    expect(content).not.toHaveProperty("graph");
    expect(joinPathway(content, graph)).toEqual(p);
  });
});
