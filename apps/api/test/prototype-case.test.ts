import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { openPglite, type Db, type ReleasePublisher } from "@vtx/governance";
import { CONFIRM, type PatientPage, type PatientRow } from "@vtx/mod-01-mdt";
import { buildApp } from "../src/app.js";
import { shiftDates } from "../src/demo-records.js";
import { StubEhr } from "../src/ehr-stub.js";
import { loadMdtDemo, repeatDemoSignal } from "../src/mdt-demo.js";

const ARTHUR = "/api/v1/mdt/patients/SYN-0017", E3 = "EP-SYN-0017-E3";
let app: Awaited<ReturnType<typeof buildApp>>, db: Db;
const as = async (userId: string) => {
  const r = await app.inject({ method: "POST", url: "/api/v1/auth/dev-sign-in", payload: { userId } });
  const cookies = { vtx_session: r.cookies[0]!.value };
  return {
    get: async <T>(url: string) => { const x = await app.inject({ url, cookies }); return { status: x.statusCode, body: x.json() as T }; },
    post: async (url: string, payload: object) => { const x = await app.inject({ method: "POST", url, cookies, payload }); return { status: x.statusCode, body: x.json() as Record<string, any> }; },
  };
};
const chain = (p: PatientPage) => p.custody.find((c) => c.episodeRef === E3)!;

beforeAll(async () => {
  db = await openPglite();
  app = await buildApp({ releasedRulesDir: fileURLToPath(new URL("../../../rules/released", import.meta.url)), db, publisher: {} as ReleasePublisher, rp: { rpId: "localhost", origin: "http://localhost:5173" }, devSignIn: true, repeatDemoSignal });
  await loadMdtDemo(db, new StubEhr());
});
afterAll(async () => { await app.close(); await db.close(); });

it("moves the prototype's dates and leaves the rest of the text alone", () => {
  expect(shiftDates("Thu 10 Dec 10:00, Mar 2019, 42 of 135, 11 Oct 2026, 6 Jan", 26)).toBe("Tue 5 Jan 10:00, Mar 2019, 42 of 135, 6 Nov 2026, 1 Feb");
});

it("shows every prototype patient, worst first, and raises no alert from the example plan", async () => {
  const nurse = await as("u-okafor");
  const rows = (await nurse.get<PatientRow[]>("/api/v1/mdt/patients")).body;
  for (const n of ["Arthur B.", "Priya S.", "Margaret S.", "Ellen W.", "Maureen K.", "David O.", "Graham F.", "Tom H.", "Sian L.", "Nadia K.", "Peter L.", "Hassan R.", "Robert J.", "Imran H.", "Ruth P.", "George A.", "Joan R.", "Dennis W.", "Aisha K.", "Kevin M.", "Lucy M.", "Sam T.", "Kwame A."]) expect(rows.some((r) => r.card?.name === n), n).toBe(true);
  expect(rows.filter((r) => r.level === "URGENT").map((r) => r.card!.name)).toEqual(expect.arrayContaining(["Margaret S.", "Priya S."]));
  const { body: p } = await nurse.get<PatientPage>(ARTHUR);
  expect(p.level).toBe("REVIEW");
  expect(p.record!.examplePlan!.rules.slice(0, 6).map((r) => r.id)).toEqual(["E1", "E2", "E3", "E4", "E5", "E6"]);
  expect([p.plans, p.alerts]).toEqual([[], []]);
  // Nothing in any patient's work is waiting because the demo team cannot do it.
  expect((await db.query("SELECT title, routing_reason FROM mdt_tasks WHERE status='NO_COVER' AND title NOT LIKE 'Nasal%'"))).toEqual([]);
});

const step = (p: PatientPage) => ({ episodeRef: p.loop!.episodeRef, seen: p.loop!.seen });
const ring = (p: PatientPage) => p.loop!.stations.map((x) => x.state[0]).join("");
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

it("takes Arthur's alert round all eight steps, each done by the person who holds it", async () => {
  const [nurse, hca, crn, gp, pharm] = [await as("u-okafor"), await as("u-brown"), await as("u-reid"), await as("u-rao"), await as("u-shah")];
  const page = async (who = nurse) => (await who.get<PatientPage>(ARTHUR)).body;
  const act = async (who: typeof nurse, kind: string, body: object, p?: PatientPage) => { const r = await who.post(`${ARTHUR}/loop/${kind}`, { ...step(p ?? await page(who === hca || who === crn ? nurse : who)), ...body }); return [r.status, r.body.error ?? ""]; };
  const done = [200, ""], ex = (await page()).loop!.signal.example!;
  let p = await page();
  expect([ring(p), p.loop!.holder!.name, p.loop!.canAct, p.level]).toEqual(["DNTTTTTT", "S. Okafor RN", true, "REVIEW"]);

  // The step cannot be cleared from the queue, done by the wrong person, done out of order, or done on an old picture.
  const first = p.tasks.find((t) => t.loopStep)!.taskId;
  await nurse.post(`/api/v1/mdt/tasks/${first}/accept`, {});
  expect((await nurse.post(`/api/v1/mdt/tasks/${first}/complete`, { note: "x" })).body.error).toBe("LOOP_TASK");
  expect(await act(gp, "DECIDE", { decision: "REVIEW", reason: null, note: "" })).toEqual([403, "WRONG_ROLE"]);
  expect(await act(nurse, "ACK", { note: "" })).toEqual([409, "WRONG_STEP"]);
  expect(await act(nurse, "DECIDE", { decision: "DISMISS", reason: "KNOWN", note: " " })).toEqual([400, "NOTE_NEEDED"]);
  expect(await act(nurse, "DECIDE", { decision: "REVIEW", reason: null, note: "" }, p)).toEqual(done);
  expect(await act(nurse, "DECIDE", { decision: "REVIEW", reason: null, note: "" }, p)).toEqual([409, "CHANGED_SINCE_OPENED"]);

  p = await page();
  expect(p.loop!.people.map((x) => x.name)).toEqual(["T. Brown", "A. Reid RN", "J. Patel RN"]);
  const id = (n: string) => p.loop!.people.find((x) => x.name === n)!.memberId;
  expect(await act(nurse, "ASSIGN_CHECK", { memberId: id("T. Brown"), dueAt: inHours(2), devices: ["MOUTHLAB"], note: ex.checkNote })).toEqual(done);
  p = await page();
  expect(p.loop!.holder).toMatchObject({ name: "T. Brown", accepted: false, mine: false });
  expect([ring(p), p.loop!.canAct]).toEqual(["DDNTTTTT", false]);

  // The healthcare assistant sees the visit, the instructions and nothing else.
  const visit = await page(hca);
  expect(visit).toMatchObject({ limited: true, record: null, loop: { canAct: true, steps: [], sbar: null, asked: { devices: ["MOUTHLAB"], note: ex.checkNote }, signal: { background: "" } } });
  const readings = { vitals: ex.vitals, deviceResults: {}, note: ex.visitNote };
  expect(await act(hca, "CHECK", { ...readings, confirmed: [] })).toEqual([400, "CONFIRM_FIRST"]);
  expect(await act(hca, "CHECK", { ...readings, vitals: { ...ex.vitals, spo2: 9 }, confirmed: [...CONFIRM.CHECK] })).toEqual([400, "READINGS"]);
  expect(await act(hca, "CHECK", { ...readings, confirmed: [...CONFIRM.CHECK] })).toEqual(done);
  // Still visiting for another blood sample, but the care loop is no longer theirs to see.
  expect((await page(hca)).loop).toBeNull();

  p = await page();
  expect(p.loop!.steps.at(-1)).toMatchObject({ by: "T. Brown", what: "Spot check: NEWS2 5, medium" });
  expect(p.loop!.holder).toMatchObject({ name: "S. Okafor RN", mine: true });
  expect(await act(nurse, "ASSIGN_BLOODS", { memberId: id("A. Reid RN"), dueAt: inHours(1), note: ex.bloodsNote })).toEqual(done);
  expect(await act(crn, "BLOODS", { bloods: ex.bloods, band: "AMBER", confirmed: [...CONFIRM.BLOODS], note: ex.bloodsResultNote })).toEqual(done);
  expect(await act(nurse, "SBAR", { situation: "S", background: "B", assessment: "A", recommendation: ex.recommendation, respondBy: inHours(1), admit: true })).toEqual(done);
  p = await page(gp);
  expect(p.loop).toMatchObject({ canAct: true, admitted: true, sbar: { recommendation: ex.recommendation }, holder: { name: "Dr K. Rao" } });
  expect(await act(gp, "GP", { outcome: "WARD", newMedicine: true, note: ex.gpNote })).toEqual(done);
  expect(ring(await page())).toBe("DDDDDDNT");
  expect(await act(pharm, "PHARMACY", { confirmed: [...CONFIRM.PHARMACY], note: ex.pharmacyNote })).toEqual(done);

  // Anyone on the team can write to the episode. The nurse then closes the loop, which hands out the checks in the plan.
  expect((await gp.post(`${ARTHUR}/loop-messages`, { episodeRef: E3, to: null, text: "Well done all." })).status).toBe(200);
  expect(await act(nurse, "ACK", { note: "" })).toEqual(done);
  p = await page();
  expect([ring(p), p.loop!.phase, p.loop!.outcome, p.loop!.holder]).toEqual(["DDDDDDDD", "CLOSED", "WARD", null]);
  expect(p.loop!.messages.map((m) => m.from)).toEqual(["S. Okafor RN", "T. Brown", "S. Okafor RN", "A. Reid RN", "S. Okafor RN", "Dr K. Rao", "R. Shah", "Dr K. Rao"]);
  expect(p.tasks.filter((t) => t.episodeRef === `${E3}-PLAN`).map((t) => t.ownerName).sort()).toEqual(["A. Reid RN", "Dr K. Rao", "Dr K. Rao", "Dr L. Osei"]);
  expect(p.loop!.gate).toMatchObject({ state: "On hold", text: "Waiting for Dr L. Osei to decide" });
  expect(chain(p)).toMatchObject({ now: [], outcome: { by: "S. Okafor RN", text: "Infection monitoring ward." } });
  expect(p.why).not.toMatch(/breathing/i);
  for (const t of ["mdt_loop_events", "mdt_loop_messages"]) await expect(db.query(`DELETE FROM ${t}`)).rejects.toThrow();
  // Nothing anybody wrote is in the audit log, which can never be edited.
  expect(JSON.stringify(await db.query("SELECT entry FROM audit_log WHERE entry->>'type' LIKE 'CARE_LOOP%'"))).not.toContain("Nitrofurantoin");
});

it("starts the example again as a new episode, and 999 skips the steps that are not needed", async () => {
  const nurse = await as("u-okafor"), page = async () => (await nurse.get<PatientPage>(ARTHUR)).body;
  expect((await (await as("u-brown")).post("/api/v1/dev/repeat-signal", {})).status).toBe(403);
  expect((await nurse.post("/api/v1/dev/repeat-signal", {})).status).toBe(200);
  expect((await nurse.post("/api/v1/dev/repeat-signal", {})).body.error).toBe("LOOP_OPEN");
  let p = await page();
  expect([p.loop!.episodeRef, ring(p), p.level]).toEqual([`${E3}-R1`, "DNTTTTTT", "REVIEW"]);
  expect(p.tasks.some((t) => t.episodeRef.endsWith("-PLAN"))).toBe(false);
  await nurse.post(`${ARTHUR}/loop/DECIDE`, { ...step(p), decision: "URGENT", reason: null, note: "" });
  p = await page();
  expect(p.level).toBe("URGENT");
  expect((await nurse.post(`${ARTHUR}/loop/RED_FLAG`, { ...step(p), note: "New confusion" })).status).toBe(200);
  p = await page();
  expect([ring(p), p.loop!.phase, p.loop!.holder!.name]).toEqual(["DDSSSSSN", "ACK", "S. Okafor RN"]);
  await nurse.post(`${ARTHUR}/loop/ACK`, { ...step(p), note: "" });
  expect((await page()).loop).toMatchObject({ outcome: "HOSPITAL", phase: "CLOSED", gate: { state: "Suspended" } });
});

it("ends an ordinary episode once, with an outcome, and not while someone has work on it", async () => {
  const nurse = await as("u-okafor"), E5 = "EP-SYN-0017-E5";
  const p = (await nurse.get<PatientPage>(ARTHUR)).body, c = p.custody.find((x) => x.episodeRef === E5)!;
  const end = (note: string) => nurse.post(`${ARTHUR}/end-episode`, { episodeRef: E5, note });
  expect((await end("Reading received.")).body.error).toBe("WORK_OPEN");
  await nurse.post(`/api/v1/mdt/tasks/${c.now[0]!.taskId}/accept`, {});
  await nurse.post(`/api/v1/mdt/tasks/${c.now[0]!.taskId}/complete`, { note: "132/80." });
  expect((await end(" ")).status).toBe(400);
  expect((await end("Reading received.")).status).toBe(200);
  expect((await end("Again")).body.error).toBe("ALREADY_ENDED");
  await expect(db.query("UPDATE mdt_episode_ends SET outcome='x'")).rejects.toThrow();
});

it("gives visiting staff their visit and not the record", async () => {
  const { body: p } = await (await as("u-brown")).get<PatientPage>(ARTHUR);
  expect(p).toMatchObject({ limited: true, record: null, custody: [] });
  expect((await (await as("u-brown")).post(`${ARTHUR}/end-episode`, { episodeRef: "EP-SYN-0017-E5", note: "x" })).status).toBe(403);
});

it("adds the cases once, and never touches them again", async () => {
  const count = async () => (await db.query("SELECT (SELECT count(*) FROM mdt_tasks)::int AS t, (SELECT count(*) FROM mdt_patients)::int AS p, (SELECT count(*) FROM mdt_patient_records)::int AS r"))[0];
  const before = await count();
  await loadMdtDemo(db, new StubEhr());
  expect(await count()).toEqual(before);
});
