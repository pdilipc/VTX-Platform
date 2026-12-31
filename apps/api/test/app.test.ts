import { describe, it, expect } from "vitest";
import { fileURLToPath } from "node:url";
import { buildApp } from "../src/app.js";

const dir = fileURLToPath(new URL("../../../rules/released", import.meta.url));

describe("api", () => {
  it("serves health and the verified released rules", async () => {
    const app = buildApp({ releasedRulesDir: dir });
    expect((await app.inject("/health")).json()).toEqual({ status: "ok" });
    const rules = (await app.inject("/api/v1/rules/released")).json() as { ruleId: string }[];
    expect(rules.map((r) => r.ruleId).sort()).toEqual(["VCL-RULE-SLEEP-002A", "VTX-VIRTUAL-WARD-EWS"]);
  });
});
