import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDevReleaseRepo, GitReleasePublisher, openPglite, openPostgres } from "@vtx/governance";
import { sweepQueues } from "@vtx/mod-01-mdt";
import { StubEhr } from "./ehr-stub.js";
import { buildApp } from "./app.js";
import { loadMdtDemo, repeatDemoSignal } from "./mdt-demo.js";
import { loadDemoData } from "./demo-data.js";
import { loadExamplePathways } from "./authored-routes.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const env = process.env;
const production = env.NODE_ENV === "production";
if (production) {
  // Fail closed until staff SSO replaces the sign-in stub.
  throw new Error("Staff SSO is not connected yet, so VTX does not run in production mode.");
}

// Development: everything lives in .vtx-dev/ (delete it to start again). DATABASE_URL uses PostgreSQL instead.
const devDir = env.VTX_DEV_DIR ?? join(root, ".vtx-dev");
mkdirSync(devDir, { recursive: true });
const db = env.DATABASE_URL ? await openPostgres(env.DATABASE_URL) : await openPglite(join(devDir, "db"));
const publisher = new GitReleasePublisher({
  dir: env.VTX_RELEASE_REPO_DIR ?? createDevReleaseRepo(devDir),
  ...(env.VTX_RELEASE_REMOTE ? { remote: env.VTX_RELEASE_REMOTE } : {}),
});
const ehr = new StubEhr(); // replaced by MOD-09
const app = await buildApp({
  releasedRulesDir: env.VTX_RELEASED_RULES_DIR ?? join(root, "rules/released"),
  db, publisher, devSignIn: true, ehr, repeatDemoSignal, draftRulesDir: join(root, "rules/drafts"),
  rp: { rpId: env.VTX_RP_ID ?? "localhost", origin: env.VTX_ORIGIN ?? "http://localhost:5173" },
});
await loadDemoData(db, join(root, "rules/drafts"));
await loadMdtDemo(db, ehr);
await loadExamplePathways(db);
let sweeping = false;
setInterval(() => {
  if (sweeping) return;
  sweeping = true;
  sweepQueues(db, new Date()).catch((e: Error) => console.error("MDT queue sweep:", e.message)).finally(() => { sweeping = false; });
}, 60_000).unref();
await app.listen({ port: Number(env.PORT ?? 3000), host: "127.0.0.1" });
console.log("VTX API on http://127.0.0.1:" + (env.PORT ?? 3000) + " (development, synthetic data)");
