import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { openPglite, type Db, type ReleasePublisher } from "@vtx/governance";
import { ADMISSION_REVIEW, DAILY_REVIEW, nextRound, type PatientPage, type Queues, type WardEpisode } from "@vtx/mod-01-mdt";
import { buildApp } from "../src/app.js";
import { StubEhr } from "../src/ehr-stub.js";
import { loadMdtDemo } from "../src/mdt-demo.js";

const M = "/api/v1/mdt";
let app: Awaited<ReturnType<typeof buildApp>>, db: Db;
const as = async (userId: string) => {
  const r = await app.inject({ method: "POST", url: "/api/v1/auth/dev-sign-in", payload: { userId } });
  const cookies = { vtx_session: r.cookies[0]!.value };
  return {
    get: async <T>(url: string) => { const x = await app.inject({ url: M + url, cookies }); return { status: x.statusCode, body: x.json() as T }; },
    post: async (url: string, payload?: object) => { const x = await app.inject({ method: "POST", url: M + url, cookies, payload }); return { status: x.statusCode, body: x.json() as Record<string, any> }; },
  };
};
const wards = async () => (await (await as("u-okafor")).get<WardEpisode[]>("/wards")).body, stay = async (ref: string) => (await wards()).find((s) => s.patientRef === ref)!;
const answers = (s: WardEpisode, met: boolean) => s.plan!.criteria.map(() => ({ value: "x", met }));
const plan = { where: "At home", treatment: "Rate control", monitoring: "ECG patch", worse: "Faster than 130: Dr P. Mehta now", score: "", checks: [{ what: "Call at 10:00", when: "Daily" }], criteria: [{ what: "Rate controlled for 72 h", value: "", met: false }] };

beforeAll(async () => {
  db = await openPglite();
  app = await buildApp({ releasedRulesDir: fileURLToPath(new URL("../../../rules/released", import.meta.url)), db, publisher: {} as ReleasePublisher, rp: { rpId: "localhost", origin: "http://localhost:5173" }, devSignIn: true });
  await loadMdtDemo(db, new StubEhr());
}, 60_000);
afterAll(async () => { await app.close(); await db.close(); });

it("finds the next round in UK time, never on the same day, and only on the days of that ward", () => {
  const at = (w: Parameters<typeof nextRound>[0], iso: string) => nextRound(w, new Date(iso)).toISOString();
  expect(at("infection", "2027-01-04T09:00:00Z")).toBe("2027-01-05T11:00:00.000Z");
  expect(at("infection", "2027-03-27T12:00:00Z")).toBe("2027-03-28T10:00:00.000Z"); // the clocks went forward that morning
  expect(at("mood", "2027-01-01T09:00:00Z")).toBe("2027-01-04T14:00:00.000Z"); // Friday to Monday
});

it("shows the prototype's stays in full, with a review booked for each and none overdue", async () => {
  const all = await wards();
  expect(all.map((s) => s.patientRef).sort()).toEqual(["SYN-0006", "SYN-0007", "SYN-0009", "SYN-0018", "SYN-0023", "SYN-0027"]);
  for (const s of all) expect([s.reviewOverdue, !!s.nextReviewUtc, s.tasks.filter((t) => t.title === DAILY_REVIEW).length]).toEqual([false, !s.steppedDown, s.steppedDown ? 0 : 1]);
  expect(all.find((s) => s.patientRef === "SYN-0009")).toMatchObject({ lead: "Dr K. Rao", admittedBy: "Mr D. Clarke, consultant surgeon", score: "NEWS2 2", canPlan: false, canCheck: true });
  expect((await (await as("u-brown")).get("/wards")).status).toBe(403);
});

it("records a daily review once, closes its task and books the next one", async () => {
  const [gp, nurse] = [await as("u-rao"), await as("u-okafor")], s = await stay("SYN-0009"), url = "/patients/SYN-0009";
  const review = { seen: s.seen, how: "VIDEO", score: "NEWS2 1", note: "Redness smaller.", criteria: answers(s, true) };
  expect((await nurse.post(`${url}/ward/REVIEW`, review)).body.error).toBe("WRONG_ROLE");
  expect((await gp.post(`${url}/ward/REVIEW`, { ...review, criteria: [] })).body.error).toBe("CRITERIA");
  const mine = (await gp.get<Queues>("/queues")).body, task = JSON.stringify(mine).includes(DAILY_REVIEW);
  expect(task).toBe(true);
  expect((await gp.post(`${url}/ward/REVIEW`, review)).status).toBe(200);
  expect((await gp.post(`${url}/ward/REVIEW`, review)).body.error).toBe("CHANGED_SINCE_OPENED");
  const after = await stay("SYN-0009");
  expect(after).toMatchObject({ score: "NEWS2 1", reviews: 1, log: [{}, { by: "Dr K. Rao", what: "Video review" }] });
  expect([after.plan!.criteria.every((c) => c.met), after.tasks.filter((t) => t.title === DAILY_REVIEW).length]).toEqual([true, 1]);
  expect(Date.parse(after.nextReviewUtc!)).toBeGreaterThan(Date.now());
  const check = after.checks[0]!.what;
  expect((await nurse.post(`${url}/ward/CHECK`, { seen: after.seen, what: check, done: false, note: " " })).body.error).toBe("NOTE_NEEDED");
  expect((await nurse.post(`${url}/ward/CHECK`, { seen: after.seen, what: check, done: true, note: "" })).status).toBe(200);
  expect((await stay("SYN-0009")).checks[0]!.last).toMatchObject({ done: true, by: "S. Okafor RN" });
  await expect(db.query("DELETE FROM mdt_ward_notes")).rejects.toThrow();
});

it("admits from the patient's own pathway, asks that ward's lead, and needs a plan before a review", async () => {
  const [nurse, lead, gp] = [await as("u-jpatel"), await as("u-mehta"), await as("u-rao")], url = "/patients/SYN-0019";
  const x = { ward: "arrhythmia", from: "neurorehab", where: "At home", why: "New AF, rate 118 at rest", criteriaMet: true };
  expect((await nurse.post(`${url}/ward-admit`, { ...x, criteriaMet: false })).body.error).toBe("CRITERIA");
  expect((await nurse.post(`${url}/ward-admit`, { ...x, from: "respiratory" })).body.error).toBe("NOT_ON_PATHWAY");
  expect((await (await as("u-evans")).post(`${url}/ward-admit`, x)).status).toBe(403);
  expect((await nurse.post("/patients/SYN-0017/ward-admit", { ...x, ward: "infection" })).body.error).toBe("ALERT_OPEN");
  expect((await nurse.post(`${url}/ward-admit`, x)).status).toBe(200);
  expect((await nurse.post(`${url}/ward-admit`, x)).body.error).toBe("ON_A_WARD");
  let s = await stay("SYN-0019");
  // The cardiovascular lead leads this ward, also for a patient from another pathway.
  expect(s).toMatchObject({ lead: "Dr P. Mehta", from: "neurorehab", where: "At home", admittedBy: "J. Patel RN", plan: null });
  expect(s.tasks.map((t) => t.title).sort()).toEqual([DAILY_REVIEW, ADMISSION_REVIEW].sort());
  expect((await lead.post(`${url}/ward/REVIEW`, { seen: 0, how: "PHONE", score: "", note: "x", criteria: [] })).body.error).toBe("PLAN_FIRST");
  expect((await gp.post(`${url}/ward/PLAN`, { seen: 0, plan })).body.error).toBe("WRONG_ROLE");
  const task = (await db.query<{ task_id: string }>("SELECT task_id FROM mdt_tasks WHERE title=$1 AND patient_ref='SYN-0019'", [ADMISSION_REVIEW]))[0]!.task_id;
  await lead.post(`/tasks/${task}/accept`);
  expect((await lead.post(`/tasks/${task}/complete`, { note: "done" })).body.error).toBe("WARD_TASK");
  expect((await lead.post(`${url}/ward/PLAN`, { seen: 0, plan })).status).toBe(200);
  s = await stay("SYN-0019");
  expect([s.acceptedBy, s.tasks.find((t) => t.title === ADMISSION_REVIEW)!.status]).toEqual(["Dr P. Mehta", "DONE"]);
  expect((await lead.post(`${url}/step-down`, { note: "Rate 78 for 72 h." })).status).toBe(200);
  s = await stay("SYN-0019");
  expect([s.nextReviewUtc, s.tasks.some((t) => t.title === DAILY_REVIEW), s.canPlan]).toEqual([null, false, false]);
  expect((await nurse.post(`${url}/accept-back`)).status).toBe(200);
  expect((await nurse.get<PatientPage>(url)).body.stay).toBeNull();
});
