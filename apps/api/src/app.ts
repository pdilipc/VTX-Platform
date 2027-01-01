import Fastify, { type FastifyError } from "fastify";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assertEnvelopeIntegrity, type VtxRuleEnvelope } from "@vtx/rules-core";
import {
  GovernanceError, importReleased, listVersions, requirePermission, SignOffService, toEnvelope,
  type Db, type RelyingParty, type ReleasePublisher, type StaffUser,
} from "@vtx/governance";
import type { EhrAdapter } from "@vtx/contracts";
import { createMdtTables } from "@vtx/mod-01-mdt";
import { DEV_STAFF, registerAuth } from "./auth.js";
import { registerGovernanceRoutes } from "./governance-routes.js";
import { registerDemoReadings } from "./demo-readings.js";
import { StubEhr } from "./ehr-stub.js";
import { registerMdtRoutes } from "./mdt-routes.js";
import { sleepRecommender } from "./mdt-tracks.js";
import { createCheckInTables, registerCheckInRoutes } from "./check-in-routes.js";
import { createAuthoredTables, registerAuthoredRoutes } from "./authored-routes.js";
import { registerPathwayRoutes } from "./pathway-routes.js";
import { registerRuntimeRoutes } from "./runtime-routes.js";

export interface AppOptions {
  releasedRulesDir: string;
  db: Db;
  publisher: ReleasePublisher;
  rp: RelyingParty;
  staff?: StaffUser[];
  devSignIn?: boolean;
  /** Tests set the clock. */
  now?: () => Date;
  ehr?: EhrAdapter;
  /** Starts the demo patient's alert again. Used only with devSignIn. */
  repeatDemoSignal?: (db: Db, restart: boolean, now: Date) => Promise<void>;
  /** Unsigned candidates for the synthetic "try a reading" route. Used only with devSignIn. */
  draftRulesDir?: string;
}

export async function buildApp(opts: AppOptions) {
  const app = Fastify({ logger: false, bodyLimit: 1_000_000 });
  const staff = opts.staff ?? DEV_STAFF;

  app.setErrorHandler((err: FastifyError, _req, reply) => {
    if (err instanceof GovernanceError) return reply.code(err.statusCode).send({ error: err.code, message: err.message });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: "BAD_REQUEST", message: err.message });
    console.error(err);
    return reply.code(500).send({ error: "INTERNAL", message: "Something went wrong. Nothing was released." });
  });

  await createMdtTables(opts.db);
  await createCheckInTables(opts.db);
  await createAuthoredTables(opts.db);
  // Load and verify every signed rule at start-up. Fail closed: a bad envelope stops the server.
  await importReleased(opts.db, readdirSync(opts.releasedRulesDir)
    .filter((f) => f.endsWith(".vtx.json"))
    .map((f) => JSON.parse(readFileSync(join(opts.releasedRulesDir, f), "utf8")) as VtxRuleEnvelope));

  app.get("/health", async () => ({ status: "ok" }));
  app.get("/api/v1/rules/released", async () => (await listVersions(opts.db, ["APPROVED_ACTIVE"]))
    .map((v) => ({ ruleId: v.ruleId, semanticVersion: v.semanticVersion, sha256: assertEnvelopeIntegrity(toEnvelope(v)) })));

  const { sessionOf } = await registerAuth(app, { db: opts.db, staff, devSignIn: opts.devSignIn ?? false, secureCookie: opts.rp.origin.startsWith("https:") });
  const signOff = new SignOffService(opts.db, opts.rp, opts.publisher);
  registerGovernanceRoutes(app, { db: opts.db, rp: opts.rp, signOff, staff, sessionOf });
  registerPathwayRoutes(app, { db: opts.db, sessionOf });
  registerCheckInRoutes(app, { db: opts.db, sessionOf });
  registerAuthoredRoutes(app, { db: opts.db, sessionOf });
  const now = opts.now ?? (() => new Date());
  const ehr = opts.ehr ?? new StubEhr();
  registerMdtRoutes(app, { db: opts.db, staff, sessionOf, now, ehr, recommender: sleepRecommender({ db: opts.db, ehr, draftRulesDir: opts.devSignIn ? opts.draftRulesDir : undefined }) });
  if (opts.devSignIn && opts.repeatDemoSignal) app.post<{ Body: { restart?: boolean } }>("/api/v1/dev/repeat-signal", {
    schema: { body: { type: "object", properties: { restart: { type: "boolean" } } } },
  }, async (req) => {
    requirePermission(sessionOf(req).user, "task:work");
    await opts.repeatDemoSignal!(opts.db, req.body?.restart ?? false, now());
    return { ok: true };
  });
  await registerRuntimeRoutes(app, { db: opts.db, rp: opts.rp, sessionOf, now, ehr, demo: opts.devSignIn ?? false });
  if (opts.devSignIn && opts.draftRulesDir) registerDemoReadings(app, { db: opts.db, sessionOf, now, ehr, draftRulesDir: opts.draftRulesDir });
  return app;
}
