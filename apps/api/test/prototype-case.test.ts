import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { openPglite, type Db, type ReleasePublisher } from "@vtx/governance";
import { CONFIRM, createTask, REHAB_CONFIRM, stopRehab, walkStep, walkTotals, type Walk, type Caseload, type PatientPage, type PatientRow } from "@vtx/mod-01-mdt";
import { buildApp } from "../src/app.js";
import { DEV_STAFF } from "../src/auth.js";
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
}, 60_000);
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
  expect(p.tasks.filter((t) => t.episodeRef === `${E3}-PLAN`).map((t) => t.ownerName).sort()).toEqual(["A. Reid RN", "Dr K. Rao", "Dr K. Rao"]);
  expect(p.tasks.find((t) => t.episodeRef === `${E3}-REHAB`)).toMatchObject({ ownerName: "Dr L. Osei", loopStep: "REHAB_DECIDE" });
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

it("hands open work to the night nurse with a note for each item, all or nothing", async () => {
  const day = await as("u-okafor"), night = await as("u-night");
  const mine = async (c: typeof day) => (await c.get<{ me: { memberId: string }; mine: { taskId: string; notes: { kind: string; text: string }[]; status: string }[] }>("/api/v1/mdt/queues")).body;
  const before = (await mine(day)).mine, to = (await mine(night)).me.memberId;
  expect(before.length).toBeGreaterThan(1);
  const over = (items: object[], who = day) => who.post("/api/v1/mdt/handover", { to, items });
  const notes = before.map((t) => ({ taskId: t.taskId, note: "Called twice. Try again at 21:00." }));
  expect((await over(notes)).body.error).toBe("OFF_DUTY");
  expect((await night.post(`/api/v1/mdt/team/${to}/duty`, { until: inHours(8) })).status).toBe(200);
  expect((await over([notes[0]!, { ...notes[1]!, note: " " }])).status).toBe(400);
  expect((await mine(day)).mine).toHaveLength(before.length);
  expect((await over(notes, await as("u-rao"))).status).toBe(403);
  expect((await over(notes, await as("u-brown"))).status).toBe(403);
  expect((await over(notes)).status).toBe(200);
  expect((await mine(day)).mine).toEqual([]);
  const got = (await mine(night)).mine;
  expect(got).toHaveLength(before.length);
  expect(got[0]).toMatchObject({ status: "OFFERED", notes: [{ kind: "HANDOVER", text: "Called twice. Try again at 21:00." }] });
});

it.each<[Walk, string, string, number, number]>([["PAUSED", "DDDDDDDD", "HOME", 11, 7], ["MODIFIED", "DDDDDDDD", "HOME", 13, 7], ["WARD", "DDDDDDDD", "WARD", 16, 7], ["HOSPITAL", "DDDDSSSD", "HOSPITAL", 7, 3], ["DISMISSED", "DD", "DISMISSED", 1, 1]])("walks through %s, each step as the person who holds it", async (walk, done, outcome, steps, people) => {
  const nurse = await as("u-okafor");
  // An example that is still open is ended first, and kept.
  expect((await nurse.post("/api/v1/dev/repeat-signal", { restart: true })).status).toBe(200);
  const first = (await nurse.get<PatientPage>(ARTHUR)).body.loop!.episodeRef;
  expect((await nurse.post("/api/v1/dev/repeat-signal", { restart: true })).status).toBe(200);
  let p = (await nurse.get<PatientPage>(ARTHUR)).body, who = nurse;
  expect(p.loop!.episodeRef).not.toBe(first);
  expect(JSON.stringify(p.custody.find((c) => c.episodeRef === first)!.outcome)).toContain("started again");
  expect((await db.query("SELECT 1 FROM mdt_tasks WHERE episode_ref=$1 AND status NOT IN ('DONE','CANCELLED')", [first])).length).toBe(0);
  for (let n = 1; ; n++) {
    const s = walkStep(p.loop!, walk, p.card, new Date(), p.stay);
    if (!s) break;
    if (s.on === "ward") {
      who = await as(s.kind === "ACCEPT_BACK" ? "u-jpatel" : "u-rao");
      expect([s.n, s.of]).toEqual([n, steps]);
      expect((await who.post(s.kind === "REVIEW" ? `${ARTHUR}/ward/REVIEW` : s.kind === "STEP_DOWN" ? `${ARTHUR}/step-down` : `${ARTHUR}/accept-back`, s.kind === "REVIEW" ? { seen: p.stay!.seen, ...s.body } : s.kind === "STEP_DOWN" ? s.body : undefined)).status).toBe(200);
      p = (await who.get<PatientPage>(ARTHUR)).body;
      continue;
    }
    const on = s.on === "rehab" ? p.loop!.rehab! : p.loop!;
    expect([s.n, s.of, on.holder!.mine]).toEqual([n, steps, true]);
    const r = await who.post(`${ARTHUR}/${s.on}/${s.kind}`, { episodeRef: on.episodeRef, seen: on.seen, ...s.body });
    expect([r.status, r.body.error]).toEqual([200, undefined]);
    p = (await nurse.get<PatientPage>(ARTHUR)).body;
    const next = r.body.next?.demoUserId ?? p.loop!.rehab?.holder?.demoUserId;
    if (next) who = await as(next);
    p = (await who.get<PatientPage>(ARTHUR)).body;
  }
  expect(ring(p).startsWith(done)).toBe(true);
  expect([p.loop!.phase, p.loop!.outcome]).toEqual(["CLOSED", outcome]);
  expect(walkTotals(p.loop!)).toMatchObject({ steps: walk === "WARD" ? steps - 5 : steps, people });
  expect(p.stay).toBeNull();
}, 30_000);

it("lists every prototype pathway and service with its own columns, and the signed rules", async () => {
  const { body: c } = await (await as("u-okafor")).get<Caseload & { rules: Record<string, { semanticVersion: string }> }>("/api/v1/mdt/caseload");
  const n = (on: string) => c.rows.filter((r) => r.on === on).length;
  expect(["neurorehab", "cardiovascular", "respiratory", "metabolic-renal", "frailty-falls", "perioperative", "msk", "medicines", "mental-health"].map(n)).toEqual([8, 4, 3, 3, 4, 3, 2, 4, 4]); // Daniel O. joined neurorehabilitation with the recoveriX week
  expect(c.rows.find((r) => r.on === "neurorehab" && r.patientRef === "SYN-0017")!.values[0]).toBe("95 of 135");
  expect(Object.keys(c.rules).sort()).toEqual(["sleep", "virtual-ward"]);
  expect(c.stages.find((s) => s.patientRef === "SYN-0017")).toMatchObject({ stage: "ACTIVE", week: 8 });
  expect((await (await as("u-brown")).get("/api/v1/mdt/caseload")).status).toBe(403);
});

it("passes a patient from the ward back to the pathway, and nobody else can do it", async () => {
  const [gp, patel, mehta] = [await as("u-rao"), await as("u-jpatel"), await as("u-mehta")], JOAN = "/api/v1/mdt/patients/SYN-0007", TOM = "/api/v1/mdt/patients/SYN-0009";
  const stays = async () => (await patel.get<Caseload>("/api/v1/mdt/caseload")).body.stays;
  expect((await stays()).find((s) => s.patientRef === "SYN-0007")).toMatchObject({ ward: "infection", day: 5, days: 7, canAccept: true, steppedDown: { by: "Dr K. Rao" } });
  expect((await mehta.post(`${JOAN}/accept-back`, {})).status).toBe(403);
  // Joan's ward lead has nothing left to do, and Tom has not been stepped down.
  expect((await gp.post(`${JOAN}/step-down`, { note: "x" })).body.error).toBe("NOT_ON_A_WARD");
  expect((await patel.post(`${TOM}/accept-back`, {})).body.error).toBe("NOT_STEPPED_DOWN");
  expect((await patel.post(`${TOM}/step-down`, { note: "x" })).body.error).toBe("WRONG_ROLE");
  expect((await patel.post(`${JOAN}/accept-back`, {})).status).toBe(200);
  expect((await stays()).some((s) => s.patientRef === "SYN-0007")).toBe(false);
  expect((await patel.get<PatientPage>(JOAN)).body.tasks.some((t) => t.title.startsWith("Accept back"))).toBe(false);
  expect((await gp.post(`${TOM}/step-down`, { note: " " })).body.error).toBe("NOTE_NEEDED");
  for (const t of ["mdt_ward_events", "mdt_cycle_stages"]) await expect(db.query(`DELETE FROM ${t}`)).rejects.toThrow();
});

it("puts Arthur on the ward when the plan is accepted, and takes him off when the example starts again", async () => {
  const nurse = await as("u-okafor");
  await nurse.post("/api/v1/dev/repeat-signal", { restart: true });
  let who = nurse, p = (await nurse.get<PatientPage>(ARTHUR)).body;
  expect(p.stay).toBeNull();
  while (p.loop!.phase !== "CLOSED") { const s = walkStep(p.loop!, "WARD", p.card, new Date())!; const r = await who.post(`${ARTHUR}/loop/${s.kind}`, { ...step(p), ...s.body }); expect(r.status).toBe(200); if (r.body.next) who = await as(r.body.next.demoUserId); p = (await who.get<PatientPage>(ARTHUR)).body; }
  expect(p.stay).toMatchObject({ ward: "infection", from: "neurorehab", lead: "Dr K. Rao", day: 1, steppedDown: null });
  expect((await (await as("u-rao")).post(`${ARTHUR}/step-down`, { note: "Course complete, NEWS2 0 for 48 h." })).status).toBe(200);
  expect((await (await as("u-jpatel")).get<PatientPage>(ARTHUR)).body.tasks.find((t) => t.title === "Accept back to the pathway: Neurorehabilitation")).toBeTruthy();
  await nurse.post("/api/v1/dev/repeat-signal", { restart: true });
  p = (await nurse.get<PatientPage>(ARTHUR)).body;
  expect([p.stay, p.tasks.some((t) => t.title.startsWith("Accept back"))]).toEqual([null, false]);
}, 30_000);

it("moves a patient through the 12-week cycle with a reason", async () => {
  const [nurse, patel] = [await as("u-okafor"), await as("u-jpatel")], url = "/api/v1/mdt/patients/SYN-0007/stage", b = { pathway: "neurorehab", stage: "ACTIVE", note: "Mid-point review done." };
  expect((await nurse.post(url, b)).body.error).toBe("WRONG_ROLE");
  expect((await patel.post(url, { ...b, stage: "MID_POINT" })).body.error).toBe("SAME_STAGE");
  expect((await patel.post(url.replace("0007", "0027"), b)).body.error).toBe("NOT_ON_PATHWAY");
  expect((await patel.post(url, b)).status).toBe(200);
  expect((await patel.get<Caseload>("/api/v1/mdt/caseload")).body.stages.find((s) => s.patientRef === "SYN-0007")).toMatchObject({ stage: "ACTIVE", by: "J. Patel RN", note: "Mid-point review done." });
});

/** Starts Arthur's example again and takes the alert to its plan at home, so the rehab lead has to decide. */
async function toRehab() {
  const nurse = await as("u-okafor");
  await nurse.post("/api/v1/dev/repeat-signal", { restart: true });
  let who = nurse, p = (await nurse.get<PatientPage>(ARTHUR)).body;
  while (p.loop!.phase !== "CLOSED") { const s = walkStep(p.loop!, "MODIFIED", p.card, new Date())!; const r = await who.post(`${ARTHUR}/loop/${s.kind}`, { ...step(p), ...s.body }); if (r.body.next) who = await as(r.body.next.demoUserId); p = (await who.get<PatientPage>(ARTHUR)).body; }
}
const rehabSteps = (p: PatientPage) => p.loop!.rehab!.stations.map((x) => x.state[0]).join("");

it("rehab: the lead decides, a pause is checked daily, and the lead decides again when the criteria are met", async () => {
  await toRehab();
  const [nurse, lead, tech] = [await as("u-okafor"), await as("u-osei"), await as("u-clarke")];
  const view = async (who = nurse) => (await who.get<PatientPage>(ARTHUR)).body;
  const act = async (who: typeof nurse, kind: string, body: object) => { const v = (await view()).loop!.rehab!; const r = await who.post(`${ARTHUR}/rehab/${kind}`, { episodeRef: v.episodeRef, seen: v.seen, ...body }); return r.body.error ?? r.status; };
  let p = await view(lead);
  expect([rehabSteps(p), p.loop!.rehab!.phase, p.loop!.rehab!.canAct, p.loop!.gate!.state]).toEqual(["DNTTT", "DECIDE", true, "On hold"]);
  expect((await view()).loop!.rehab!.canAct).toBe(false);
  expect(await act(nurse, "DECIDE", { decision: "GO", note: "x" })).toBe("WRONG_ROLE");
  expect(await act(lead, "DECIDE", { decision: "PAUSE", note: " " })).toBe("NOTE_NEEDED");
  expect(await act(lead, "REPORT", { minutes: 30, accuracy: 82, note: "" })).toBe("WRONG_STEP");
  expect(await act(lead, "DECIDE", { decision: "PAUSE", note: "Fever today" })).toBe(200);
  expect(await act(tech, "CONFIRM", { confirmed: ["Patient and carer told"], note: "" })).toBe("CONFIRM_FIRST");
  expect(await act(tech, "CONFIRM", { confirmed: [...REHAB_CONFIRM.CONFIRM.PAUSE], note: "" })).toBe(200);
  p = await view(tech);
  expect([rehabSteps(p), p.loop!.rehab!.phase, p.loop!.gate]).toMatchObject(["DDDNT", "RESTART", { state: "Decided" }]);
  const all = p.loop!.rehab!.setup.criteria;
  expect(await act(tech, "RESTART", { met: all.slice(0, 2), note: "" })).toBe(200);
  expect((await view()).loop!.rehab!).toMatchObject({ phase: "RESTART", holder: { name: "M. Clarke" } });
  expect(await act(tech, "RESTART", { met: all, note: "" })).toBe(200);
  expect((await view()).loop!.rehab!).toMatchObject({ phase: "DECIDE", holder: { name: "Dr L. Osei" } });

  // Modified: a full session is refused, a worrying reading needs a reason, and a deferral goes back to the lead.
  expect(await act(lead, "DECIDE", { decision: "MODIFY", note: "Light only" })).toBe(200);
  expect(await act(tech, "CONFIRM", { confirmed: [...REHAB_CONFIRM.CONFIRM.MODIFY], note: "" })).toBe(200);
  const ready = { temperature: 37.4, fatigue: 5, systolic: 132, diastolic: 78, confirmed: [...REHAB_CONFIRM.READINESS], note: "" };
  expect(await act(tech, "READINESS", { ...ready, decision: "PROCEED" })).toBe("LEAD_SAID_MODIFY");
  expect(await act(tech, "READINESS", { ...ready, temperature: 380, decision: "MODIFY" })).toBe("READINGS");
  expect(await act(tech, "READINESS", { ...ready, temperature: 38.2, decision: "MODIFY" })).toBe("NOTE_NEEDED");
  expect(await act(tech, "READINESS", { ...ready, temperature: 38.2, confirmed: [], decision: "DEFER", note: "Hot again" })).toBe(200);
  p = await view();
  expect(p.loop!.rehab!.phase).toBe("CLOSED");
  expect(p.tasks.find((t) => t.title.startsWith("Session deferred"))).toMatchObject({ ownerName: "Dr L. Osei", loopStep: null });
  await expect(db.query("DELETE FROM mdt_rehab_events")).rejects.toThrow();
  expect(JSON.stringify(await db.query("SELECT entry FROM audit_log WHERE entry->>'type'='REHAB_LOOP_STEP'"))).not.toContain("Hot again");
}, 30_000);

it("goes from Urgent back to Review only with evidence, a doctor's signature while he still scores, and a recheck", async () => {
  const [nurse, gp, hca] = [await as("u-okafor"), await as("u-rao"), await as("u-brown")];
  await nurse.post("/api/v1/dev/repeat-signal", { restart: true });
  const page = async (who = nurse) => (await who.get<PatientPage>(ARTHUR)).body;
  const act = async (who: typeof nurse, kind: string, body: object) => { const r = await who.post(`${ARTHUR}/loop/${kind}`, { ...step(await page()), ...body }); return r.body.error ?? r.status; };
  const ex = (await page()).loop!.signal.example!, well = { ...ex.vitals, rr: 18, pulse: 84, temperature: 37.2, spo2: 97 };
  const level = async () => { const p = await page(); return [p.loop!.urgent, p.tasks.find((t) => t.episodeRef === p.loop!.episodeRef)?.priority]; };
  expect(await act(nurse, "CALM", { reason: "DEVICE", note: "x" })).toBe("WRONG_STEP");
  await act(nurse, "DECIDE", { decision: "URGENT", reason: null, note: "" });
  expect(await level()).toEqual([true, "URGENT"]);
  // Before the visit there is no reading to rely on. A device fault needs its evidence, and then only a recheck.
  expect(await act(nurse, "CALM", { reason: "REPEAT", note: "" })).toBe("CHECK_FIRST");
  expect(await act(nurse, "CALM", { reason: "DEVICE", note: "" })).toBe("NOTE_NEEDED");
  expect(await act(gp, "CALM", { reason: "DEVICE", note: "x" })).toBe("WRONG_ROLE");
  expect(await act(nurse, "CALM", { reason: "DEVICE", note: "Sheet had slipped" })).toBe(200);
  expect(await level()).toEqual([false, "ROUTINE"]);
  expect(await act(nurse, "RECHECK", { vitals: ex.vitals, note: "" })).toBe(200);
  expect(await level()).toEqual([true, "URGENT"]);

  const t = (await page()).loop!.people.find((x) => x.name === "T. Brown")!.memberId;
  await act(nurse, "ASSIGN_CHECK", { memberId: t, dueAt: inHours(1), devices: ["MOUTHLAB"], note: "" });
  await act(hca, "CHECK", { vitals: ex.vitals, deviceResults: {}, confirmed: [...CONFIRM.CHECK], note: "" });
  expect(await act(nurse, "CALM", { reason: "REPEAT", note: "" })).toBe(200);
  expect((await page()).loop).toMatchObject({ urgent: true, calm: { step: "COSIGN", holder: "Dr K. Rao", canAct: false } });
  expect(await act(nurse, "COSIGN", { agree: true, note: "" })).toBe("SAME_PERSON");
  expect(await act(nurse, "NO_ACTION", { note: "Fine" })).toBe("RECHECK_FIRST");
  expect((await page(gp)).loop!.calm!.canAct).toBe(true);
  expect(await act(gp, "COSIGN", { agree: false, note: "" })).toBe("NOTE_NEEDED");
  expect(await act(gp, "COSIGN", { agree: true, note: "" })).toBe(200);
  expect((await page()).loop).toMatchObject({ urgent: false, calm: { step: "RECHECK", canAct: true } });
  expect(await act(nurse, "RECHECK", { vitals: well, note: "" })).toBe(200);
  expect((await page()).loop).toMatchObject({ urgent: false, calm: null, phase: "DECIDE_BLOODS" });

  // 999 takes away what was waiting.
  await act(nurse, "RED_FLAG", { note: "New confusion" });
  expect(await act(nurse, "CALM", { reason: "DEVICE", note: "x" })).toBe("WRONG_STEP");
  expect(await db.query("SELECT 1 FROM mdt_tasks WHERE episode_ref LIKE '%-CALM' AND status NOT IN ('DONE','CANCELLED')")).toEqual([]);
}, 30_000);

it("turns the plain rehab task of a demo saved before S21 into the rehab decision", async () => {
  await toRehab();
  const nurse = await as("u-okafor"), ref = (await nurse.get<PatientPage>(ARTHUR)).body.loop!.episodeRef;
  await db.tx(async (q) => {
    await stopRehab(q, { system: "Test" }, "verada-clinics-ltd", "SYN-0017", new Date());
    await createTask(q, DEV_STAFF.find((u) => u.userId === "u-coord")!, "verada-clinics-ltd", { patientRef: "SYN-0017", episodeRef: `${ref}-PLAN`, title: "recoveriX and PT: pause, change or continue?", role: "PATHWAY_LEAD", pathway: "neurorehab", priority: "ROUTINE", dueAt: inHours(2) }, new Date());
  });
  await db.query("ALTER TABLE mdt_rehab_events DISABLE TRIGGER USER");
  await db.query("DELETE FROM mdt_rehab_events WHERE episode_ref=$1", [`${ref}-REHAB`]);
  await db.query("ALTER TABLE mdt_rehab_events ENABLE TRIGGER USER");
  await loadMdtDemo(db, new StubEhr());
  const p = (await nurse.get<PatientPage>(ARTHUR)).body;
  expect(p.loop!.rehab).toMatchObject({ phase: "DECIDE", holder: { name: "Dr L. Osei" } });
  expect(p.tasks.some((t) => t.title.startsWith("recoveriX and PT"))).toBe(false);
}, 30_000);

it("keeps Margaret's own plan under her ward doctor, however often the example is loaded", async () => {
  await loadMdtDemo(db, new StubEhr());
  const { plans } = (await (await as("u-rao")).get<PatientPage>("/api/v1/mdt/patients/SYN-0006")).body;
  expect(plans.map((s) => [s.plan.version, s.status, s.plan.setBy.name])).toEqual([[1, "ACTIVE", "Dr K. Rao"]]);
});
