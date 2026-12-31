import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { fileURLToPath } from "node:url";
import { openPostgres, verifyAuditChain, wrapPglite, type Db, type ReleasePublisher } from "@vtx/governance";
import { sweepQueues } from "@vtx/mod-01-mdt";
import { buildApp } from "../src/app.js";
import { DEV_STAFF } from "../src/auth.js";

const ORG = "verada-clinics-ltd";
const M = "/api/v1/mdt";
// The mirror of ORG, to prove one organisation cannot see or touch another's team.
const outsider = { userId: "u-other", name: "Other Coordinator", registration: "OTHER-1", jobTitle: "MDT Coordinator", orgIds: ["verada-health-cic"], roles: ["MDT_COORDINATOR" as const] };
const second = { ...DEV_STAFF.find((u) => u.userId === "u-coord")!, userId: "u-coord2", registration: "DEMO-0006" };
let db: Db; let app: Awaited<ReturnType<typeof buildApp>>; let clock: Date; let lite: PGlite | undefined;

beforeEach(async () => {
  await app?.close();
  const url = process.env.VTX_TEST_DATABASE_URL_MDT;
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
  clock = new Date("2027-01-05T09:00:00Z");
  app = await buildApp({
    releasedRulesDir: fileURLToPath(new URL("../../../rules/released", import.meta.url)), db, publisher: {} as ReleasePublisher,
    rp: { rpId: "localhost", origin: "http://localhost:5173" }, devSignIn: true, staff: [...DEV_STAFF, outsider, second], now: () => clock,
  });
});
afterAll(async () => { await app.close(); await db.close(); });

async function as(userId: string) {
  const r = await app.inject({ method: "POST", url: "/api/v1/auth/dev-sign-in", payload: { userId } });
  const cookies = { vtx_session: r.cookies.find((c) => c.name === "vtx_session")!.value };
  const send = async (method: "GET" | "POST", url: string, payload?: object) => {
    const res = await app.inject({ method, url: M + url, cookies, ...(payload ? { payload } : {}) });
    return { status: res.statusCode, body: res.json() };
  };
  return { get: (u: string) => send("GET", u), post: (u: string, p: object = {}) => send("POST", u, p) };
}
type Browser = Awaited<ReturnType<typeof as>>;
const at = (hours: number) => new Date(clock.getTime() + hours * 3_600_000).toISOString();
const doctor = (n: "a" | "b") => ({ name: `Doctor ${n}`, roles: ["SLEEP_PHYSICIAN"], pathways: ["sleep"], userId: `u-sleep-${n}`, registration: { regulator: "GMC", number: n === "a" ? "0000001" : "0000002" } });
const CLEAR = { outcome: "CLEAR", confirmed: [] as string[] };
async function add(c: Browser, input: object, duty = true, confirmed: string[] = []) {
  const { status, body } = await c.post("/team", input);
  expect(status, JSON.stringify(body)).toBe(200);
  expect((await c.post(`/team/${body.memberId}/register-check`, { ...CLEAR, confirmed, nextCheckDue: at(24 * 60) })).status).toBe(200);
  if (duty) expect((await c.post(`/team/${body.memberId}/duty`, { until: at(8) })).status).toBe(200);
  return body.memberId as string;
}
const work = (over: object = {}) => ({ patientRef: "SYN-1", episodeRef: "EP-1", title: "Review sleep study", role: "SLEEP_PHYSICIAN", pathway: "sleep", priority: "ROUTINE", dueAt: at(24), ...over });
const audit = async () => (await db.query<{ e: { type: string; detail: Record<string, unknown> } }>("SELECT entry AS e FROM audit_log ORDER BY seq")).map((r) => r.e);

describe("team directory (MDT-FR-01)", () => {
  it("adds a member, normalises the number and refuses the wrong register, duplicates and mismatched sign-ins", async () => {
    const c = await as("u-coord");
    const ok = await c.post("/team", { ...doctor("a"), registration: { regulator: "GMC", number: "000 0001" } });
    expect(ok.body).toMatchObject({ registration: { number: "0000001" }, check: null, active: true });
    expect((await c.post("/team", doctor("a"))).body.error).toBe("ALREADY_IN_DIRECTORY");
    expect((await c.post("/team", { ...doctor("b"), registration: { regulator: "NMC", number: "00A0001Z" } })).body.error).toBe("REGISTRATION_INVALID");
    expect((await c.post("/team", { ...doctor("b"), registration: { regulator: "GMC", number: "0000009" } })).body.error).toBe("REGISTRATION_MISMATCH");
    expect((await c.post("/team", { ...doctor("b"), userId: "u-hca" })).body.error).toBe("WRONG_CHANNEL");
    expect((await c.post("/team", { ...doctor("b"), roles: ["WIZARD"] })).status).toBe(400);
  });
  it("lets only a coordinator manage it, and nobody change or check their own entry", async () => {
    const c = await as("u-coord");
    const id = await add(c, doctor("a"));
    const d = await as("u-sleep-a");
    expect((await d.get("/team")).status).toBe(200);
    expect((await d.post("/team", doctor("b"))).status).toBe(403);
    expect((await d.post(`/team/${id}/register-check`, { ...CLEAR, nextCheckDue: at(100) })).status).toBe(403);
    expect((await (await as("u-patel")).get("/team")).status).toBe(403);
    const me = { name: "Coordinator", roles: ["MDT_COORDINATOR"], pathways: ["sleep"], userId: "u-coord", registration: null };
    const mine = (await c.post("/team", me)).body;
    expect(mine.userId).toBe("u-coord");
    expect((await c.post(`/team/${mine.memberId}`, { ...me, roles: ["MDT_COORDINATOR"], pathways: ["virtual-ward"], active: true })).body.error).toBe("OWN_RECORD");
  });
  it("wants the prescriber annotation confirmed, and a next check within 12 months", async () => {
    const c = await as("u-coord");
    const { memberId } = (await c.post("/team", { name: "Pharmacist", roles: ["IP_PHARMACIST"], pathways: ["sleep"], userId: null, registration: { regulator: "GPhC", number: "0000001" } })).body;
    const check = (p: object) => c.post(`/team/${memberId}/register-check`, { ...CLEAR, nextCheckDue: at(24), ...p });
    expect((await check({})).body.error).toBe("CONFIRMATION_NEEDED");
    expect((await check({ confirmed: ["The register shows the Independent Prescriber annotation"], nextCheckDue: at(24 * 400) })).body.error).toBe("BAD_DATE");
    expect((await check({ confirmed: ["The register shows the Independent Prescriber annotation"] })).body.check).toMatchObject({ outcome: "CLEAR", checkedBy: { name: "Demo MDT Coordinator" } });
  });
  it("clears the register check when the role or number changes, but not the name", async () => {
    const c = await as("u-coord");
    const id = await add(c, doctor("a"));
    expect((await c.post(`/team/${id}`, { ...doctor("a"), name: "New name", active: true })).body.check).not.toBeNull();
    expect((await c.post(`/team/${id}`, { ...doctor("a"), roles: ["ENT_SURGEON"], active: true })).body.check).toBeNull();
  });
  it("keeps organisations apart", async () => {
    const c = await as("u-coord");
    const id = await add(c, doctor("a"));
    const t = (await c.post("/tasks", work())).body;
    const o = await as("u-other");
    expect((await o.get("/team")).body).toEqual([]);
    expect((await o.get("/queues")).body.needsAttention).toEqual([]);
    expect((await o.post(`/team/${id}/duty`, { until: null })).status).toBe(404);
    expect((await o.post(`/tasks/${t.taskId}/cancel`, { note: "x" })).status).toBe(404);
  });
});

describe("queue routing", () => {
  it("shares work out, and the owner accepts and completes it with evidence", async () => {
    const c = await as("u-coord");
    const [a, b] = [await add(c, doctor("a")), await add(c, doctor("b"))];
    const tasks = [await c.post("/tasks", work()), await c.post("/tasks", work()), await c.post("/tasks", work()), await c.post("/tasks", work())].map((r) => r.body);
    expect(tasks.map((t) => t.ownerId).sort()).toEqual([a, a, b, b].sort());
    const mine = tasks.find((t) => t.ownerId === a);
    const d = await as("u-sleep-a");
    expect((await d.post(`/tasks/${mine.taskId}/complete`, { note: "Done" })).body.error).toBe("NOT_YOURS"); // not accepted yet
    expect((await d.post(`/tasks/${mine.taskId}/accept`)).body.status).toBe("ACCEPTED");
    expect((await (await as("u-sleep-b")).post(`/tasks/${mine.taskId}/accept`)).body.error).toBe("HAS_OWNER");
    expect((await d.post(`/tasks/${mine.taskId}/complete`, { note: "  " })).body.error).toBe("NOTE_NEEDED");
    expect((await d.post(`/tasks/${mine.taskId}/complete`, { note: "Reviewed" })).body).toMatchObject({ status: "DONE", closingNote: "Reviewed" });
    expect((await d.post(`/tasks/${mine.taskId}/accept`)).body.error).toBe("TASK_CLOSED");
  });
  it("shows uncovered work to the coordinator, and routes it when someone comes on duty", async () => {
    const c = await as("u-coord");
    const t = (await c.post("/tasks", work({ priority: "URGENT" }))).body;
    expect(t).toMatchObject({ status: "NO_COVER", ownerId: null });
    expect((await c.get("/queues")).body.needsAttention).toMatchObject([{ taskId: t.taskId, attention: ["NO_COVER"] }]);
    const id = await add(c, doctor("a"), false);
    expect((await c.get("/queues")).body.needsAttention).toHaveLength(1); // checked, but off duty
    await (await as("u-sleep-a")).post(`/team/${id}/duty`, { until: at(8) });
    expect((await (await as("u-sleep-a")).get("/queues")).body.mine).toMatchObject([{ taskId: t.taskId, status: "OFFERED", ownerId: id }]);
    expect((await c.get("/queues")).body.needsAttention).toEqual([]);
  });
  it("moves unaccepted work when duty runs out, flags accepted work, and never moves it silently", async () => {
    const c = await as("u-coord");
    const a = await add(c, doctor("a"));
    const [offered, accepted] = [(await c.post("/tasks", work())).body, (await c.post("/tasks", work())).body];
    await (await as("u-sleep-a")).post(`/tasks/${accepted.taskId}/accept`);
    const b = await add(c, doctor("b"), false);
    await c.post(`/team/${b}/duty`, { until: at(20) });
    clock = new Date("2027-01-05T18:00:00Z"); // a's duty has ended
    await sweepQueues(db, clock);
    const d = await as("u-sleep-b");
    const q = (await d.get("/queues")).body;
    expect(q.mine).toMatchObject([{ taskId: offered.taskId, ownerId: b }]);
    expect(q.roleQueue).toMatchObject([{ taskId: accepted.taskId, ownerId: a, attention: ["OWNER_UNAVAILABLE"], ownerUnavailable: "OFF_DUTY", canTake: true }]);
    expect((await c.get("/queues")).body.needsAttention).toMatchObject([{ taskId: accepted.taskId }]);
    expect((await d.post(`/tasks/${accepted.taskId}/accept`)).body).toMatchObject({ ownerId: b, status: "ACCEPTED" });
  });
  it("re-routes work that is handed back, with the reason, and does not offer it to the same person", async () => {
    const c = await as("u-coord");
    const a = await add(c, doctor("a"));
    const t = (await c.post("/tasks", work())).body;
    expect((await (await as("u-sleep-a")).post(`/tasks/${t.taskId}/hand-back`, { note: "I know this patient" })).body)
      .toMatchObject({ status: "NO_COVER", handedBackBy: [a], routingReason: "Everyone available has handed this back.", notes: [{ kind: "HANDED_BACK", text: "I know this patient" }] });
    const b = await add(c, doctor("b"));
    expect((await c.get("/queues")).body.needsAttention).toEqual([]);
    expect((await c.post(`/tasks/${t.taskId}/assign`, { memberId: a, note: "Agreed by phone" })).body).toMatchObject({ ownerId: a, status: "OFFERED" });
    expect(b).not.toBe(a);
  });
  it("stops work going to someone whose registration is no longer clear", async () => {
    const c = await as("u-coord");
    const a = await add(c, doctor("a"));
    const t = (await c.post("/tasks", work())).body;
    await (await as("u-sleep-a")).post(`/tasks/${t.taskId}/accept`);
    await c.post(`/team/${a}/register-check`, { outcome: "RESTRICTED", confirmed: [], nextCheckDue: at(48) });
    expect((await (await as("u-sleep-a")).post(`/tasks/${t.taskId}/complete`, { note: "Done" })).body.error).toBe("REGISTRATION_NOT_CLEAR");
    expect((await c.get("/queues")).body.needsAttention).toMatchObject([{ ownerUnavailable: "REGISTRATION_NOT_CLEAR" }]);
    expect((await c.post("/tasks", work())).body.status).toBe("NO_COVER");
    expect((await c.post(`/tasks/${t.taskId}/assign`, { memberId: a, note: "x" })).status).toBe(409);
  });
  it("marks overdue work, refuses a past due time, and lets only a coordinator cancel or move work", async () => {
    const c = await as("u-coord");
    await add(c, doctor("a"));
    const t = (await c.post("/tasks", work({ dueAt: at(1) }))).body;
    clock = new Date(clock.getTime() + 2 * 3_600_000);
    expect((await c.get("/queues")).body.needsAttention).toMatchObject([{ attention: ["OVERDUE"] }]);
    expect((await c.post("/tasks", work({ dueAt: at(-1) }))).body.error).toBe("BAD_DATE");
    expect((await c.post("/tasks", work({ dueAt: "2027-01-06T09:00" }))).status).toBe(400); // no time zone
    const d = await as("u-sleep-a");
    expect((await d.post(`/tasks/${t.taskId}/cancel`, { note: "x" })).status).toBe(403);
    expect((await d.get("/queues")).body.needsAttention).toBeNull();
    expect((await c.post(`/tasks/${t.taskId}/cancel`, { note: "Entered twice" })).body.status).toBe("CANCELLED");
  });
  it("routes evenly when many tasks arrive at once", async () => {
    const c = await as("u-coord");
    const [a, b] = [await add(c, doctor("a")), await add(c, doctor("b"))];
    const owners = (await Promise.all(Array.from({ length: 8 }, () => c.post("/tasks", work())))).map((r) => r.body.ownerId);
    expect([owners.filter((o) => o === a).length, owners.filter((o) => o === b).length]).toEqual([4, 4]);
  });
});

describe("records", () => {
  it("audits every step without patient free text, and the chain still verifies", async () => {
    const c = await as("u-coord");
    await add(c, doctor("a"));
    const t = (await c.post("/tasks", work({ title: "SECRET title" }))).body;
    const d = await as("u-sleep-a");
    await d.post(`/tasks/${t.taskId}/accept`);
    await d.post(`/tasks/${t.taskId}/complete`, { note: "SECRET note" });
    const log = await audit();
    expect(log.map((e) => e.type).filter((x) => x.startsWith("MDT_"))).toEqual(["MDT_MEMBER_ADDED", "MDT_REGISTRATION_CHECKED", "MDT_ON_DUTY", "MDT_TASK_CREATED", "MDT_TASK_ROUTED", "MDT_TASK_ACCEPTED", "MDT_TASK_DONE"]);
    expect(JSON.stringify(log)).not.toContain("SECRET");
    expect((await verifyAuditChain(db)).ok).toBe(true);
  });
  it("the database refuses to delete, reopen or re-target a task", async () => {
    const c = await as("u-coord");
    const t = (await c.post("/tasks", work())).body;
    await expect(db.query("DELETE FROM mdt_tasks")).rejects.toThrow(/tasks are kept/);
    await expect(db.query("UPDATE mdt_tasks SET patient_ref='SYN-2'")).rejects.toThrow(/cannot change/);
    await expect(db.query("UPDATE mdt_tasks SET status='ACCEPTED'")).rejects.toThrow();
    await c.post(`/tasks/${t.taskId}/cancel`, { note: "Entered twice" });
    await expect(db.query("UPDATE mdt_tasks SET status='NO_COVER'")).rejects.toThrow(/closed/);
  });
});
