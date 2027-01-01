import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { openPglite, type Db, type ReleasePublisher } from "@vtx/governance";
import type { Hub, Meetings, PatientPage } from "@vtx/mod-01-mdt";
import { buildApp } from "../src/app.js";
import { StubEhr } from "../src/ehr-stub.js";
import { loadMdtDemo } from "../src/mdt-demo.js";

const M = "/api/v1/mdt/meetings";
let app: Awaited<ReturnType<typeof buildApp>>, db: Db;
const as = async (userId: string) => {
  const r = await app.inject({ method: "POST", url: "/api/v1/auth/dev-sign-in", payload: { userId } });
  const cookies = { vtx_session: r.cookies[0]!.value };
  return {
    get: async <T>(url: string) => { const x = await app.inject({ url, cookies }); return { status: x.statusCode, body: x.json() as T }; },
    post: async (url: string, payload: object) => { const x = await app.inject({ method: "POST", url, cookies, payload }); return { status: x.statusCode, body: x.json() as Record<string, any> }; },
  };
};
const item = (d: Meetings, pathway: string, ref: string, nth = 0) => d.meetings.filter((m) => m.pathway === pathway)[nth]!.items.find((i) => i.patientRef === ref)!;

beforeAll(async () => {
  db = await openPglite();
  app = await buildApp({ releasedRulesDir: fileURLToPath(new URL("../../../rules/released", import.meta.url)), db, publisher: {} as ReleasePublisher, rp: { rpId: "localhost", origin: "http://localhost:5173" }, devSignIn: true });
  await loadMdtDemo(db, new StubEhr());
}, 60_000);
afterAll(async () => { await app.close(); await db.close(); });

it("holds the prototype's three meetings, on weekdays and in its order, each with its patients", async () => {
  const d = (await (await as("u-okafor")).get<Meetings>(M)).body;
  expect(d.meetings.map((m) => [m.pathway, m.chair, m.items.map((i) => i.name)])).toEqual([
    ["respiratory", "Dr F. Hussain", ["Margaret S."]], ["neurorehab", "Dr L. Osei", ["Arthur B.", "Priya S.", "Joan R."]], ["cardiovascular", "Dr P. Mehta", ["Ellen W.", "Arthur B."]]]);
  for (const m of d.meetings) expect([0, 6]).not.toContain(new Date(m.startsAtUtc).getUTCDay());
  expect(item(d, "neurorehab", "SYN-0017").elsewhere.map((e) => e.pathway)).toEqual(["cardiovascular"]);
  const page = (await (await as("u-okafor")).get<PatientPage>("/api/v1/mdt/patients/SYN-0017")).body;
  expect(page.agenda.map((a) => a.pathway)).toEqual(["neurorehab", "cardiovascular"]);
  expect(JSON.stringify(page.record!.tabs)).not.toContain("On MDT agendas");
});

it("takes input only from the role that was asked, and an outcome only from the chair who has read the latest", async () => {
  const [chair, pharm, nurse, hca] = [await as("u-osei"), await as("u-shah"), await as("u-jpatel"), await as("u-brown")];
  const arthur = async () => item((await chair.get<Meetings>(M)).body, "neurorehab", "SYN-0017");
  const first = await arthur(), url = `${M}/items/${first.itemId}`, actions = first.example!.actions!;
  expect((await hca.get(M)).status).toBe(403);
  expect((await hca.post(`${url}/QUESTION`, { text: "x" })).status).toBe(403);
  expect((await nurse.post(`${url}/INPUT`, { need: "PHARMACIST", text: "x" })).body.error).toBe("NOT_YOUR_INPUT");
  expect((await pharm.post(`${url}/INPUT`, { need: "PHARMACIST", text: "Apixaban stays the same." })).status).toBe(200);
  expect((await nurse.post(`${url}/QUESTION`, { text: "Can he drive?" })).status).toBe(200);
  expect((await nurse.post(`${url}/READY`, { index: 0 })).status).toBe(200);
  expect((await nurse.post(`${url}/READY`, { index: 0 })).body.error).toBe("ALREADY_READY");
  const outcome = { seen: first.seen, decision: "AGREE", why: "Treat as possible UTI.", actions };
  expect((await pharm.post(`${url}/OUTCOME`, { ...outcome, seen: first.seen + 3 })).body.error).toBe("CHAIR_ONLY");
  expect((await chair.post(`${url}/OUTCOME`, outcome)).body.error).toBe("CHANGED_SINCE_OPENED");
  const now = { ...outcome, seen: (await arthur()).seen };
  // There is no GP plan to endorse before the GP has answered.
  expect((await chair.post(`${url}/OUTCOME`, { ...now, decision: "ENDORSE" })).body.error).toBe("WRONG_DECISION");
  expect((await chair.post(`${url}/OUTCOME`, { ...now, actions: [] })).body.error).toBe("ACTION_NEEDED");
  // A refused action leaves nothing behind: no task and no outcome.
  expect((await chair.post(`${url}/OUTCOME`, { ...now, actions: [actions[0], { what: "x", ownerId: "nobody", dueOn: actions[0]!.dueOn }] })).body.error).toBe("NO_OWNER");
  expect(await db.query("SELECT 1 FROM mdt_tasks WHERE episode_ref=$1", [first.itemId])).toEqual([]);
  expect((await chair.post(`${url}/OUTCOME`, now)).status).toBe(200);
  expect((await chair.post(`${url}/OUTCOME`, { ...now, seen: now.seen + 1 })).body.error).toBe("ALREADY_DECIDED");
  const done = await arthur();
  expect(done.outcome!.actions.map((a) => [a.owner, a.state])).toEqual(["J. Patel RN", "R. Shah", "Dr P. Mehta", "Dr A. Mensah", "S. Okafor RN"].map((n) => [n, `Offered to ${n}`]));
  await expect(db.query("UPDATE mdt_meeting_events SET event='{}'::jsonb")).rejects.toThrow();
  const page = (await nurse.get<PatientPage>("/api/v1/mdt/patients/SYN-0017")).body;
  expect(page.agenda.at(-1)!.outcome).toBe("Agree the current plan. 5 actions");
  expect(page.custody.find((c) => c.episodeRef === first.itemId)!.now).toHaveLength(5);
});

it("moves a deferred patient to the next weekly meeting with everything said so far", async () => {
  const chair = await as("u-hussain");
  const d = (await chair.get<Meetings>(M)).body, m = item(d, "respiratory", "SYN-0006"), owner = d.people.find((p) => p.name === "L. Hughes RN")!;
  const meeting = d.meetings.find((x) => x.pathway === "respiratory")!;
  await (await as("u-mensah")).post(`${M}/items/${m.itemId}/INPUT`, { need: "MENTAL_HEALTH", text: "Refer." });
  expect((await chair.post(`${M}/items/${m.itemId}/OUTCOME`, { seen: m.seen + 1, decision: "DEFER", why: "Spirometry first.", actions: [{ what: "Book spirometry", ownerId: owner.memberId, dueOn: meeting.startsAtUtc.slice(0, 10) }] })).body).toEqual({ ok: true });
  const after = (await chair.get<Meetings>(M)).body, next = item(after, "respiratory", "SYN-0006", 1);
  expect([next.itemId, next.needs[0]!.inputs[0]!.text, next.deferredFrom!.itemId]).toEqual([item(after, "respiratory", "SYN-0006").outcome!.nextItemId, "Refer.", m.itemId]);
  expect(Date.parse(after.meetings.filter((x) => x.pathway === "respiratory")[1]!.startsAtUtc) - Date.parse(meeting.startsAtUtc)).toBeGreaterThan(6.9 * 86_400_000);
});

it("lists a patient once for each meeting, for anyone in the team", async () => {
  const nurse = await as("u-evans"), input = { pathway: "cardiovascular", patientRef: "SYN-0008", question: "Is three medicines enough?", evidence: "", needs: ["PHARMACIST"] };
  expect((await nurse.post(`${M}/list`, input)).status).toBe(200);
  expect((await nurse.post(`${M}/list`, input)).body.error).toBe("ALREADY_LISTED");
  expect((await nurse.post(`${M}/list`, { ...input, patientRef: "SYN-9999" })).body.error).toBe("NOT_FOUND");
  expect((await nurse.post(`${M}/list`, { ...input, pathway: "sleep" })).status).toBe(400);
});

it("shows the alerts hub with an owner or a warning on every row that needs action", async () => {
  const nurse = await as("u-okafor"), hub = async () => (await nurse.get<Hub>("/api/v1/mdt/hub")).body;
  const rows = (await hub()).rows, arthur = rows.find((r) => r.patientRef === "SYN-0017")!;
  expect((await (await as("u-brown")).get("/api/v1/mdt/hub")).status).toBe(403);
  expect(rows.filter((r) => r.level === "URGENT").map((r) => r.card!.name)).toEqual(expect.arrayContaining(["Margaret S.", "Priya S."]));
  for (const r of rows.filter((x) => x.level !== "NONE")) expect(r.task ?? r.next).not.toBeNull();
  expect([arthur.level, arthur.mine, arthur.task!.ownerName, arthur.last!.inVtx]).toEqual(["REVIEW", true, "S. Okafor RN", false]);
  expect((await (await as("u-osei")).get<Hub>("/api/v1/mdt/hub")).body.rows.filter((r) => r.inScope && r.card).every((r) => r.mine || r.card!.pathways.some((p) => p.pathway === "neurorehab"))).toBe(true);
  const t = rows.find((r) => r.mine && r.task!.status === "OFFERED" && !r.task!.loopStep)!;
  await nurse.post(`/api/v1/mdt/tasks/${t.task!.taskId}/accept`, {});
  expect((await hub()).rows.find((r) => r.patientRef === t.patientRef)!.task!.status).toBe("ACCEPTED");
});
