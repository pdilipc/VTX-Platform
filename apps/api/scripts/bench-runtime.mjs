// Times 2,000 evaluations of the demo rule: database read, hash check, rule and decision saved. The patient record is not included.
// Usage: pnpm build, then: node scripts/bench-runtime.mjs [postgres url of an EMPTY database]
import { fileURLToPath } from "node:url";
import { ZenEngine } from "@gorules/zen-engine";
import { PGlite } from "@electric-sql/pglite";
import { openPostgres, RuntimeService, wrapPglite } from "@vtx/governance";
import { runPathway } from "@vtx/mod-02-pathways";
import { DEMO_PATIENTS, DEMO_RULE, demoPathway, loadDemoData } from "../dist/demo-data.js";

const db = process.argv[2] ? await openPostgres(process.argv[2]) : await wrapPglite(await PGlite.create());
await loadDemoData(db, fileURLToPath(new URL("../../../rules/drafts", import.meta.url)));
const engine = new ZenEngine();
const runtime = new RuntimeService(db, () => (g, i) => runPathway(engine, demoPathway, g, i), async (d) => ({ compositionUid: d.decisionId }));
const ms = [];
for (let n = 0; n < 2100; n++) {
  const p = DEMO_PATIENTS[n % DEMO_PATIENTS.length];
  const { latencyMs } = await runtime.evaluate({ orgId: "bench", patientRef: p.patientRef, episodeRef: null, ruleId: DEMO_RULE, input: p.input, requestedBy: { userId: "bench", registration: "bench" } });
  if (n >= 100) ms.push(latencyMs);
}
ms.sort((a, b) => a - b);
console.log(`rule decided in: median ${ms[1000]} ms, p99 ${ms[1980]} ms, slowest ${ms.at(-1)} ms`);
await db.close();
