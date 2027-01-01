import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createDevReleaseRepo, GitReleasePublisher, isolatedGitEnv, openPostgres, wrapPglite, saveDraft, recordVerification, submitForReview,
  verifyAuditChain, verifySignOffEvidence, type Db, type SignOffEvidence, type StaffUser,
} from "@vtx/governance";
import { canonicalSha256, graphHash, type JdmGraph, type VtxRuleEnvelope } from "@vtx/rules-core";
import { buildApp } from "../src/app.js";
import { DEV_STAFF } from "../src/auth.js";
import { loadExamplePathways } from "../src/authored-routes.js";
import { DEMO_RULE, loadDemoData } from "../src/demo-data.js";
import { SoftKey } from "./soft-key.js";

const rules = (p: string) => fileURLToPath(new URL(`../../../rules/${p}`, import.meta.url));
const rp = { rpId: "localhost", origin: "http://localhost:5173" };
const ATTEST = "Reviewed the 27 mmol/L gate against the 18-case report.";
const demoUrl = `/api/v1/governance/rules/${DEMO_RULE}/versions/2.9.1`;

let dir: string;
let repo: string;
let db: Db;
let lite: PGlite | undefined;
let app: Awaited<ReturnType<typeof buildApp>>;
const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", stdio: "pipe", env: isolatedGitEnv() }).trim();

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "vtx-"));
  repo = createDevReleaseRepo(dir);
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

beforeEach(async () => {
  await app?.close();
  if (process.env.VTX_TEST_DATABASE_URL) {
    await db?.close();
    // Same tests against a real PostgreSQL server. The database named here is wiped.
    const { default: pg } = await import("pg" as string);
    const c = new pg.Client({ connectionString: process.env.VTX_TEST_DATABASE_URL });
    await c.connect();
    await c.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    await c.end();
    db = await openPostgres(process.env.VTX_TEST_DATABASE_URL);
  } else {
    // One in-memory database, emptied for each test: starting a new one takes about a second.
    lite ??= await PGlite.create();
    await lite.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    db = await wrapPglite(lite);
  }
  git("tag", "--list").split("\n").filter(Boolean).forEach((t) => git("tag", "-d", t));
  git("reset", "--hard", git("rev-list", "--max-parents=0", "HEAD"));
  app = await buildApp({ releasedRulesDir: rules("released"), db, publisher: new GitReleasePublisher({ dir: repo }), rp, devSignIn: true });
  await loadDemoData(db, rules("drafts"));
  await (await as("u-patel")).post(`${demoUrl}/hazard`, { hazardLogId: "HAZ-VTX-005" });
});
afterAll(async () => { await app.close(); await db.close(); });

/** A signed-in browser. */
async function as(userId: string) {
  const r = await app.inject({ method: "POST", url: "/api/v1/auth/dev-sign-in", payload: { userId } });
  const cookies = { vtx_session: r.cookies.find((c) => c.name === "vtx_session")?.value ?? "" };
  const send = async (method: "GET" | "POST", url: string, payload?: object) => {
    const res = await app.inject({ method, url, cookies, ...(payload ? { payload } : {}) });
    return { status: res.statusCode, body: res.json() };
  };
  return { status: r.statusCode, get: (u: string) => send("GET", u), post: (u: string, p: object = {}) => send("POST", u, p) };
}
type Browser = Awaited<ReturnType<typeof as>>;

async function enrol(browser: Browser, userId: string, key = new SoftKey()) {
  const { code } = (await (await as("u-admin")).post("/api/v1/security-keys/codes", { userId })).body;
  const start = await browser.post("/api/v1/security-keys/enrol/begin", { code });
  const done = await browser.post("/api/v1/security-keys/enrol/complete", { challengeId: start.body.challengeId, response: key.register(start.body.options.challenge) });
  expect(done).toMatchObject({ status: 200 });
  return key;
}
async function sign(browser: Browser, key: SoftKey, url = demoUrl) {
  const start = await browser.post(`${url}/sign-off/begin`, { attestation: ATTEST });
  expect(start.status).toBe(200);
  return browser.post(`${url}/sign-off/complete`, { challengeId: start.body.challengeId, assertion: key.authenticate(start.body.options.challenge) });
}
const statusOf = async (version = "2.9.1") =>
  (await db.query<{ status: string }>("SELECT status FROM rule_versions WHERE rule_id = $1 AND semantic_version = $2", [DEMO_RULE, version]))[0]!.status;
const auditTypes = async () => (await db.query<{ t: string }>("SELECT entry->>'type' AS t FROM audit_log ORDER BY seq")).map((r) => r.t);

describe("released rules", () => {
  it("serves health and the verified live rules", async () => {
    expect((await app.inject("/health")).json()).toEqual({ status: "ok" });
    const live = (await app.inject("/api/v1/rules/released")).json() as { ruleId: string; semanticVersion: string }[];
    expect(live.map((r) => `${r.ruleId} ${r.semanticVersion}`).sort()).toEqual([`${DEMO_RULE} 2.9.0`, "VCL-RULE-SLEEP-002A 2.9.1", "VTX-VIRTUAL-WARD-EWS 1.0.0"]);
  });
});

describe("sign-in and roles", () => {
  it("needs a session, and keeps visiting HCAs out of governance", async () => {
    expect((await app.inject("/api/v1/governance/reviews")).statusCode).toBe(401);
    const hca = await as("u-hca");
    for (const path of ["reviews", "audit", "hazards"]) expect((await hca.get(`/api/v1/governance/${path}`)).status, path).toBe(403);
  });
  it("has no password-free sign-in unless it is switched on", async () => {
    const bare = await buildApp({ releasedRulesDir: rules("released"), db, publisher: new GitReleasePublisher({ dir: repo }), rp });
    expect((await bare.inject({ method: "POST", url: "/api/v1/auth/dev-sign-in", payload: { userId: "u-patel" } })).statusCode).toBe(404);
    await bare.close();
  });
  it("hides rules from people outside the owning organisation", async () => {
    const nurse = await as("u-hub");
    expect((await nurse.get("/api/v1/governance/reviews")).body).toEqual([]);
    expect((await nurse.get(`${demoUrl}/review`)).status).toBe(404);
  });
});

describe("CSO review (US-09)", () => {
  it("shows the diff, author, evidence, hazard and hash", async () => {
    const { body } = await (await as("u-patel")).get(`${demoUrl}/review`);
    expect(body).toMatchObject({
      status: "PENDING_CSO_REVIEW", live: { semanticVersion: "2.9.0" }, authoredBy: { registration: "DEMO-AUTHOR" },
      verification: { totalCases: 18, passedCases: 18 }, hazard: { id: "HAZ-VTX-005", residual: { score: 4, band: "LOW" } }, blockers: [],
    });
    expect(body.diff.summary).toMatchObject({ added: 2, removed: 1, changed: 0, unchanged: 3 });
    expect(body.jdmGraphSha256).toBe(body.diff.afterSha256);
  });
  it("says why an unsubmitted candidate cannot be signed", async () => {
    const { body } = await (await as("u-patel")).get("/api/v1/governance/rules/VTX-VIRTUAL-WARD-EWS/versions/1.0.1/review");
    expect(body.blockers.map((b: { code: string }) => b.code)).toEqual(["NOT_AWAITING_REVIEW", "EVIDENCE_INCOMPLETE", "HAZARD_REQUIRED"]);
    expect(body.diff.summary).toMatchObject({ changed: 0, otherLogic: 2 });
  });
});

describe("CSO sign-off (US-10)", () => {
  it("releases with a verified key: approval, supersession, signed tag, evidence, audit", async () => {
    const cso = await as("u-patel");
    const key = await enrol(cso, "u-patel");
    const { status, body } = await sign(cso, key);
    expect(status).toBe(200);
    expect(body.approval).toMatchObject({ registration: "GMC-6098765", mfaMethod: "WEBAUTHN_FIDO2", attestation: ATTEST, hazardLogId: "HAZ-VTX-005", gitReleaseTag: "release/demo-sleep-ohs-gate-v2.9.1" });
    expect([await statusOf("2.9.0"), await statusOf("2.9.1")]).toEqual(["SUPERSEDED", "APPROVED_ACTIVE"]);

    // After release the page still shows what was compared, not an empty baseline.
    expect((await cso.get(`${demoUrl}/review`)).body).toMatchObject({ live: { semanticVersion: "2.9.0" }, diff: { summary: { added: 2, removed: 1 } } });
    git("verify-tag", body.approval.gitReleaseTag);
    git("verify-commit", body.commit);
    expect(git("rev-list", "-n1", body.approval.gitReleaseTag)).toBe(body.commit);
    const file = <T>(p: string) => JSON.parse(readFileSync(join(repo, p), "utf8")) as T;
    const envelope = file<VtxRuleEnvelope>("rules/released/demo-sleep-ohs-gate-v2.9.1.vtx.json");
    const evidence = file<SignOffEvidence>("rules/sign-offs/demo-sleep-ohs-gate-v2.9.1.sign-off.json");
    await verifySignOffEvidence(envelope, evidence);

    // The key's signature covers more than the graph hash does.
    await expect(verifySignOffEvidence({ ...envelope, csoGuardrailEnvelope: { spo2RedMin: 70, spo2RedMax: 94, rrAmberMin: 20, rrAmberMax: 26 } }, evidence)).rejects.toThrow(/does not match/);
    await expect(verifySignOffEvidence(envelope, { ...evidence, payload: { ...evidence.payload, nonce: "x" } })).rejects.toThrow(/altered/);

    const audit = (await cso.get("/api/v1/governance/audit")).body;
    expect(audit.chain.ok).toBe(true);
    expect(audit.entries[0]).toMatchObject({ type: "CSO_CRYPTOGRAPHIC_RELEASE", priority: "HIGH", actor: { registration: "GMC-6098765" }, detail: { attestation: ATTEST, supersedes: "2.9.0" } });
  });

  it("refuses anyone who worked on the draft, even if someone else saved it last (403)", async () => {
    const dual = DEV_STAFF.find((u) => u.userId === "u-dual")!;
    const other = DEV_STAFF.find((u) => u.userId === "u-banerjee")!;
    const id = "DEMO-SHARED-DRAFT";
    const [{ g }] = await db.query<{ g: JdmGraph }>("SELECT jdm_graph AS g FROM rule_versions WHERE rule_id = $1 AND semantic_version = '2.9.1'", [DEMO_RULE]) as [{ g: JdmGraph }];
    const input = { ruleId: id, semanticVersion: "1.0.0", changeSummary: "First version of the rule", jdmGraph: g };
    await saveDraft(db, dual, input);
    await saveDraft(db, other, input);
    await recordVerification(db, id, "1.0.0", { testSuiteId: "T", totalCases: 18, passedCases: 18, simulatorReportHash: "sha256:x", verifiedAtUtc: "", jdmGraphSha256: graphHash(g) });
    await submitForReview(db, other, id, "1.0.0", "Rationale for the shared draft.");
    const browser = await as("u-dual");
    await enrol(browser, "u-dual");
    const r = await browser.post(`/api/v1/governance/rules/${id}/versions/1.0.0/sign-off/begin`, { attestation: ATTEST });
    expect(r).toMatchObject({ status: 403, body: { error: "SELF_APPROVAL_BLOCKED" } });
    expect((await auditTypes()).at(-1)).toBe("SIGN_OFF_REFUSED");
  });

  it("refuses authors and admins (403)", async () => {
    for (const who of ["u-banerjee", "u-admin"]) {
      expect((await (await as(who)).post(`${demoUrl}/sign-off/begin`, { attestation: ATTEST })).status).toBe(403);
      expect((await (await as(who)).post(`${demoUrl}/return`, { notes: "Please reconsider this gate." })).status).toBe(403);
    }
  });

  it("needs an attestation and an enrolled key", async () => {
    const cso = await as("u-patel");
    expect((await cso.post(`${demoUrl}/sign-off/begin`, { attestation: "ok" })).body.error).toBe("ATTESTATION_REQUIRED");
    expect((await cso.post(`${demoUrl}/sign-off/begin`, { attestation: "5xX2j-5AB0GdMOIXCH-Y5A" })).body.error).toBe("ATTESTATION_REQUIRED"); // a code pasted into the wrong box
    expect((await cso.post(`${demoUrl}/sign-off/begin`, { attestation: ATTEST })).body.error).toBe("NO_SECURITY_KEY");
  });

  it.each([
    ["a different key", async () => new SoftKey()],
    ["another website's signature", async (k: SoftKey) => { k.origin = "https://phish.example"; return k; }],
    ["no PIN or biometric", async (k: SoftKey) => { k.verified = false; return k; }],
    ["a cloned key (counter went backwards)", async (k: SoftKey) => { k.counter = -1; return k; }, 5],
  ] as const)("rejects %s (401) and releases nothing", async (_n, spoil, startCounter?: number) => {
    const cso = await as("u-patel");
    const key = new SoftKey();
    key.counter = startCounter ?? 0;
    await enrol(cso, "u-patel", key);
    const r = await sign(cso, await spoil(key));
    expect(r).toMatchObject({ status: 401, body: { error: "KEY_NOT_VERIFIED" } });
    expect(await statusOf()).toBe("PENDING_CSO_REVIEW");
    expect(git("tag", "--list")).toBe("");
    expect((await auditTypes()).at(-1)).toBe("SIGN_OFF_REFUSED");
  });

  it("uses each challenge once, in the session that asked for it", async () => {
    const cso = await as("u-patel");
    const key = await enrol(cso, "u-patel");
    const start = await cso.post(`${demoUrl}/sign-off/begin`, { attestation: ATTEST });
    const send = (b: Browser) => b.post(`${demoUrl}/sign-off/complete`, { challengeId: start.body.challengeId, assertion: key.authenticate(start.body.options.challenge) });
    expect((await send(await as("u-patel"))).body.error).toBe("CHALLENGE_EXPIRED"); // another browser
    expect((await send(cso)).status).toBe(200);
    expect((await send(cso)).body.error).toBe("CHALLENGE_EXPIRED"); // replay
  });

  it("stops if the draft was returned after signing began", async () => {
    const cso = await as("u-patel");
    const key = await enrol(cso, "u-patel");
    const start = await cso.post(`${demoUrl}/sign-off/begin`, { attestation: ATTEST });
    await cso.post(`${demoUrl}/return`, { notes: "Please recheck the airway row." });
    const r = await cso.post(`${demoUrl}/sign-off/complete`, { challengeId: start.body.challengeId, assertion: key.authenticate(start.body.options.challenge) });
    expect(r).toMatchObject({ status: 409, body: { error: "NOT_AWAITING_REVIEW" } });
  });

  it("stops if the hazard was changed after signing began", async () => {
    const cso = await as("u-patel");
    const key = await enrol(cso, "u-patel");
    const start = await cso.post(`${demoUrl}/sign-off/begin`, { attestation: ATTEST });
    await cso.post(`${demoUrl}/hazard`, { hazardLogId: "HAZ-VTX-002" });
    const r = await cso.post(`${demoUrl}/sign-off/complete`, { challengeId: start.body.challengeId, assertion: key.authenticate(start.body.options.challenge) });
    expect(r).toMatchObject({ status: 409, body: { error: "CHANGED_SINCE_REVIEW" } });
  });

  it("two sign-offs at once release only once", async () => {
    const cso = await as("u-patel");
    const key = await enrol(cso, "u-patel");
    const a = await cso.post(`${demoUrl}/sign-off/begin`, { attestation: ATTEST });
    const b = await cso.post(`${demoUrl}/sign-off/begin`, { attestation: ATTEST });
    const both = await Promise.all([a, b].map((s) => cso.post(`${demoUrl}/sign-off/complete`, { challengeId: s.body.challengeId, assertion: key.authenticate(s.body.options.challenge) })));
    expect(both.filter((r) => r.status === 200)).toHaveLength(1);
    expect(git("tag", "--list").split("\n")).toHaveLength(1);
    expect(await statusOf()).toBe("APPROVED_ACTIVE");
  });

  it("releases nothing when Git cannot write the signed tag", async () => {
    const cso = await as("u-patel");
    const key = await enrol(cso, "u-patel");
    const signingKey = git("config", "user.signingkey");
    git("config", "user.signingkey", "missing-key");
    const head = git("rev-parse", "HEAD");
    const r = await sign(cso, key).finally(() => git("config", "user.signingkey", signingKey));
    expect(r).toMatchObject({ status: 503, body: { error: "RELEASE_REPOSITORY_NOT_READY" } });
    expect([await statusOf("2.9.0"), await statusOf("2.9.1")]).toEqual(["APPROVED_ACTIVE", "PENDING_CSO_REVIEW"]);
    expect([git("rev-parse", "HEAD"), git("status", "--porcelain"), git("tag", "--list")]).toEqual([head, "", ""]);
    expect((await sign(cso, key)).status).toBe(200); // and it works once fixed
  });
});

describe("a pathway a clinician wrote", () => {
  const ID = "EXAMPLE-HEART-FAILURE", one = `/api/v1/authored-pathways/${ID}`;
  const reviewUrl = (v: string) => `/api/v1/governance/rules/${ID}/versions/${v}`;
  const form = { safetyRationale: "Every limit was checked against the clinic's protocol.", changeSummary: "Clearer purpose for the ward team." };

  it("is sent, returned, corrected, signed as a whole, run, and changed again", async () => {
    await loadExamplePathways(db);
    const author = await as("u-banerjee"), cso = await as("u-patel");
    const opened = (await author.get(one)).body;
    expect(opened.review).toBeNull();
    expect((await cso.post(`${one}/submit`, { ...form, openedVersion: 1 })).status).toBe(403);
    expect((await author.post(`${one}/submit`, { ...form, openedVersion: 2 })).body.error).toBe("CHANGED_SINCE_OPENED");
    // A cell the engine cannot read, and a test that fails, are caught here, whatever the browser showed.
    const save = async (content: object, openedVersion: number) => (await author.post(`${one}/save`, { content, openedVersion })).body;
    const broken = structuredClone(opened.content);
    const table = broken.graph.nodes.find((n: any) => n.type === "decisionTableNode").content;
    const column = table.inputs.find((c: any) => table.rules[0][c.id]?.trim());
    table.rules[0][column.id] = "=> banana split";
    await save(broken, 1);
    expect((await author.post(`${one}/submit`, { ...form, openedVersion: 2 })).body).toMatchObject({ error: "PATHWAY_NOT_FINISHED", message: expect.stringContaining("cannot be read") });
    const wrong = structuredClone(opened.content);
    const t = wrong.tests.findIndex((x: any) => x.expected !== "HOLD"), other = wrong.tests.find((x: any) => x.expected !== "HOLD" && x.expected !== wrong.tests[t].expected);
    wrong.tests.push({ ...wrong.tests[t], id: "wrong-test", name: "Wrong on purpose", expected: other.expected });
    await save(wrong, 2);
    expect((await author.post(`${one}/submit`, { ...form, openedVersion: 3 })).body).toMatchObject({ error: "TESTS_FAILED", message: expect.stringContaining("Wrong on purpose") });
    await save(opened.content, 3);

    const sent = await author.post(`${one}/submit`, { ...form, openedVersion: 4 });
    expect(sent).toMatchObject({ status: 200, body: { review: { semanticVersion: "1.0.0", state: "WITH_CSO", same: true, live: null } } });
    const better = { ...opened.content, purpose: "Adults at home after a heart failure admission, checked every day." };
    expect((await author.post(`${one}/save`, { content: better, openedVersion: 4 })).body.error).toBe("WITH_THE_CSO");
    expect((await author.post(`${one}/submit`, { ...form, openedVersion: 4 })).body.error).toBe("WITH_THE_CSO");
    const review = (await cso.get(`${reviewUrl("1.0.0")}/review`)).body;
    expect(review).toMatchObject({ blockers: [{ code: "HAZARD_REQUIRED" }], canLinkHazard: true, hazard: null, live: null, livePathwayContent: null, pathwayContent: { name: opened.content.name, checkIn: opened.content.checkIn, followUps: opened.content.followUps } });
    expect((await cso.get("/api/v1/governance/reviews")).body).toContainEqual(expect.objectContaining({ ruleId: ID, name: opened.content.name }));
    expect((await author.get("/api/v1/pathways")).body.some((v: any) => v.ruleId === ID)).toBe(false);

    await cso.post(`${reviewUrl("1.0.0")}/return`, { notes: "Say in the purpose how often they are checked." });
    expect((await author.get(one)).body.review).toMatchObject({ state: "RETURNED", feedback: { notes: "Say in the purpose how often they are checked." } });
    await save(better, 4);
    expect((await author.post(`${one}/submit`, { ...form, openedVersion: 5 })).body.review).toMatchObject({ semanticVersion: "1.0.0", state: "WITH_CSO" });

    const key = await enrol(cso, "u-patel");
    // The author says what could go wrong. Only the CSO decides the hazard, and nothing is signed before that.
    expect((await cso.post(`${reviewUrl("1.0.0")}/sign-off/begin`, { attestation: ATTEST })).body.error).toBe("HAZARD_REQUIRED");
    expect((await author.post(`${reviewUrl("1.0.0")}/hazard`, { hazardLogId: "HAZ-VTX-003" })).status).toBe(403);
    expect((await cso.post(`${reviewUrl("1.0.0")}/hazard`, { hazardLogId: "HAZ-VTX-999" })).body.error).toBe("UNKNOWN_HAZARD");
    expect((await cso.post(`${reviewUrl("1.0.0")}/hazard`, { hazardLogId: "HAZ-VTX-007" })).body.error).toBe("SOFTWARE_HAZARD");
    const fluid = { situation: "Fluid builds up at home and nobody notices until an emergency admission.", controls: "Daily weight and oxygen checks with a same-day call.", initial: { severity: 4, likelihood: 3 }, residual: { severity: 4, likelihood: 1 } };
    const add = (more: object) => cso.post(`${reviewUrl("1.0.0")}/hazard`, { hazard: { ...fluid, ...more } });
    expect((await add({ residual: { severity: 5, likelihood: 5 } })).body.error).toBe("HAZARD_NOT_COMPLETE");
    expect((await add({ initial: { severity: 6, likelihood: 3 } })).body.error).toBe("HAZARD_NOT_COMPLETE");
    expect((await add({ residual: fluid.initial, initial: { severity: 5, likelihood: 5 } })).body).toMatchObject({ id: "HAZ-VTX-011", residual: { score: 12, band: "HIGH" } });
    expect((await add({})).body).toMatchObject({ id: "HAZ-VTX-012", initial: { score: 12, band: "HIGH" }, residual: { score: 4, band: "LOW" } });
    expect((await cso.get("/api/v1/governance/hazards")).body).toHaveLength(12);
    await expect(db.query("DELETE FROM added_hazards")).rejects.toThrow("append-only");
    expect(await sign(cso, key, reviewUrl("1.0.0"))).toMatchObject({ status: 200 });
    const file = <T>(f: string) => JSON.parse(readFileSync(join(repo, f), "utf8")) as T;
    const envelope = file<VtxRuleEnvelope>("rules/released/example-heart-failure-v1.0.0.vtx.json");
    const evidence = file<SignOffEvidence>("rules/sign-offs/example-heart-failure-v1.0.0.sign-off.json");
    await verifySignOffEvidence(envelope, evidence);
    expect((await cso.get("/api/v1/runtime/production")).body.rules.find((x: { ruleId: string }) => x.ruleId === ID)).toMatchObject({ name: opened.content.name, live: { hazardLogId: "HAZ-VTX-012" } });
    expect(evidence.payload).toMatchObject({ hazardLogId: "HAZ-VTX-012", hazard: { situation: fluid.situation } });
    await expect(db.query("UPDATE rule_versions SET hazard_log_id = 'HAZ-VTX-001' WHERE rule_id = $1 AND semantic_version = '1.0.0'", [ID])).rejects.toThrow(/hazard cannot change/);
    expect((await cso.post(`${reviewUrl("1.0.0")}/hazard`, { hazardLogId: "HAZ-VTX-001" })).body.error).toBe("NOT_AWAITING_REVIEW");
    // Changing the check-in wording alone breaks the signature, even if its own hash is redone to match.
    const edited = { ...envelope.pathwayContent, purpose: "Changed afterwards" };
    await expect(verifySignOffEvidence({ ...envelope, pathwayContent: edited }, evidence)).rejects.toThrow();
    await expect(verifySignOffEvidence({ ...envelope, pathwayContent: edited, csoApproval: { ...envelope.csoApproval!, pathwaySha256: canonicalSha256(edited) } }, evidence)).rejects.toThrow(/does not match/);
    expect((await author.get(one)).body.review).toMatchObject({ state: "SIGNED", same: true, live: "1.0.0" });
    expect((await author.post(`${one}/submit`, { ...form, openedVersion: 5 })).body.error).toBe("NOTHING_CHANGED");

    const hub = await as("u-hub");
    const run = () => hub.post("/api/v1/runtime/evaluate", { ruleId: ID, patientRef: "SYN-9001", input: {} });
    expect((await run()).body).toMatchObject({ semanticVersion: "1.0.0", outcome: { kind: "HOLD" } });

    // Only the check-in wording changes: the rules are the same, and it still needs a new signature.
    const reworded = structuredClone(better);
    reworded.checkIn.steps[0].text += " Please answer today.";
    expect((await save(reworded, 5)).review).toMatchObject({ state: "SIGNED", same: false });
    expect((await author.post(`${one}/submit`, { ...form, changeSummary: "short", openedVersion: 6 })).status).toBe(422);
    expect((await author.post(`${one}/submit`, { ...form, openedVersion: 6 })).body.review).toMatchObject({ semanticVersion: "1.1.0", state: "WITH_CSO", live: "1.0.0" });
    expect((await cso.get(`${reviewUrl("1.1.0")}/review`)).body).toMatchObject({ previousHazardId: "HAZ-VTX-012", hazard: null, diff: { identical: true }, livePathwayContent: { checkIn: better.checkIn }, pathwayContent: { checkIn: reworded.checkIn } });

    // Behind the database's back: what runs must be what was signed.
    await db.query("ALTER TABLE rule_versions DISABLE TRIGGER ALL");
    await db.query(`UPDATE rule_versions SET pathway_content = jsonb_set(pathway_content, '{purpose}', '"Changed"') WHERE rule_id = $1`, [ID]);
    await db.query("ALTER TABLE rule_versions ENABLE TRIGGER ALL");
    expect((await run()).body).toMatchObject({ message: expect.stringContaining("does not match the hash") });
    expect((await cso.get(`${reviewUrl("1.1.0")}/review`)).body.blockers.map((b: any) => b.code)).toContain("GRAPH_HASH_MISMATCH");
  });

  it("cannot be signed by anyone who ever worked on it, and the database locks it once sent", async () => {
    await loadExamplePathways(db);
    const author = await as("u-banerjee");
    const { content } = (await author.get(one)).body;
    // The CSO is made to look like an earlier author.
    await db.query("INSERT INTO authored_pathways SELECT pathway_id, 2, owner_org, content, sha256, jsonb_build_object('name', 'Dr R. Patel', 'registration', $2::text), saved_at FROM authored_pathways WHERE pathway_id = $1", [ID, DEV_STAFF.find((s) => s.userId === "u-patel")!.registration]);
    expect((await author.post(`${one}/save`, { content: { ...content, purpose: "Saved last by somebody else entirely." }, openedVersion: 2 })).status).toBe(200);
    expect((await author.post(`${one}/submit`, { ...form, openedVersion: 3 })).status).toBe(200);
    const review = (await (await as("u-patel")).get(`${reviewUrl("1.0.0")}/review`)).body;
    expect(review.blockers.map((b: any) => b.code)).toEqual(["SELF_APPROVAL_BLOCKED", "HAZARD_REQUIRED"]);
    expect(review.canLinkHazard).toBe(false);
    expect((await (await as("u-patel")).post(`${reviewUrl("1.0.0")}/hazard`, { hazardLogId: "HAZ-VTX-003" })).status).toBe(403);
    expect((await (await as("u-patel")).post(`${reviewUrl("1.0.0")}/sign-off/begin`, { attestation: ATTEST })).status).toBe(403);
    await expect(db.query(`UPDATE rule_versions SET pathway_content = '{}'::jsonb WHERE rule_id = $1`, [ID])).rejects.toThrow();
  });
});

describe("return to draft (FR-27)", () => {
  it("needs notes, keeps them, and needs a new simulator run before resubmission", async () => {
    const cso = await as("u-patel");
    expect((await cso.post(`${demoUrl}/return`, { notes: "no" })).body.error).toBe("FEEDBACK_REQUIRED");
    const notes = "Please add a case for BMI exactly 35.";
    expect((await cso.post(`${demoUrl}/return`, { notes })).status).toBe(200);
    expect(await statusOf()).toBe("DRAFT");
    expect((await cso.get(`${demoUrl}/review`)).body.feedback[0]).toMatchObject({ notes, returnedBy: { name: "Dr R. Patel" } });
    const author = DEV_STAFF.find((u) => u.userId === "u-banerjee")!;
    await expect(submitForReview(db, author, DEMO_RULE, "2.9.1", "Nothing changed, trying again.")).rejects.toMatchObject({ statusCode: 422 });
  });
});

describe("security key enrolment", () => {
  it("needs a one-time code issued by an admin for that person", async () => {
    const cso = await as("u-patel");
    const admin = await as("u-admin");
    expect((await cso.post("/api/v1/security-keys/codes", { userId: "u-patel" })).status).toBe(403);
    expect((await cso.post("/api/v1/security-keys/enrol/begin", { code: "guess" })).body.error).toBe("ENROLMENT_CODE_INVALID");
    const { code } = (await admin.post("/api/v1/security-keys/codes", { userId: "u-dual" })).body;
    expect((await cso.post("/api/v1/security-keys/enrol/begin", { code })).status).toBe(403); // someone else's code
    const dual = await as("u-dual");
    expect((await dual.post("/api/v1/security-keys/enrol/begin", { code })).status).toBe(200);
    expect((await dual.post("/api/v1/security-keys/enrol/begin", { code })).status).toBe(403); // used
  });
});

describe("pre-CSO gate and database rules (US-08)", () => {
  const author: StaffUser = DEV_STAFF.find((u) => u.userId === "u-banerjee")!;
  const draft = async () => {
    const [row] = await db.query<{ g: JdmGraph }>("SELECT jdm_graph AS g FROM rule_versions WHERE rule_id = $1 AND semantic_version = '2.9.1'", [DEMO_RULE]);
    return saveDraft(db, author, { ruleId: "DEMO-GATE", semanticVersion: "1.0.0", changeSummary: "Gate test draft", jdmGraph: row!.g });
  };
  const evidence = (jdmGraphSha256: string, totalCases = 18, passedCases = totalCases) =>
    ({ testSuiteId: "T", totalCases, passedCases, simulatorReportHash: "sha256:x", verifiedAtUtc: "", jdmGraphSha256 });
  const submit = (why = "A long enough rationale.") => submitForReview(db, author, "DEMO-GATE", "1.0.0", why);

  it("blocks failed, short, missing or mismatched evidence, and a missing rationale", async () => {
    const { jdmSha256 } = await draft();
    await expect(submit()).rejects.toMatchObject({ statusCode: 422 });
    for (const [t, p] of [[18, 17], [17, 17]] as const) {
      await recordVerification(db, "DEMO-GATE", "1.0.0", evidence(jdmSha256, t, p));
      await expect(submit()).rejects.toMatchObject({ statusCode: 422, code: "EVIDENCE_INCOMPLETE" });
    }
    await expect(recordVerification(db, "DEMO-GATE", "1.0.0", evidence("sha256:other"))).rejects.toMatchObject({ statusCode: 409 });
    await recordVerification(db, "DEMO-GATE", "1.0.0", evidence(jdmSha256));
    await expect(submit("")).rejects.toMatchObject({ code: "RATIONALE_REQUIRED" });
    await submit();
    await expect(draft()).rejects.toMatchObject({ statusCode: 409 });
  });

  it("the database itself refuses edits, deletions, self-approval and unsigned releases", async () => {
    const sql = (s: string) => db.query(s);
    const where = `WHERE rule_id = '${DEMO_RULE}' AND semantic_version = '2.9.1'`;
    await expect(sql(`UPDATE rule_versions SET jdm_graph = '{}' ${where}`)).rejects.toThrow(/cannot be edited/);
    await expect(sql(`DELETE FROM rule_versions ${where}`)).rejects.toThrow(/cannot be deleted/);
    await expect(sql(`UPDATE rule_versions SET status = 'SUPERSEDED' ${where}`)).rejects.toThrow(/not allowed/);
    await sql(`UPDATE rule_versions SET status = 'SUPERSEDED' WHERE rule_id = '${DEMO_RULE}' AND semantic_version = '2.9.0'`);
    await expect(sql(`UPDATE rule_versions SET status = 'APPROVED_ACTIVE' ${where}`)).rejects.toThrow(/needs a CSO approval/);
    await expect(sql(`UPDATE rule_versions SET status = 'APPROVED_ACTIVE', cso_approval = jsonb_build_object('jdmGraphSha256', jdm_sha256, 'registration', 'DEMO-AUTHOR') ${where}`)).rejects.toThrow(/self-approval/);
    await expect(sql("UPDATE audit_log SET hash = 'x'")).rejects.toThrow(/append-only/);
    await expect(sql("DELETE FROM audit_log")).rejects.toThrow(/append-only/);
    await expect(sql("TRUNCATE review_feedback")).rejects.toThrow(/append-only/);
  });

  it("detects an audit entry changed behind the database's back", async () => {
    expect((await verifyAuditChain(db)).ok).toBe(true);
    await db.query("ALTER TABLE audit_log DISABLE TRIGGER append_only");
    await db.query("UPDATE audit_log SET entry = jsonb_set(entry, '{type}', '\"X\"') WHERE seq = 2");
    expect(await verifyAuditChain(db)).toMatchObject({ ok: false, brokenAtSeq: 2 });
  });
});
