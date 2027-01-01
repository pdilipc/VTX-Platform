import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { fileURLToPath } from "node:url";
import { openPostgres, verifyAuditChain, wrapPglite, type Db, type ReleasePublisher } from "@vtx/governance";
import { sweepQueues } from "@vtx/mod-01-mdt";
import { buildApp } from "../src/app.js";
import { StubEhr } from "../src/ehr-stub.js";
import { DEV_STAFF } from "../src/auth.js";

const ORG = "verada-clinics-ltd";
const rulesDir = (d: string) => fileURLToPath(new URL(`../../../rules/${d}`, import.meta.url));
const M = "/api/v1/mdt";
// The mirror of ORG, to prove one organisation cannot see or touch another's team.
const outsider = { userId: "u-other", name: "Other Coordinator", registration: "OTHER-1", jobTitle: "MDT Coordinator", orgIds: ["verada-health-cic"], roles: ["MDT_COORDINATOR" as const] };
const second = { ...DEV_STAFF.find((u) => u.userId === "u-coord")!, userId: "u-coord2", registration: "DEMO-0006" };
let db: Db; let app: Awaited<ReturnType<typeof buildApp>>; let clock: Date; let ehr: StubEhr; let lite: PGlite | undefined;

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
    releasedRulesDir: rulesDir("released"), draftRulesDir: rulesDir("drafts"), db, publisher: {} as ReleasePublisher,
    rp: { rpId: "localhost", origin: "http://localhost:5173" }, devSignIn: true, ehr: (ehr = new StubEhr()), staff: [...DEV_STAFF, outsider, second], now: () => clock,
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

describe("visiting staff", () => {
  it("lets a healthcare assistant work their own visits and refuses everything else", async () => {
    const c = await as("u-coord");
    const hca = (await c.post("/team", { name: "Demo Visiting HCA", roles: ["HEALTHCARE_ASSISTANT"], pathways: ["virtual-ward"], userId: "u-hca", registration: null })).body.memberId as string;
    const h = await as("u-hca");
    const visit = { role: "HEALTHCARE_ASSISTANT", pathway: "virtual-ward" };
    // Nobody is on duty yet, so this visit has no owner. Going on duty brings it to them.
    const mine = (await c.post("/tasks", work(visit))).body.taskId as string;
    expect((await h.get("/queues")).body).toMatchObject({ mine: [], roleQueue: [], needsAttention: null });
    expect((await h.post(`/tasks/${mine}/accept`, {})).body.error).toBe("PERMISSION_DENIED");
    expect((await h.post(`/team/${hca}/duty`, { until: at(8) })).status).toBe(200);
    const other = (await c.post("/tasks", work())).body.taskId as string;
    expect((await h.get("/queues")).body.mine.map((t: { taskId: string }) => t.taskId)).toEqual([mine]);
    expect((await h.post(`/tasks/${mine}/accept`, {})).body.status).toBe("ACCEPTED");
    expect((await h.post(`/tasks/${mine}/complete`, { note: "Cuff fitted." })).body.status).toBe("DONE");
    for (const path of ["/team", "/plans", "/list", "/cases/none", "/sign-ins"]) expect((await h.get(path)).status, path).toBe(403);
    expect((await h.post(`/tasks/${other}/accept`, {})).status).toBe(403);
    expect((await h.post("/tasks", work())).status).toBe(403);
    expect((await h.post("/cases", { patientRef: "SYN-1", episodeRef: "EP-1", question: "x" })).status).toBe(403);
    expect((await h.post("/cases/none/results", { code: "ahi", value: 5, quality: "USABLE", takenOn: "2027-01-04", correction: false })).status).toBe(403);
  });
});

describe("patient list and page", () => {
  const card = (over: object = {}) => ({
    name: "Made Up", bornOn: "1974-06-21", sex: "Male", nhsNumber: "999 412 7780", allergies: "Penicillin", respect: "", pathways: [{ pathway: "sleep", condition: "Sleep apnoea" }],
    careTeam: [], gp: "", nextOfKin: "", phone: "", address: "1 Test Road", communication: "", access: "", consentMonitoring: null, consentGpSharing: true, ...over,
  });
  const NHS = "9994127780";
  it("adds a patient, refuses bad or real-looking details, and keeps every version", async () => {
    const c = await as("u-coord");
    const save = (over: object = {}, patientRef: string | null = null, basedOnVersion = 0) => c.post("/patients", { patientRef, basedOnVersion, card: card(over) });
    for (const over of [{ name: " " }, { allergies: "" }, { nhsNumber: "9994127781" }, { nhsNumber: "9434765919" }, { bornOn: "2030-01-01" }, { pathways: [{ pathway: "sleep", condition: "" }] }]) {
      expect((await save(over)).body.error, JSON.stringify(over)).toBe("CARD_INVALID");
    }
    const one = await save();
    expect(one.body, JSON.stringify(one.body)).toMatchObject({ version: 1, card: { nhsNumber: NHS, consentMonitoring: null } });
    const ref = one.body.patientRef as string;
    expect((await save({ name: "Somebody Else" })).body.error).toBe("ALREADY_LISTED");
    expect((await save({ allergies: "None known" }, ref, 0)).body.error).toBe("CHANGED_SINCE_OPENED");
    expect((await save({ allergies: "None known" }, ref, 1)).body.version).toBe(2);
    expect((await save({ careTeam: ["nobody"] }, ref, 2)).body.error).toBe("UNKNOWN_MEMBER");
    expect((await save({}, "SYN-NOT-THERE", 0)).status).toBe(404);
    await expect(db.query("DELETE FROM mdt_patients")).rejects.toThrow(/kept/);
    // The log names what changed and never holds the values.
    const changed = (await audit()).find((e) => e.type === "PATIENT_CHANGED")!;
    expect(changed.detail).toEqual({ version: 2, changed: ["allergies"] });
    expect(JSON.stringify((await audit()).filter((e) => e.type.startsWith("PATIENT_")))).not.toMatch(/Penicillin|Made Up|9994127780/);
  });
  it("puts urgent patients first, hides nobody, and never lets a new patient take over old records", async () => {
    const c = await as("u-coord");
    const urgent = (await c.post("/tasks", work({ patientRef: "SYN-1001", priority: "URGENT" }))).body;
    const calm = (await c.post("/patients", { patientRef: null, basedOnVersion: 0, card: card() })).body.patientRef as string;
    expect(calm).toBe("SYN-1002");
    const list = (await c.get("/patients")).body as { patientRef: string; level: string; card: object | null }[];
    expect(list.map((p) => [p.patientRef, p.level, !!p.card])).toEqual([["SYN-1001", "URGENT", false], [calm, "NONE", true]]);
    expect((await c.get("/patients/SYN-1001")).body).toMatchObject({ card: null, level: "URGENT", tasks: [{ taskId: urgent.taskId }] });
    expect((await c.get("/patients/SYN-9999")).status).toBe(404);
  });
  it("records who opened a page once an hour, and keeps other organisations out", async () => {
    const c = await as("u-coord");
    const ref = (await c.post("/patients", { patientRef: null, basedOnVersion: 0, card: card() })).body.patientRef as string;
    await c.get(`/patients/${ref}`); await c.get(`/patients/${ref}`);
    expect((await audit()).filter((e) => e.type === "PATIENT_VIEWED").length).toBe(1);
    expect((await c.get(`/patients/${ref}`)).body.activity.map((e: { type: string }) => e.type)).toEqual(["PATIENT_VIEWED", "PATIENT_ADDED"]);
    const other = await as("u-other");
    expect((await other.get("/patients")).body).toEqual([]);
    expect((await other.get(`/patients/${ref}`)).status).toBe(404);
  });
  it("shows visiting staff a patient only while they have a visit, and only what the visit needs", async () => {
    const c = await as("u-coord");
    const ref = (await c.post("/patients", { patientRef: null, basedOnVersion: 0, card: card() })).body.patientRef as string;
    const hca = (await c.post("/team", { name: "Demo Visiting HCA", roles: ["HEALTHCARE_ASSISTANT"], pathways: ["virtual-ward"], userId: "u-hca", registration: null })).body.memberId as string;
    const h = await as("u-hca");
    await h.post(`/team/${hca}/duty`, { until: at(8) });
    expect((await h.get("/patients")).status).toBe(403);
    expect((await h.get(`/patients/${ref}`)).body.error).toBe("NOT_YOUR_VISIT");
    await c.post("/tasks", work({ patientRef: ref }));
    const visit = (await c.post("/tasks", work({ patientRef: ref, role: "HEALTHCARE_ASSISTANT", pathway: "virtual-ward" }))).body.taskId as string;
    const { body } = await h.get(`/patients/${ref}`);
    expect(body).toMatchObject({ limited: true, card: { address: "1 Test Road", allergies: "Penicillin" }, cases: [], plans: [], alerts: [], activity: [], done: [] });
    expect(body.tasks.map((t: { taskId: string }) => t.taskId)).toEqual([visit]);
    await h.post(`/tasks/${visit}/accept`, {}); await h.post(`/tasks/${visit}/complete`, { note: "Done." });
    expect((await h.get(`/patients/${ref}`)).status).toBe(403);
  });
});

describe("team directory (MDT-FR-01)", () => {
  it("adds a member, normalises the number and refuses the wrong register, duplicates and mismatched sign-ins", async () => {
    const c = await as("u-coord");
    const ok = await c.post("/team", { ...doctor("a"), registration: { regulator: "GMC", number: "000 0001" } });
    expect(ok.body).toMatchObject({ registration: { number: "0000001" }, check: null, active: true });
    expect((await c.post("/team", doctor("a"))).body.error).toBe("ALREADY_IN_DIRECTORY");
    expect((await c.post("/team", { ...doctor("b"), registration: { regulator: "NMC", number: "00A0001Z" } })).body.error).toBe("REGISTRATION_INVALID");
    expect((await c.post("/team", { ...doctor("b"), registration: { regulator: "GMC", number: "0000009" } })).body.error).toBe("REGISTRATION_MISMATCH");
    expect((await c.post("/team", { ...doctor("b"), userId: "u-hca" })).body.error).toBe("VISITING_ONLY");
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

const ward = {
  doctor: { name: "Ward doctor", roles: ["VIRTUAL_WARD_MD"], pathways: ["virtual-ward"], userId: "u-ward-md", registration: { regulator: "GMC", number: "0000004" } },
  nurse: { name: "Hub nurse", roles: ["VIRTUAL_HUB_NURSE"], pathways: ["virtual-ward"], userId: "u-hub", registration: { regulator: "NMC", number: "00A0001Z" } },
};
const NURSE_CHECK = ["The register shows a registered nurse, not a nursing associate"];
const later = (minutes: number) => { clock = new Date(clock.getTime() + minutes * 60_000); };
const contacts = (over: object = {}) => ({
  RED_ALERT: [{ role: "VIRTUAL_WARD_MD", responseSlaMinutes: 30 }, { role: "VIRTUAL_HUB_NURSE", responseSlaMinutes: 30 }],
  AMBER_ALERT: [{ role: "VIRTUAL_HUB_NURSE", responseSlaMinutes: 60 }, { role: "VIRTUAL_WARD_MD", responseSlaMinutes: 60 }],
  QUALITY_HOLD: [{ role: "VIRTUAL_HUB_NURSE", responseSlaMinutes: 60 }], ...over,
});
const plan = (over: object = {}) => ({ patientRef: "SYN-6", episodeRef: "EP-6", customThresholds: { spo2Red: 88, rrAmber: 24 }, contacts: contacts(), rationale: "COPD", reviewDue: at(24 * 28), basedOnVersion: 0, ...over });
const reading = (spo2: number | null, rr: number | null = 16, over: object = {}) => ({ patientRef: "SYN-6", episodeRef: "EP-6", spo2, rr, hr: 80, ...over });
async function wardTeam(duty = { doctor: true, nurse: true }) {
  const c = await as("u-coord");
  const doctorId = await add(c, ward.doctor, duty.doctor);
  const nurseId = await add(c, ward.nurse, duty.nurse, NURSE_CHECK);
  return { c, doctorId, nurseId, doctor: await as("u-ward-md"), nurse: await as("u-hub") };
}

describe("patient escalation plan (US-14, FR-36)", () => {
  it("saves versions with who, when and why, writes each to the record, and keeps the old ones", async () => {
    const { doctor, nurse } = await wardTeam();
    expect((await doctor.post("/plans", plan())).body).toMatchObject({ status: "ACTIVE", ruleVersion: "1.0.0", plan: { version: 1, hasCustomThresholds: true, setBy: { registration: "GMC-0000004" } } });
    expect((await doctor.post("/plans", plan({ basedOnVersion: 0 }))).body.error).toBe("PLAN_CHANGED");
    expect((await doctor.post("/plans", plan({ basedOnVersion: 1, customThresholds: null }))).body.plan).toMatchObject({ version: 2, hasCustomThresholds: false });
    const { plans, limits } = (await nurse.get("/plans")).body;
    expect(limits).toEqual({ spo2RedMin: 86, spo2RedMax: 94, rrAmberMin: 20, rrAmberMax: 26 });
    expect(plans.map((p: { status: string; plan: { version: number } }) => [p.plan.version, p.status])).toEqual([[2, "ACTIVE"], [1, "SUPERSEDED"]]);
    expect(ehr.commits.map((x) => [x.templateId, x.actorProvenance])).toEqual([["vtx_escalation_plan.v0", "CLINICIAN"], ["vtx_escalation_plan.v0", "CLINICIAN"]]);
  });
  it("blocks unsafe thresholds, keeps the plan in place and records the attempt", async () => {
    const { doctor } = await wardTeam();
    await doctor.post("/plans", plan());
    for (const t of [{ spo2Red: 80, rrAmber: 24 }, { spo2Red: 95, rrAmber: 24 }, { spo2Red: 88, rrAmber: 27 }]) {
      const r = await doctor.post("/plans", plan({ basedOnVersion: 1, customThresholds: t }));
      expect([r.status, r.body.error]).toEqual([422, "OUT_OF_BOUNDS_BLOCKED_ESCALATE_MD"]);
    }
    expect((await doctor.post("/plans", plan({ basedOnVersion: 1, customThresholds: { spo2Red: 88 } }))).status).toBe(400);
    expect((await doctor.get("/plans")).body.plans).toHaveLength(1);
    expect((await audit()).filter((e) => e.type === "ESCALATION_PLAN_BLOCKED")).toHaveLength(3);
  });
  it("only lets a ward doctor with a clear registration set it, and names only people in the role", async () => {
    const { c, doctor, nurse, doctorId } = await wardTeam();
    expect((await nurse.post("/plans", plan())).status).toBe(403);
    expect((await c.post("/plans", plan())).status).toBe(403);
    expect((await doctor.post("/plans", plan({ contacts: contacts({ QUALITY_HOLD: [{ role: "VIRTUAL_HUB_NURSE", userId: "u-ward-md", responseSlaMinutes: 30 }] }) }))).body.error).toBe("CONTACT_NOT_IN_ROLE");
    expect((await doctor.post("/plans", plan({ contacts: contacts({ RED_ALERT: [{ role: "ON_CALL", responseSlaMinutes: 30 }] }) }))).status).toBe(400);
    await c.post(`/team/${doctorId}/register-check`, { outcome: "RESTRICTED", confirmed: [], nextCheckDue: at(48) });
    expect((await doctor.post("/plans", plan())).body.error).toBe("NOT_RESPONSIBLE_CLINICIAN");
  });
  it("cannot be moved to another patient, or edited in the database", async () => {
    const { doctor } = await wardTeam();
    await doctor.post("/plans", plan());
    expect((await doctor.post("/plans", plan({ patientRef: "SYN-7", basedOnVersion: 1 }))).body.error).toBe("WRONG_PATIENT");
    await expect(db.query("UPDATE mdt_escalation_plans SET rule_version='9'")).rejects.toThrow(/cannot be edited/);
    await expect(db.query("DELETE FROM mdt_escalation_plans")).rejects.toThrow(/cannot be edited/);
  });
});

describe("patient thresholds and pathway rule together", () => {
  it("the same reading gives a different tier with and without the plan", async () => {
    const { doctor, nurse } = await wardTeam();
    expect((await nurse.post("/demo/readings", reading(90))).body).toMatchObject({ planVersion: null, evaluation: { tier: "RED_ALERT", effectiveThresholds: { spo2Red: 92 } }, alert: { planVersion: null } });
    await doctor.post("/plans", plan({ patientRef: "SYN-8", episodeRef: "EP-8" }));
    const r = (await nurse.post("/demo/readings", reading(90, 16, { patientRef: "SYN-8", episodeRef: "EP-8" }))).body;
    expect(r).toMatchObject({ planVersion: 1, notice: expect.stringMatching(/Not approved/), evaluation: { tier: "AMBER_ALERT", guardrailStatus: "CUSTOM_WITHIN_CSO_ENVELOPE", effectiveThresholds: { spo2Red: 88, rrAmber: 24 } } });
  });
  it("green raises nothing; a missing reading is a hold, never green", async () => {
    const { nurse } = await wardTeam();
    expect((await nurse.post("/demo/readings", reading(97))).body).toMatchObject({ evaluation: { tier: "GREEN_STABLE" }, alert: null });
    expect((await nurse.post("/demo/readings", reading(null))).body).toMatchObject({ evaluation: { tier: "QUALITY_HOLD" }, alert: { tier: "QUALITY_HOLD" } });
  });
});

describe("alert routing", () => {
  const task = async (b: Browser) => (await b.get("/queues")).body.mine;
  it("asks the first contact, then the next when nobody accepts in time, then tells the coordinator", async () => {
    const { c, doctor, nurse } = await wardTeam();
    await doctor.post("/plans", plan());
    await nurse.post("/demo/readings", reading(85));
    expect(await task(doctor)).toMatchObject([{ status: "OFFERED", priority: "URGENT", role: "VIRTUAL_WARD_MD" }]);
    later(29); await sweepQueues(db, clock);
    expect(await task(doctor)).toHaveLength(1);
    later(1); await sweepQueues(db, clock);
    expect([await task(doctor), await task(nurse)]).toMatchObject([[], [{ status: "OFFERED", role: "VIRTUAL_HUB_NURSE" }]]);
    expect((await c.get("/queues")).body.needsAttention).toEqual([]);
    later(30); await sweepQueues(db, clock);
    expect((await c.get("/queues")).body).toMatchObject({ needsAttention: [{ attention: ["NOT_ACCEPTED_IN_TIME"] }], alerts: [{ step: 1, tier: "RED_ALERT", planVersion: 1 }] });
  });
  it("stops passing it on once accepted, and only a clinician can close it", async () => {
    const { c, doctor, nurse } = await wardTeam();
    await doctor.post("/plans", plan());
    await nurse.post("/demo/readings", reading(85));
    const [t] = await task(doctor);
    expect((await c.post(`/tasks/${t.taskId}/cancel`, { note: "x" })).body.error).toBe("ALERT_TASK");
    await doctor.post(`/tasks/${t.taskId}/accept`);
    later(119); await sweepQueues(db, clock);
    expect(await task(doctor)).toMatchObject([{ taskId: t.taskId, status: "ACCEPTED", attention: [] }]);
    later(2);
    expect((await c.get("/queues")).body.needsAttention).toMatchObject([{ attention: ["OVERDUE"] }]);
    expect((await doctor.post(`/tasks/${t.taskId}/complete`, { note: "Seen by video" })).status).toBe(200);
    expect((await c.get("/queues")).body.alerts).toEqual([]);
  });
  it("skips straight past a contact nobody can cover, and a hand-back moves on at once", async () => {
    const { doctor, nurse, doctorId } = await wardTeam({ doctor: false, nurse: true });
    await nurse.post("/demo/readings", reading(85));
    const [t] = await task(nurse);
    expect(t).toMatchObject({ role: "VIRTUAL_HUB_NURSE", status: "OFFERED" });
    await nurse.post(`/tasks/${t.taskId}/hand-back`, { note: "With another patient" });
    expect(await task(nurse)).toEqual([]);
    await doctor.post(`/team/${doctorId}/duty`, { until: at(8) });
    await nurse.post("/demo/readings", reading(93, 16, { patientRef: "SYN-9", episodeRef: "EP-9" })); // amber: nurse first
    const [amber] = await task(nurse);
    await nurse.post(`/tasks/${amber.taskId}/hand-back`, { note: "Needs a doctor" });
    expect(await task(doctor)).toMatchObject([{ patientRef: "SYN-9", role: "VIRTUAL_WARD_MD" }]);
  });
  it("adds repeat readings to the open alert, but a worse one is a new alert", async () => {
    const { c, doctor, nurse } = await wardTeam();
    await nurse.post("/demo/readings", reading(93));
    await nurse.post("/demo/readings", reading(94));
    await nurse.post("/demo/readings", reading(null));
    expect((await nurse.get("/queues")).body.alerts).toMatchObject([{ tier: "AMBER_ALERT", repeats: 2, latest: { tier: "QUALITY_HOLD" } }]);
    await nurse.post("/demo/readings", reading(85));
    expect(await task(doctor)).toMatchObject([{ priority: "URGENT", role: "VIRTUAL_WARD_MD" }]);
    expect((await db.query("SELECT tier FROM mdt_alerts")).length).toBe(2);
    expect((await c.get("/queues")).status).toBe(200);
  });
  it("asks the person named in the plan first", async () => {
    const { c, doctor, nurse } = await wardTeam();
    const other = await add(c, { ...ward.doctor, name: "Second doctor", userId: "u-sleep-b", registration: { regulator: "GMC", number: "0000002" } });
    await doctor.post("/plans", plan({ contacts: contacts({ RED_ALERT: [{ role: "VIRTUAL_WARD_MD", userId: "u-sleep-b", responseSlaMinutes: 30 }] }) }));
    for (const ep of ["6"]) await nurse.post("/demo/readings", reading(85, 16, { episodeRef: `EP-${ep}` }));
    expect((await (await as("u-sleep-b")).get("/queues")).body.mine).toMatchObject([{ ownerId: other, routingReason: "Named in the patient's escalation plan." }]);
  });
  it("is made-up patients only, and absent without development sign-in", async () => {
    const { nurse } = await wardTeam();
    expect((await nurse.post("/demo/readings", reading(85, 16, { patientRef: "9994127780" }))).body.error).toBe("SYNTHETIC_ONLY");
    const bare = await buildApp({ releasedRulesDir: rulesDir("released"), draftRulesDir: rulesDir("drafts"), db, publisher: {} as ReleasePublisher, rp: { rpId: "localhost", origin: "http://localhost:5173" } });
    expect((await bare.inject({ method: "POST", url: `${M}/demo/readings`, payload: reading(85) })).statusCode).toBe(404);
    await bare.close();
  });
});

describe("Tuesday readiness lock (MDT-FR-02, HAZ-VTX-006)", () => {
  // The clock starts on Tuesday 5 January 2027 at 09:00, three hours before the lock.
  const LOCK = "2027-01-05T12:00:00.000Z", NEXT = "2027-01-12T12:00:00.000Z";
  const plain = (userId: string, role: string) => ({ name: role, roles: [role], pathways: ["sleep"], userId, registration: null });
  const FULL = { bmi: 28, ahi: 18, odi: 15, awakeSpo2: 97, ferritin: 100 };
  const go = (iso: string) => { clock = new Date(iso); };
  async function team() {
    const [c, c2] = [await as("u-coord"), await as("u-coord2")];
    const on = async (u: string, role: string) => { const { memberId } = (await c2.post("/team", plain(u, role))).body; await c2.post(`/team/${memberId}/duty`, { until: at(8) }); return memberId as string; };
    await on("u-coord", "MDT_COORDINATOR");
    const [physio, phleb] = [await on("u-physio", "SLEEP_PHYSIOLOGIST"), await on("u-phleb", "PHLEBOTOMIST")];
    return { c, physio, phleb, p: await as("u-physio"), b: await as("u-phleb") };
  }
  const refer = async (c: Browser, n = 1) => { const r = await c.post("/cases", { patientRef: `SYN-${n}`, episodeRef: `EP-${n}`, question: "Oral device or CPAP?" }); expect(r.status, JSON.stringify(r.body)).toBe(200); return r.body.caseId as string; };
  const result = (c: Browser, id: string, code: string, value: number | null, over: object = {}) => c.post(`/cases/${id}/results`, { code, value, quality: value === null ? "LOW_PERFUSION_INDEX" : "USABLE", takenOn: "2027-01-04", correction: false, ...over });
  const fill = async (c: Browser, id: string, values: Record<string, number>) => { for (const [k, v] of Object.entries(values)) expect((await result(c, id, k, v)).status).toBe(200); };
  const list = async (c: Browser) => (await c.get("/list")).body;
  const holds = async () => db.query<{ role: string; status: string; title: string; due_at: string }>("SELECT role, status, title, due_at FROM mdt_tasks WHERE case_id IS NOT NULL ORDER BY created_at, role");

  it("lists the complete case, holds the incomplete one with reasons, and tries it again next Tuesday", async () => {
    const { c } = await team();
    const [ready, short] = [await refer(c, 1), await refer(c, 2)];
    await fill(c, ready, FULL);
    await fill(c, short, { ...FULL, bmi: 34 }); // BMI 30 or more, so bicarbonate is needed
    expect((await list(c)).nextLockUtc).toBe(LOCK);
    go("2027-01-05T11:59:59Z"); await sweepQueues(db, clock);
    expect((await list(c)).lists).toEqual([]);
    go("2027-01-05T12:00:00Z"); await sweepQueues(db, clock);
    let l = await list(c);
    expect(l.nextLockUtc).toBe(NEXT);
    expect(l.lists).toHaveLength(1);
    expect(l.lists[0]).toMatchObject({ lockAtUtc: LOCK, entries: [{ caseId: ready, outcome: "LISTED", missing: [], results: { ahi: { value: 18 } } }, { caseId: short, outcome: "HELD", missing: ["venousHco3"] }] });
    expect(l.cases).toMatchObject([{ caseId: short, ready: false, timesHeld: 1 }]);
    // A late result does not get the case onto a locked list.
    await fill(c, short, { venousHco3: 26 });
    l = await list(c);
    expect(l.lists[0].entries[1].outcome).toBe("HELD");
    go(NEXT);
    l = await list(c); // no timer: opening the page is enough
    expect(l.lists.map((x: { lockAtUtc: string }) => x.lockAtUtc)).toEqual([NEXT, LOCK]);
    expect(l.lists[0].entries).toMatchObject([{ caseId: short, outcome: "LISTED" }]);
    expect(l.cases).toEqual([]);
  });
  it("puts a case added at 12:00 on next week's list, and catches up after an outage", async () => {
    const { c } = await team();
    const early = await refer(c, 1);
    go(LOCK);
    const late = await refer(c, 2);
    await fill(c, late, FULL);
    go("2027-01-20T09:00:00Z");
    const l = await list(c);
    expect(l.lists.map((x: { lockAtUtc: string; entries: { caseId: string; outcome: string }[] }) => [x.lockAtUtc, x.entries.map((e) => `${e.caseId === early ? "early" : "late"} ${e.outcome}`).sort()]))
      .toEqual([["2027-01-19T12:00:00.000Z", ["early HELD"]], [NEXT, ["early HELD", "late LISTED"]], [LOCK, ["early HELD"]]]);
  });
  it("sends each gap to the right department, and closes the task when the results are in", async () => {
    const { c, p, b, physio, phleb } = await team();
    const id = await refer(c);
    const [tp, tb] = [(await p.get("/queues")).body.mine[0], (await b.get("/queues")).body.mine[0]];
    expect(tp).toMatchObject({ ownerId: physio, role: "SLEEP_PHYSIOLOGIST", caseId: id, dueAtUtc: LOCK, title: "Hold for sleep physiologist: BMI, AHI, ODI, Awake SpO2 needed before the MDT" });
    expect(tb).toMatchObject({ ownerId: phleb, role: "PHLEBOTOMIST", title: "Hold for phlebotomist: Ferritin needed before the MDT" });
    await p.post(`/tasks/${tp.taskId}/accept`);
    expect((await p.post(`/tasks/${tp.taskId}/complete`, { note: "Done" })).body.error).toBe("HOLD_TASK");
    expect((await c.post(`/tasks/${tb.taskId}/cancel`, { note: "Not needed" })).body.error).toBe("HOLD_TASK");
    await fill(p, id, { bmi: 34, ahi: 18, odi: 15 });
    expect((await b.get("/queues")).body.mine[0].title).toMatch(/Ferritin, Venous bicarbonate needed/);
    // A poor signal is not a result.
    expect((await result(p, id, "awakeSpo2", 97, { quality: "LOW_PERFUSION_INDEX" })).status).toBe(200);
    expect((await p.get("/queues")).body.mine[0].title).toMatch(/physiologist: Awake SpO2 needed/);
    await fill(p, id, { awakeSpo2: 97 });
    await fill(b, id, { ferritin: 60, venousHco3: 25 });
    expect((await list(c)).cases[0]).toMatchObject({ ready: true, missing: [] });
    expect((await holds()).map((t) => [t.role, t.status])).toEqual([["PHLEBOTOMIST", "CANCELLED"], ["SLEEP_PHYSIOLOGIST", "DONE"]]);
    // A repeat that fails puts the case back on hold.
    await result(b, id, "ferritin", null, { quality: "SAMPLE_REJECTED" });
    expect((await list(c)).cases[0]).toMatchObject({ ready: false, missing: ["ferritin"] });
    expect((await b.get("/queues")).body.mine).toHaveLength(1);
    go("2027-01-05T12:01:00Z"); await sweepQueues(db, clock);
    expect((await b.get("/queues")).body.mine[0].dueAtUtc).toBe(NEXT);
  });
  it("refuses impossible values, future dates and an older result, but takes a real zero and a correction", async () => {
    const { c } = await team();
    const id = await refer(c);
    expect((await result(c, id, "awakeSpo2", 970)).body.error).toBe("NOT_POSSIBLE");
    expect((await result(c, id, "ahi", null, { quality: "USABLE" })).body.error).toBe("VALUE_NEEDED");
    expect((await result(c, id, "ahi", 5, { takenOn: "2027-01-06" })).body.error).toBe("BAD_DATE");
    expect((await result(c, id, "ahi", 5, { takenOn: "2027-02-30" })).status).toBe(400);
    expect((await result(c, id, "weight", 5)).status).toBe(400);
    expect((await result(c, id, "ahi", 0)).body.value).toBe(0);
    expect((await result(c, id, "ahi", 40, { takenOn: "2026-06-01" })).body.error).toBe("OLDER_RESULT");
    expect((await result(c, id, "ahi", 40, { takenOn: "2026-06-01", correction: true })).body.value).toBe(40);
    expect(ehr.commits.filter((x) => x.templateId === "vtx_mdt_result.v0")).toHaveLength(2);
  });
  it("keeps the locked list as it was and shows what changed since", async () => {
    const { c } = await team();
    const id = await refer(c);
    await fill(c, id, FULL);
    go(LOCK); await sweepQueues(db, clock);
    expect((await result(c, id, "awakeSpo2", 88)).status).toBe(200);
    const [entry] = (await list(c)).lists[0].entries;
    expect(entry).toMatchObject({ outcome: "LISTED", changedSince: ["awakeSpo2"], results: { awakeSpo2: { value: 97 } } });
    expect(entry.urgentPrompt).toMatch(/88%/);
    for (const sql of ["UPDATE mdt_list_entries SET outcome='HELD'", "DELETE FROM mdt_list_entries", "DELETE FROM mdt_lists", "UPDATE mdt_results SET value=1", "UPDATE mdt_cases SET listed_lock=NULL", "DELETE FROM mdt_cases"]) await expect(db.query(sql), sql).rejects.toThrow();
    expect((await c.post(`/cases/${id}/withdraw`, { note: "x" })).body.error).toBe("ALREADY_LISTED");
    await refer(c); // the same episode can come back to a later meeting, with its results: SpO2 88 now needs bicarbonate
    expect((await list(c)).cases[0]).toMatchObject({ ready: false, missing: ["venousHco3"] });
  });
  it("does not let a hold delay an urgent patient", async () => {
    const { c, p } = await team();
    const a = await add(c, doctor("a"));
    const id = await refer(c);
    expect((await result(p, id, "awakeSpo2", 90)).status).toBe(200);
    expect((await list(p)).cases[0]).toMatchObject({ ready: false, urgentPrompt: expect.stringMatching(/90%/), urgentReviewOpen: false });
    expect((await p.post(`/cases/${id}/urgent-review`, { note: " " })).body.error).toBe("NOTE_NEEDED");
    expect((await p.post(`/cases/${id}/urgent-review`, { note: "SpO2 90% awake" })).body).toMatchObject({ ownerId: a, priority: "URGENT", dueAtUtc: at(4) });
    expect((await p.post(`/cases/${id}/urgent-review`, { note: "again" })).body.error).toBe("ALREADY_ASKED");
    expect((await p.post(`/cases/${id}/withdraw`, { note: "x" })).status).toBe(403);
    expect((await c.post(`/cases/${id}/withdraw`, { note: "Moved to another service" })).status).toBe(200);
    expect((await holds()).map((t) => [t.role, t.status])).toEqual([["PHLEBOTOMIST", "CANCELLED"], ["SLEEP_PHYSICIAN", "OFFERED"], ["SLEEP_PHYSIOLOGIST", "CANCELLED"]]);
    expect((await result(p, id, "ahi", 5)).body.error).toBe("CASE_WITHDRAWN");
  });
  it("is for the sleep team of one organisation, and keeps patient detail out of the audit log", async () => {
    const { c } = await team();
    const id = await refer(c);
    expect((await c.post("/cases", { patientRef: "SYN-1", episodeRef: "EP-1", question: "Again" })).body.error).toBe("ALREADY_WAITING");
    expect((await c.post("/cases", { patientRef: "SYN-9", episodeRef: "EP-1", question: "Q" })).body.error).toBe("WRONG_PATIENT");
    expect((await result(await as("u-hub"), id, "ahi", 5)).body.error).toBe("NOT_IN_DIRECTORY");
    const { memberId } = (await c.post("/team", doctor("a"))).body; // no register check yet
    expect(memberId).toBeTruthy();
    expect((await result(await as("u-sleep-a"), id, "ahi", 5)).body.error).toBe("REGISTRATION_NOT_CLEAR");
    const o = await as("u-other");
    await o.post("/team", { ...plain("u-other", "MDT_COORDINATOR") });
    expect((await list(o)).cases).toEqual([]);
    expect((await result(o, id, "ahi", 5)).status).toBe(404);
    expect((await o.post(`/cases/${id}/urgent-review`, { note: "x" })).status).toBe(404);
    await result(c, id, "ferritin", 123456 / 1000);
    go(LOCK); await sweepQueues(db, clock);
    const log = await audit();
    expect(log.map((e) => e.type)).toEqual(expect.arrayContaining(["MDT_CASE_ADDED", "MDT_RESULT_RECORDED", "MDT_LIST_LOCKED"]));
    expect(JSON.stringify(log)).not.toMatch(/123\.456|Oral device/);
    expect((await verifyAuditChain(db)).ok).toBe(true);
  });
});

describe("MDT board and four tracks (MDT-FR-03)", () => {
  const LOCK = "2027-01-05T12:00:00.000Z", NEXT = "2027-01-12T12:00:00.000Z";
  const PLAIN = { "patient.age": 52, "patient.isGroup2Driver": false, "symptoms.drowsyDriving": false, "history.copd": false, "flags.cataplexyOrIh": false, "scores.ess": 10, "scores.stopBang": 4, "scores.phq4": 2, "scores.rbd1q": 0, "scores.isi": 8, "scores.nose": 10, "intake.channel": "Ch 2: sleep.verada.clinic", "episode.isStable": false };
  const result = (c: Browser, id: string, code: string, value: number) => c.post(`/cases/${id}/results`, { code, value, quality: "USABLE", takenOn: "2027-01-04", correction: false });
  async function setUp() {
    const c = await as("u-coord");
    await (await as("u-coord2")).post("/team", { name: "Coordinator", roles: ["MDT_COORDINATOR"], pathways: ["sleep"], userId: "u-coord", registration: null });
    await add(c, doctor("a"));
    return { c, d: await as("u-sleep-a") };
  }
  async function refer(c: Browser, n: number, answers: object | null = {}, results: object = {}, patientRef = `SYN-${n}`) {
    const id = (await c.post("/cases", { patientRef, episodeRef: `EP-${n}`, question: "Which track?" })).body.caseId as string;
    for (const [k, v] of Object.entries({ bmi: 28, ahi: 18, odi: 15, awakeSpo2: 97, ferritin: 100, ...results })) expect((await result(c, id, k, v as number)).status).toBe(200);
    if (answers) expect((await c.post(`/cases/${id}/assessment`, { answers: { ...PLAIN, ...answers } })).status).toBe(200);
    return id;
  }
  const open = async (b: Browser, id: string) => (await b.get(`/cases/${id}`)).body;
  const decide = (b: Browser, id: string, track: number | null, view: { advice: { adviceId: string } | null; decision: { version: number } | null }, rationale = "") =>
    b.post(`/cases/${id}/decision`, { adviceId: view.advice?.adviceId ?? null, track, rationale, basedOnVersion: view.decision?.version ?? 0 });

  it.each([[1, { "scores.ess": 18 }], [2, { "scores.isi": 19 }], [3, {}], [4, { "scores.rbd1q": 6 }, { ahi: 3 }]] as [number, object, object?][])("shows Track %i, marked as an unsigned draft while the signed rule is blocked", async (track, answers, results) => {
    const { c } = await setUp();
    const v = await open(c, await refer(c, 1, answers, results));
    expect(v.advice).toMatchObject({ source: "DRAFT", track, semanticVersion: "2.9.2-candidate", kind: track === 1 ? "TRACK_URGENT" : "TRACK" });
    expect((await audit()).filter((e) => e.type === "RULE_RUN_BLOCKED")).toHaveLength(1);
    await c.get("/list"); // asks once for the same records, not on every visit
    expect((await audit()).filter((e) => e.type === "RULE_RUN_BLOCKED")).toHaveLength(1);
  });
  it("never uses the draft for a patient who is not made up", async () => {
    const { c } = await setUp();
    expect((await open(c, await refer(c, 1, {}, {}, "REAL-1"))).advice).toMatchObject({ source: "NONE", track: null, action: expect.stringMatching(/clinician must assess/) });
  });
  it("holds when an answer is not known, and gives nothing without an assessment", async () => {
    const { c } = await setUp();
    expect((await open(c, await refer(c, 1, { "scores.phq4": null }))).advice).toMatchObject({ kind: "HOLD", track: null, action: expect.stringMatching(/PHQ-4/) });
    expect(await open(c, await refer(c, 2, null))).toMatchObject({ advice: null, assessment: null });
  });
  it("records agreement in one step, and an override only with a reason", async () => {
    const { c, d } = await setUp();
    const [one, two] = [await refer(c, 1), await refer(c, 2)];
    expect((await decide(d, one, 3, await open(d, one))).body.error).toBe("NOT_LISTED");
    clock = new Date(LOCK);
    const v = await open(d, one);
    expect((await decide(d, one, 3, v)).body).toMatchObject({ track: 3, agreed: true, version: 1, rationale: null, decidedBy: { registration: "GMC-0000001" } });
    const w = await open(d, two);
    expect((await decide(d, two, 2, w, " ")).body).toMatchObject({ error: "NOTE_NEEDED" });
    expect((await decide(d, two, 2, w, "Insomnia is the main problem on review")).body).toMatchObject({ track: 2, agreed: false, recommended: { track: 3 } });
    expect(ehr.commits.filter((x) => x.templateId === "vtx_mdt_decision.v0")).toHaveLength(2);
    // A change is a new version with a reason, and the first one stays.
    expect((await decide(d, one, 4, v, "x")).body.error).toBe("DECISION_CHANGED");
    const again = await open(d, one);
    expect((await decide(d, one, 3, again)).body.error).toBe("NOTE_NEEDED");
    expect((await decide(d, one, 4, again, "New information")).body.version).toBe(2);
    expect((await open(d, one)).decisions.map((x: { track: number }) => x.track)).toEqual([4, 3]);
    for (const sql of ["UPDATE mdt_decisions SET track=1", "DELETE FROM mdt_decisions", "UPDATE mdt_advice SET rule_key='x'", "DELETE FROM mdt_assessments"]) await expect(db.query(sql), sql).rejects.toThrow();
    const log = await audit();
    expect(log.find((e) => e.type === "MDT_DECISION_RECORDED")!.detail).toMatchObject({ recommendedTrack: 3, source: "DRAFT", semanticVersion: "2.9.2-candidate" });
    expect(JSON.stringify(log)).not.toMatch(/Insomnia is the main|New information/);
    expect((await verifyAuditChain(db)).ok).toBe(true);
  });
  it("refuses a decision made on results that have since changed", async () => {
    const { c, d } = await setUp();
    const id = await refer(c, 1);
    clock = new Date(LOCK);
    const v = await open(d, id);
    await result(c, id, "ahi", 40);
    expect((await decide(d, id, 3, v)).body.error).toBe("ADVICE_CHANGED");
    const now = await open(d, id);
    expect(now).toMatchObject({ advice: { track: 1 }, changedSince: ["ahi"], history: { ahi: [{ value: 40 }, { value: 18 }] } });
    expect((await decide(d, id, 1, now)).status).toBe(200);
    await result(c, id, "ahi", 12);
    expect(await open(d, id)).toMatchObject({ adviceChanged: true, decision: { track: 1 } });
  });
  it("gives Track 1 an owner at once, and marks an urgent recommendation that was not followed", async () => {
    const { c, d } = await setUp();
    const [one, two] = [await refer(c, 1, { "symptoms.drowsyDriving": true }), await refer(c, 2, { "symptoms.drowsyDriving": true })];
    expect((await c.get("/list")).body.cases[0].urgentPrompt).toMatch(/Do not wait for the meeting.*draft rule/);
    clock = new Date(LOCK);
    await decide(d, one, 1, await open(d, one));
    expect((await d.get("/queues")).body.mine).toMatchObject([{ caseId: one, priority: "URGENT", dueAtUtc: at(4) }]);
    await decide(d, two, 3, await open(d, two), "Incident was years ago, already reviewed");
    const log = (await db.query<{ e: { type: string; priority: string; detail: { urgentNotFollowed: boolean } } }>("SELECT entry AS e FROM audit_log ORDER BY seq")).map((r) => r.e).filter((e) => e.type === "MDT_DECISION_RECORDED");
    expect(log.map((e) => [e.priority, e.detail.urgentNotFollowed])).toEqual([["NORMAL", false], ["HIGH", true]]);
  });
  it("brings a case back to the next meeting with its records", async () => {
    const { c, d } = await setUp();
    const id = await refer(c, 1);
    clock = new Date(LOCK);
    expect((await decide(d, id, null, await open(d, id))).body.error).toBe("NOTE_NEEDED");
    expect((await decide(d, id, null, await open(d, id), "ENT not present")).status).toBe(200);
    const l = (await c.get("/list")).body;
    expect(l.lists[0].entries[0].decision).toMatchObject({ track: null, rationale: "ENT not present" });
    expect(l.cases).toMatchObject([{ patientRef: "SYN-1", ready: true, advice: { track: 3 }, decision: null }]);
    expect((await decide(d, id, 3, await open(d, id), "x")).body.error).toBe("BROUGHT_BACK");
    clock = new Date(NEXT);
    expect((await c.get("/list")).body.lists[0].entries).toMatchObject([{ patientRef: "SYN-1", outcome: "LISTED" }]);
  });
  it("lets only a GMC or NMC registered clinician of the same organisation decide", async () => {
    const { c } = await setUp();
    const id = await refer(c, 1);
    clock = new Date(LOCK);
    const v = await open(c, id);
    expect(v.canDecide).toMatch(/GMC or NMC/);
    expect((await decide(c, id, 3, v)).body.error).toBe("NOT_ACCOUNTABLE_CLINICIAN");
    expect((await decide(await as("u-hub"), id, 3, v)).status).toBe(403);
    const o = await as("u-other");
    expect((await o.get(`/cases/${id}`)).status).toBe(404);
    expect((await o.post(`/cases/${id}/assessment`, { answers: PLAIN })).status).toBe(403);
    expect((await c.post(`/cases/${id}/assessment`, { answers: { "scores.ess": 3 } })).body.error).toBe("ANSWERS_INVALID");
  });
});
