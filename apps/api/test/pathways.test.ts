import { newPathway } from "@vtx/mod-02-pathways";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { openPglite, type Db, type ReleasePublisher } from "@vtx/governance";
import { graphHash, type JdmGraph } from "@vtx/rules-core";
import { buildApp } from "../src/app.js";
import { loadExamplePathways } from "../src/authored-routes.js";
import { loadDemoData } from "../src/demo-data.js";

const rules = (p: string) => fileURLToPath(new URL(`../../../rules/${p}`, import.meta.url));
const VW = "/api/v1/pathways/VTX-VIRTUAL-WARD-EWS/versions";
const SUMMARY = "Add a red row for a low respiratory rate";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
beforeAll(async () => {
  db = await openPglite();
  app = await buildApp({ releasedRulesDir: rules("released"), db, publisher: {} as ReleasePublisher, rp: { rpId: "localhost", origin: "http://localhost:5173" }, devSignIn: true });
  await loadDemoData(db, rules("drafts"));
}, 30_000);
afterAll(async () => { await app.close(); await db.close(); });

async function as(userId: string) {
  const r = await app.inject({ method: "POST", url: "/api/v1/auth/dev-sign-in", payload: { userId } });
  const cookies = { vtx_session: r.cookies[0]!.value };
  const send = async (method: "GET" | "POST", url: string, payload?: object) => {
    const res = await app.inject({ method, url, cookies, ...(payload ? { payload } : {}) });
    return { status: res.statusCode, body: res.json() };
  };
  return { get: (u: string) => send("GET", u), post: (u: string, p: object = {}) => send("POST", u, p) };
}
/** The candidate with a made-up low respiratory rate row. A test fixture, not a clinical proposal. */
const withLowRr = (g: JdmGraph): JdmGraph => {
  const c = structuredClone(g) as any;
  const { rules } = c.nodes.find((n: any) => n.id === "node-ews-ladder").content;
  rules.splice(2, 0, { ...rules[1], _id: "test-low-rr", "in-rr": "<= 8" });
  return c;
};

describe("roles", () => {
  it("lets a CSO and the clinic read but not write", async () => {
    const cso = await as("u-patel");
    expect((await cso.get("/api/v1/pathways")).status).toBe(200);
    const v = (await cso.get(`${VW}/1.0.1`)).body;
    for (const [path, body] of [["save", { jdmGraph: v.jdmGraph, changeSummary: SUMMARY, openedSha256: v.jdmGraphSha256 }], ["verify", {}], ["submit", { safetyRationale: "A long enough rationale." }]] as const)
      expect((await cso.post(`${VW}/1.0.1/${path}`, body)).status).toBe(403);
    const nurse = await as("u-hub");
    expect((await nurse.get("/api/v1/pathways")).body).toEqual((await cso.get("/api/v1/pathways")).body);
    expect((await nurse.get(`${VW}/1.0.1`)).status).toBe(200);
    for (const [path, body] of [["save", { jdmGraph: v.jdmGraph, changeSummary: SUMMARY, openedSha256: v.jdmGraphSha256 }], ["verify", {}], ["submit", { safetyRationale: "A long enough rationale." }]] as const)
      expect((await nurse.post(`${VW}/1.0.1/${path}`, body)).status).toBe(403);
    expect((await app.inject("/api/v1/pathways")).statusCode).toBe(401);
  });
});

describe("draft to submission (US-04, US-06, US-07, US-08)", () => {
  it("saves, tests on the server, blocks a failing rule, then submits and locks a passing one", async () => {
    const author = await as("u-banerjee");
    const opened = (await author.get(`${VW}/1.0.1`)).body;
    const save = (jdmGraph: JdmGraph, openedSha256: string, changeSummary = SUMMARY) => author.post(`${VW}/1.0.1/save`, { jdmGraph, openedSha256, changeSummary });
    const submit = () => author.post(`${VW}/1.0.1/submit`, { safetyRationale: "Low rates now alert; full suite passes." });

    // The candidate has a known gap, so it cannot be submitted.
    const failed = (await author.post(`${VW}/1.0.1/verify`)).body;
    expect(failed).toMatchObject({ totalCases: 20, passedCases: 19, status: "DRAFT" });
    expect(await submit()).toMatchObject({ status: 422, body: { error: "EVIDENCE_INCOMPLETE" } });

    expect((await save(withLowRr(opened.jdmGraph), opened.jdmGraphSha256, "short")).body.error).toBe("CHANGE_SUMMARY_REQUIRED");
    const saved = (await save(withLowRr(opened.jdmGraph), opened.jdmGraphSha256)).body;
    expect(saved).toMatchObject({ semanticVersion: "1.0.1", status: "DRAFT", verification: null, authoredBy: { registration: "GMC-4512890" }, jdmGraphSha256: graphHash(withLowRr(opened.jdmGraph)) });
    // A second author working from the old copy cannot overwrite it.
    expect(await save(opened.jdmGraph, opened.jdmGraphSha256)).toMatchObject({ status: 409, body: { error: "CHANGED_SINCE_OPENED" } });
    expect((await submit()).status).toBe(422);

    // Results sent by a browser are ignored.
    const passed = (await author.post(`${VW}/1.0.1/verify`, { totalCases: 99, passedCases: 99 })).body;
    expect(passed).toMatchObject({ totalCases: 20, passedCases: 20, status: "VERIFIED", jdmGraphSha256: saved.jdmGraphSha256 });
    expect((await author.post(`${VW}/1.0.1/submit`, { safetyRationale: "Too short" })).body.error).toBe("RATIONALE_REQUIRED");
    expect((await submit()).body.status).toBe("PENDING_CSO_REVIEW");

    expect((await author.post(`${VW}/1.0.1/verify`)).status).toBe(409);
    const review = (await (await as("u-patel")).get("/api/v1/governance/rules/VTX-VIRTUAL-WARD-EWS/versions/1.0.1/review")).body;
    expect(review.blockers.map((b: any) => b.code)).toEqual(["HAZARD_REQUIRED"]);
    expect(review.guardrail.changed).toBe(false); // limits carried over from the opened version

    // Saving from a locked version starts the next one.
    const next = withLowRr(opened.jdmGraph) as any;
    next.nodes[2].content.rules[1]["in-rr"] = ">= 27";
    expect((await save(next, saved.jdmGraphSha256)).body).toMatchObject({ semanticVersion: "1.0.2", status: "DRAFT" });
    expect((await author.get(`${VW}/1.0.1`)).body.status).toBe("PENDING_CSO_REVIEW");
  }, 30_000);

  it("starts a draft from the live version without touching it, and refuses an unchanged copy", async () => {
    const author = await as("u-banerjee");
    const live = (await author.get(`${VW}/1.0.0`)).body;
    expect((await author.post(`${VW}/1.0.0/save`, { jdmGraph: live.jdmGraph, changeSummary: SUMMARY, openedSha256: live.jdmGraphSha256 })).body.error).toBe("NOTHING_CHANGED");
    const saved = (await author.post(`${VW}/1.0.0/save`, { jdmGraph: withLowRr(live.jdmGraph), changeSummary: SUMMARY, openedSha256: live.jdmGraphSha256 })).body;
    expect(saved).toMatchObject({ semanticVersion: "1.0.3", status: "DRAFT" });
    expect((await author.get(`${VW}/1.0.0`)).body).toMatchObject({ status: "APPROVED_ACTIVE", jdmGraphSha256: live.jdmGraphSha256 });
  });

  it("refuses script steps, broken graphs and rules without a suite", async () => {
    const author = await as("u-banerjee");
    const v = (await author.get("/api/v1/pathways/VCL-RULE-SLEEP-002A/versions/2.9.2")).body;
    const save = (jdmGraph: object) => author.post("/api/v1/pathways/VCL-RULE-SLEEP-002A/versions/2.9.2/save", { jdmGraph, changeSummary: SUMMARY, openedSha256: v.jdmGraphSha256 });
    const script = structuredClone(v.jdmGraph);
    script.nodes.push({ id: "f", type: "functionNode", name: "Script", content: { source: "while(true){}" } });
    expect((await save(script)).body.error).toBe("GRAPH_NOT_ALLOWED");
    expect((await save({ contentType: "application/vnd.gorules.decision", nodes: [], edges: [] })).status).toBe(422);
    const demo = (await author.get("/api/v1/pathways/DEMO-SLEEP-OHS-GATE/versions/2.9.1")).body;
    expect((await author.post("/api/v1/pathways/DEMO-SLEEP-OHS-GATE/versions/2.9.1/save", { jdmGraph: demo.jdmGraph, changeSummary: SUMMARY, openedSha256: demo.jdmGraphSha256 })).body.error).toBe("NO_SAFETY_SUITE");
  });
});

describe("unconnected steps", () => {
  it("can be saved in a draft but not submitted", async () => {
    const author = await as("u-banerjee");
    const url = "/api/v1/pathways/VCL-RULE-SLEEP-002A/versions/2.9.2";
    const v = (await author.get(url)).body;
    const jdmGraph = structuredClone(v.jdmGraph);
    jdmGraph.nodes.push({ ...jdmGraph.nodes.find((n: any) => n.type === "decisionTableNode"), id: "loose", name: "Loose step" });
    expect((await author.post(`${url}/save`, { jdmGraph, changeSummary: "Add a step and leave it unconnected", openedSha256: v.jdmGraphSha256 })).status).toBe(200);
    const r = await author.post(`${url}/submit`, { safetyRationale: "A long enough rationale." });
    expect(r).toMatchObject({ status: 422, body: { error: "STEPS_NOT_CONNECTED" } });
    expect(r.body.message).toContain("Loose step");
  });
});

describe("patient check-in", () => {
  const url = "/api/v1/check-ins/virtual-ward";
  it("keeps every saved version, refuses an overwrite and bad content, and lets only an author save", async () => {
    const author = await as("u-banerjee");
    const first = (await author.get(url)).body;
    expect(first).toMatchObject({ version: 0, savedBy: null });
    const content = structuredClone(first.content);
    content.steps[0].text = "Changed";
    const save = (c: object, openedVersion: number, who = author) => who.post(`${url}/save`, { content: c, openedVersion });
    expect(await save(first.content, 0)).toMatchObject({ status: 422, body: { error: "NOTHING_CHANGED" } });
    expect((await save(content, 0)).body).toMatchObject({ version: 1, savedBy: { name: "Dr S. Banerjee" }, content });
    expect(await save({ steps: [], links: [], positions: {} }, 0)).toMatchObject({ status: 409, body: { error: "CHANGED_SINCE_OPENED" } });
    expect(await save({ steps: [{ id: "a", type: "script", name: "x", text: "x" }], links: [], positions: {} }, 1)).toMatchObject({ status: 422, body: { error: "CHECK_IN_NOT_VALID" } });
    // Unfinished work can be saved.
    expect((await save({ steps: [], links: [], positions: {} }, 1)).body.version).toBe(2);
    await expect(db.query("UPDATE check_in_versions SET version = 9")).rejects.toThrow("append-only");

    const cso = await as("u-patel");
    expect((await cso.get(url)).status).toBe(200);
    expect((await save(content, 2, cso)).status).toBe(403);
    const nurse = await as("u-hub");
    expect((await nurse.get(url)).status).toBe(200);
    expect((await save(content, 2, nurse)).status).toBe(403);
  });
});

describe("pathways a clinician writes", () => {
  const url = "/api/v1/authored-pathways";
  it("start empty, get an id, keep every version, and cannot be run or saved by anyone but an author", async () => {
    const author = await as("u-banerjee");
    expect((await author.get(url)).body).toEqual([]);
    const content = newPathway("Heart failure at home", "Adults going home after heart failure.", ["telemetry.weight"]);
    const first = await author.post(url, { content });
    expect(first).toMatchObject({ status: 200, body: { id: "VTX-HEART-FAILURE-AT-HOME", version: 1, savedBy: { name: "Dr S. Banerjee" } } });
    expect((await author.post(url, { content })).body.id).toBe("VTX-HEART-FAILURE-AT-HOME-2");
    const long = (await author.post(url, { content: { ...content, name: "Monitoring of adults after hip surgery at home" } })).body.id;
    expect(long).toMatch(/^VTX-[A-Z-]*[A-Z]$/); // an id ending in a hyphen could never be sent
    const one = `${url}/${first.body.id}`;
    const changed = { ...content, purpose: "Adults going home after a heart failure admission." };
    expect((await author.post(`${one}/save`, { content: changed, openedVersion: 1 })).body.version).toBe(2);
    expect((await author.post(`${one}/save`, { content, openedVersion: 1 })).body.error).toBe("CHANGED_SINCE_OPENED");
    expect((await author.post(`${one}/save`, { content: changed, openedVersion: 2 })).body.error).toBe("NOTHING_CHANGED");
    expect((await author.post(url, { content: { ...content, script: "x" } })).body.error).toBe("PATHWAY_NOT_VALID");
    expect((await author.get(url)).body.map((p: any) => p.version).sort()).toEqual([1, 1, 2]);
    await expect(db.query("DELETE FROM authored_pathways")).rejects.toThrow("append-only");

    const cso = await as("u-patel");
    expect((await cso.get(one)).status).toBe(200);
    expect((await cso.post(`${one}/save`, { content, openedVersion: 2 })).status).toBe(403);
    const nurse = await as("u-hub");
    expect((await nurse.get(url)).body.length).toBe(3);
    expect((await nurse.get(one)).status).toBe(200);
    expect((await nurse.post(url, { content })).status).toBe(403);
    expect((await nurse.post(`${one}/save`, { content, openedVersion: 2 })).status).toBe(403);
    expect((await nurse.post(`${one}/submit`, { openedVersion: 2, safetyRationale: "A long enough rationale.", changeSummary: "" })).status).toBe(403);
    // Unfinished, so it cannot be sent to the CSO. The route for Verada's own rules does not know it.
    expect((await author.post(`${one}/submit`, { openedVersion: 2, safetyRationale: "A long enough rationale.", changeSummary: "" })).body.error).toBe("PATHWAY_NOT_FINISHED");
    expect((await author.get(one)).body.review).toBeNull();
    expect((await author.post(`/api/v1/pathways/${first.body.id}/versions/1.0.0/submit`, { safetyRationale: "A long enough rationale." })).status).toBe(404);
  });
  it("load the examples once, and leave one that was edited alone", async () => {
    await loadExamplePathways(db);
    const author = await as("u-banerjee"), one = `${url}/EXAMPLE-HEART-FAILURE`;
    const { content } = (await author.get(one)).body;
    expect((await author.post(`${one}/save`, { content: { ...content, purpose: "Changed by a clinician." }, openedVersion: 1 })).body.version).toBe(2);
    await loadExamplePathways(db);
    expect((await author.get(one)).body).toMatchObject({ version: 2, content: { purpose: "Changed by a clinician." } });
    expect((await author.get(url)).body.filter((p: any) => p.id.startsWith("EXAMPLE-"))).toHaveLength(3);
    // An example that a fuller one replaced is hidden, unless somebody has worked on it.
    const old = (version: number) => db.query("INSERT INTO authored_pathways SELECT 'EXAMPLE-FOUR-TRACK-SLEEP', $1, owner_org, content, sha256, saved_by, saved_at FROM authored_pathways WHERE pathway_id = 'EXAMPLE-SLEEP'", [version]);
    const shown = async () => (await author.get(url)).body.some((p: any) => p.id === "EXAMPLE-FOUR-TRACK-SLEEP");
    await old(1);
    expect(await shown()).toBe(false);
    await old(2);
    expect(await shown()).toBe(true);
  });
});
