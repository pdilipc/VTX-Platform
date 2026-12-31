import Fastify from "fastify";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assertEnvelopeIntegrity, type VtxRuleEnvelope } from "@vtx/rules-core";

export function buildApp(opts: { releasedRulesDir: string }) {
  const app = Fastify({ logger: false });

  // Load and verify every signed rule at start-up. Fail closed: a bad envelope stops the server.
  const rules = readdirSync(opts.releasedRulesDir)
    .filter((f) => f.endsWith(".vtx.json"))
    .map((f) => JSON.parse(readFileSync(join(opts.releasedRulesDir, f), "utf8")) as VtxRuleEnvelope);
  const verified = rules.map((r) => ({ ruleId: r.ruleId, semanticVersion: r.semanticVersion, sha256: assertEnvelopeIntegrity(r) }));

  app.get("/health", async () => ({ status: "ok" }));
  app.get("/api/v1/rules/released", async () => verified);
  return app;
}
