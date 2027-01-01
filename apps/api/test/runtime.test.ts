/** Production runtime, decision stream and emergency rollback (FR-28 to FR-32, US-11, US-12). */
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  openPostgres, recordVerification, RuntimeService, saveDraft, submitForReview, verifyAssertion, verifyAuditChain, wrapPglite,
  type Db, type KeyEvidence, type ReleasePublisher, type RollbackPayload,
} from "@vtx/governance";
import { graphHash, type JdmGraph } from "@vtx/rules-core";
import { buildApp } from "../src/app.js";
import { DEV_STAFF } from "../src/auth.js";
import { DEMO_PATIENTS, DEMO_RULE, loadDemoData } from "../src/demo-data.js";
import { StubEhr } from "../src/ehr-stub.js";
import { SoftKey } from "./soft-key.js";

const rules = (p: string) => fileURLToPath(new URL(`../../../rules/${p}`, import.meta.url));
const VW = "VTX-VIRTUAL-WARD-EWS";
const REASON = "Airway row is over-calling Track 3 in clinic.";
const publisher: ReleasePublisher = { publish: async () => ({ commit: "test", undo: async () => {}, push: async () => {} }) };
let db: Db; let lite: PGlite | undefined; let app: Awaited<ReturnType<typeof buildApp>>; let ehr: StubEhr;

beforeEach(async () => {
  await app?.close();
  const url = process.env.VTX_TEST_DATABASE_URL_RUNTIME;
  if (url) {
    await db?.close();
    const { default: pg } = await import("pg" as string);
    const c = new pg.Client({ connectionString: url });
    await c.connect(); await c.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public"); await c.end();
    db = await openPostgres(url);
  } else {
    lite ??= await PGlite.create();
    await lite.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    db = await wrapPglite(lite);
  }
  app = await buildApp({ releasedRulesDir: rules("released"), db, publisher, rp: { rpId: "localhost", origin: "http://localhost:5173" }, devSignIn: true, ehr: (ehr = new StubEhr()) });
  await loadDemoData(db, rules("drafts"));
});
afterAll(async () => { await app.close(); await db.close(); });

async function as(userId: string) {
  const r = await app.inject({ method: "POST", url: "/api/v1/auth/dev-sign-in", payload: { userId } });
  const cookies = { vtx_session: r.cookies.find((c) => c.name === "vtx_session")!.value };
  const send = async (method: "GET" | "POST", url: string, payload?: object) => {
    const res = await app.inject({ method, url: "/api/v1" + url, cookies, ...(payload ? { payload } : {}) });
    return { status: res.statusCode, body: res.json() };
  };
  return { get: (u: string) => send("GET", u), post: (u: string, p: object = {}) => send("POST", u, p) };
}
type Browser = Awaited<ReturnType<typeof as>>;
async function csoWithKey() {
  const cso = await as("u-patel");
  const key = new SoftKey();
  const { code } = (await (await as("u-admin")).post("/security-keys/codes", { userId: "u-patel" })).body;
  const start = (await cso.post("/security-keys/enrol/begin", { code })).body;
  await cso.post("/security-keys/enrol/complete", { challengeId: start.challengeId, response: key.register(start.options.challenge) });
  return { cso, key };
}
async function withKey(b: Browser, key: SoftKey, url: string, begin: object) {
  const start = await b.post(`${url}/begin`, begin);
  if (start.status !== 200) return start;
  return b.post(`${url}/complete`, { challengeId: start.body.challengeId, assertion: key.authenticate(start.body.options.challenge) });
}
const sign = async (b: Browser, key: SoftKey, ruleId = DEMO_RULE, version = "2.9.1") => {
  await b.post(`/governance/rules/${ruleId}/versions/${version}/hazard`, { hazardLogId: "HAZ-VTX-005" });
  return withKey(b, key, `/governance/rules/${ruleId}/versions/${version}/sign-off`, { attestation: "Reviewed against the 18-case report." });
};
const back = (b: Browser, key: SoftKey, version = "2.9.0", ruleId = DEMO_RULE) => withKey(b, key, `/runtime/rules/${ruleId}/rollback/${version}`, { reason: REASON });
const evaluate = async (input: object = DEMO_PATIENTS[0]!.input, ruleId = DEMO_RULE, more: object = {}) =>
  (await as("u-hub")).post("/runtime/evaluate", { ruleId, patientRef: "SYN-1", input, ...more });
const audit = async () => (await db.query<{ e: { type: string; priority: string; detail: Record<string, unknown> } }>("SELECT entry AS e FROM audit_log ORDER BY seq")).map((r) => r.e);

describe("running the live rule (FR-28, FR-29)", () => {
  it("a signed release is the one that runs, from the next evaluation", async () => {
    expect((await evaluate()).body).toMatchObject({ semanticVersion: "2.9.0", outcome: { label: "Routine" } });
    const { cso, key } = await csoWithKey();
    expect((await sign(cso, key)).status).toBe(200);
    expect((await evaluate()).body).toMatchObject({ semanticVersion: "2.9.1", outcome: { label: "Track 1", kind: "TRACK_URGENT" } });
  });

  it("holds the result when a value is missing (HAZ-VTX-006)", async () => {
    expect((await evaluate(DEMO_PATIENTS[3]!.input)).body.outcome).toMatchObject({ kind: "HOLD", decidedBy: "RUNTIME_GATE" });
  });

  it("never runs the two faulty signed rules", async () => {
    const sick = { spo2: 85, rr: 30, hr: 130 };
    const ward = await evaluate(sick, VW, { episodeRef: "EP-1" });
    expect(ward).toMatchObject({ status: 503, body: { error: "RULE_BLOCKED" } });
    expect(await evaluate({}, "VCL-RULE-SLEEP-002A")).toMatchObject({ status: 503, body: { error: "RULE_BLOCKED" } });
    expect(await db.query("SELECT 1 FROM rule_decisions")).toEqual([]);
    // and the reading still reaches a clinician
    const [alert] = await db.query<{ tier: string; e: { telemetry: object } }>("SELECT tier, evaluation AS e FROM mdt_alerts");
    expect(alert).toMatchObject({ tier: "QUALITY_HOLD", e: { telemetry: sick } });
  });

  it("stops with an integrity error when the stored graph was altered", async () => {
    await db.query("ALTER TABLE rule_versions DISABLE TRIGGER guard_rule_version");
    await db.query("UPDATE rule_versions SET jdm_graph = replace(jdm_graph::text, '> 28', '> 40')::jsonb WHERE rule_id = $1 AND status = 'APPROVED_ACTIVE'", [DEMO_RULE]);
    expect(await evaluate()).toMatchObject({ status: 500, body: { error: "CRYPTOGRAPHIC_INTEGRITY_ERROR" } });
    // Changing the stored hash to match does not help: the CSO signed the original.
    const [{ g }] = await db.query<{ g: JdmGraph }>("SELECT jdm_graph AS g FROM rule_versions WHERE rule_id = $1 AND status = 'APPROVED_ACTIVE'", [DEMO_RULE]) as [{ g: JdmGraph }];
    await db.query("UPDATE rule_versions SET jdm_sha256 = $2 WHERE rule_id = $1 AND status = 'APPROVED_ACTIVE'", [DEMO_RULE, graphHash(g)]);
    expect((await evaluate()).status).toBe(500);
    expect((await audit()).at(-1)).toMatchObject({ type: "RULE_TAMPERING_BLOCKED", priority: "HIGH" });
    expect(await db.query("SELECT 1 FROM rule_decisions")).toEqual([]);
  });

  it("is for ward and MDT staff, on made-up patients only", async () => {
    expect((await (await as("u-patel")).post("/runtime/evaluate", { ruleId: DEMO_RULE, patientRef: "SYN-1", input: {} })).status).toBe(403);
    expect((await (await as("u-hub")).post("/runtime/evaluate", { ruleId: DEMO_RULE, patientRef: "9434765919", input: {} })).body.error).toBe("SYNTHETIC_ONLY");
  });

  it("Virtual Ward: takes thresholds from the plan, not the caller, and alerts the team", async () => {
    // Test only: the evidence below is made up so that a corrected graph can be signed inside this test.
    const author = DEV_STAFF.find((u) => u.userId === "u-banerjee")!;
    const jdmGraph = JSON.parse(readFileSync(rules("drafts/vtx-virtual-ward-ews-v1.0.1-candidate.jdm.json"), "utf8")) as JdmGraph;
    await saveDraft(db, author, { ruleId: VW, semanticVersion: "1.0.9", changeSummary: "Test copy of the candidate", jdmGraph });
    await recordVerification(db, VW, "1.0.9", { testSuiteId: "TEST", totalCases: 18, passedCases: 18, simulatorReportHash: "sha256:test", verifiedAtUtc: "", jdmGraphSha256: graphHash(jdmGraph) });
    await submitForReview(db, author, VW, "1.0.9", "Test submission, not a release.");
    const { cso, key } = await csoWithKey();
    expect((await sign(cso, key, VW, "1.0.9")).status).toBe(200);
    const own = { patient: { hasCustomThresholds: true, customThresholds: { spo2Red: 86, rrAmber: 26 } } };
    const r = await evaluate({ spo2: 90, rr: 16, hr: 80, ...own }, VW, { episodeRef: "EP-1" });
    expect(r.body).toMatchObject({ semanticVersion: "1.0.9", outcome: { kind: "RED_ALERT" }, alert: { tier: "RED_ALERT", evaluation: { effectiveThresholds: { spo2Red: 92 }, ehrCompositionUid: r.body.compositionUid } } });
    expect((await evaluate({ spo2: "90", rr: 16, hr: 80 }, VW, { episodeRef: "EP-2" })).body.outcome.kind).toBe("HOLD");
    // The faulty v1.0.0 is the previous release. It must not come back.
    expect(await back(cso, key, "1.0.0", VW)).toMatchObject({ status: 409, body: { error: "TARGET_CANNOT_RUN" } });
  });
});

describe("record and decision stream (FR-30, HAZ-VTX-008)", () => {
  it("writes rule, version and hash to the record, and shows its id in the stream", async () => {
    const { body } = await evaluate();
    expect(ehr.commits.at(-1)).toMatchObject({ compositionUid: body.compositionUid, patientId: "SYN-1", content: { ruleId: DEMO_RULE, semanticVersion: "2.9.0", verifiedJdmSha256: body.verifiedJdmSha256, decisionId: body.decisionId } });
    const { items, unrecorded } = (await (await as("u-patel")).get("/runtime/decisions")).body;
    expect(unrecorded).toBe(0);
    // The supplier's CSO is not in the clinic's organisation, so the patient is hidden.
    expect(items[0]).toMatchObject({ decisionId: body.decisionId, compositionUid: body.compositionUid, matched: "r5", patientRef: null });
    expect((await (await as("u-hub")).get("/runtime/decisions")).status).toBe(403);
    await expect(db.query("DELETE FROM rule_decisions")).rejects.toThrow(/append-only/);
  });

  it("still answers when the record is down, keeps the decision, and sends it later", async () => {
    let up = false;
    const sent: string[] = [];
    const runtime = new RuntimeService(db, () => async () => ({ outcome: { kind: "TRACK", label: "Track 3", action: "", decidedBy: "RULE", cautions: [] }, matched: [], ruleOutput: {} }),
      async (d) => { if (!up) throw new Error("record offline"); sent.push(d.decisionId); return { compositionUid: `${d.decisionId}::x::1` }; });
    const r = await runtime.evaluate({ orgId: "verada-clinics-ltd", patientRef: "SYN-1", episodeRef: null, ruleId: DEMO_RULE, input: {}, requestedBy: { userId: "u", registration: "R" } });
    expect(r.compositionUid).toBeNull();
    expect((await (await as("u-patel")).get("/runtime/decisions")).body.unrecorded).toBe(1);
    expect(await runtime.retryUnrecorded(-1000)).toEqual({ sent: 0, waiting: 1 });
    up = true;
    expect(await runtime.retryUnrecorded(-1000)).toEqual({ sent: 1, waiting: 0 });
    expect(await runtime.retryUnrecorded(-1000)).toEqual({ sent: 0, waiting: 0 });
    expect(sent).toEqual([r.decisionId]);
  });

  it("one decision the record refuses does not hold up the rest", async () => {
    let refuse = "";
    const runtime = new RuntimeService(db, () => async () => ({ outcome: { kind: "TRACK", label: "Track 3", action: "", decidedBy: "RULE", cautions: [] }, matched: [], ruleOutput: {} }),
      async (d) => { if (!refuse || d.decisionId === refuse) throw new Error("refused"); return { compositionUid: `${d.decisionId}::x::1` }; });
    const ask = () => runtime.evaluate({ orgId: "verada-clinics-ltd", patientRef: "SYN-1", episodeRef: null, ruleId: DEMO_RULE, input: {}, requestedBy: { userId: "u", registration: "R" } });
    const first = await ask(); await ask();
    refuse = first.decisionId;
    expect(await runtime.retryUnrecorded(-1000)).toEqual({ sent: 1, waiting: 1 });
  });
});

describe("emergency rollback (FR-31, FR-32, US-12)", () => {
  it("restores the earlier release within 5 seconds, with no failed evaluation, and keeps the record of it", async () => {
    const { cso, key } = await csoWithKey();
    await sign(cso, key);
    const nurse = await as("u-hub");
    const seen: { status: number; version: string }[] = [];
    let running = true;
    const traffic = Promise.all([1, 2, 3].map(async (n) => {
      while (running) { const r = await nurse.post("/runtime/evaluate", { ruleId: DEMO_RULE, patientRef: `SYN-${n}`, input: DEMO_PATIENTS[0]!.input }); seen.push({ status: r.status, version: r.body.semanticVersion }); }
    }));
    const from = performance.now();
    const r = await back(cso, key);
    const took = performance.now() - from;
    expect((await evaluate()).body.semanticVersion).toBe("2.9.0");
    running = false;
    await traffic;
    expect(r).toMatchObject({ status: 200, body: { stopped: "2.9.1", restored: "2.9.0" } });
    expect(took).toBeLessThan(5000);
    expect(seen.length).toBeGreaterThan(5);
    expect(seen.filter((s) => s.status !== 200)).toEqual([]);

    const entry = (await audit()).findLast((e) => e.type === "EMERGENCY_ROLLBACK")!;
    expect(entry).toMatchObject({ priority: "HIGH", detail: { reason: REASON, stopped: { semanticVersion: "2.9.1" }, restored: { semanticVersion: "2.9.0" } } });
    expect((await verifyAuditChain(db)).ok).toBe(true);
    const [{ evidence }] = await db.query<{ evidence: KeyEvidence<RollbackPayload> }>("SELECT evidence FROM rollback_log") as [{ evidence: KeyEvidence<RollbackPayload> }];
    await verifyAssertion(evidence, 0);
    await expect(verifyAssertion({ ...evidence, payload: { ...evidence.payload, reason: "other" } }, 0)).rejects.toThrow(/altered/);
    await expect(db.query("DELETE FROM rollback_log")).rejects.toThrow(/append-only/);

    const rule = (await cso.get("/runtime/production")).body.rules.find((x: { ruleId: string }) => x.ruleId === DEMO_RULE);
    expect(rule.versions.map((v: { semanticVersion: string; status: string; canRollBackTo: boolean }) => [v.semanticVersion, v.status, v.canRollBackTo]))
      .toEqual([["2.9.1", "SUPERSEDED", false], ["2.9.0", "APPROVED_ACTIVE", false]]);
    // The withdrawn version is kept, but it needs a new signed version to return.
    expect((await back(cso, key, "2.9.1")).body.error).toBe("NOT_A_PRIOR_RELEASE");
  });

  it("needs the CSO, a reason and the right key", async () => {
    const { cso, key } = await csoWithKey();
    await sign(cso, key);
    const url = `/runtime/rules/${DEMO_RULE}/rollback/2.9.0`;
    for (const who of ["u-banerjee", "u-admin", "u-hub"]) expect((await (await as(who)).post(`${url}/begin`, { reason: REASON })).status).toBe(403);
    expect((await cso.post(`${url}/begin`, { reason: "bad" })).body.error).toBe("REASON_REQUIRED");
    expect((await back(cso, new SoftKey())).body.error).toBe("KEY_NOT_VERIFIED");
    expect((await audit()).at(-1)!.type).toBe("ROLLBACK_REFUSED");
    // A sign-off challenge cannot be spent on a rollback.
    const s = (await cso.post(`${url}/begin`, { reason: REASON })).body;
    expect((await cso.post(`/governance/rules/${DEMO_RULE}/versions/2.9.1/sign-off/complete`, { challengeId: s.challengeId, assertion: key.authenticate(s.options.challenge) })).body.error).toBe("CHALLENGE_EXPIRED");
    expect((await evaluate()).body.semanticVersion).toBe("2.9.1");
  });
});
