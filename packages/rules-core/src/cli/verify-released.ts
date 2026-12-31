/** CI gate: every envelope in rules/released must match its signed hash. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assertEnvelopeIntegrity, type VtxRuleEnvelope } from "../envelope.js";

const dir = process.argv[2] ?? "rules/released";
let failed = 0;
for (const file of readdirSync(dir).filter((f) => f.endsWith(".vtx.json")).sort()) {
  const env = JSON.parse(readFileSync(join(dir, file), "utf8")) as VtxRuleEnvelope;
  try {
    const h = assertEnvelopeIntegrity(env);
    console.log(`OK    ${file}  ${env.ruleId} v${env.semanticVersion}  ${h}`);
  } catch (e) {
    failed++;
    console.error(`FAIL  ${file}  ${(e as Error).message}`);
  }
}
process.exit(failed ? 1 : 0);
