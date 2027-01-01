import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { openPglite, type Db, type ReleasePublisher } from "@vtx/governance";
import { addDays, ukDate, ukInstant, type PatientPage, type Queues, type Week, type WeekItem } from "@vtx/mod-01-mdt";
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
/** 20 days on, so the sample bookings are out of the way. */
const day = addDays(ukDate(new Date()), 20), at = (clock: string) => ukInstant(day, clock).toISOString();
let who: Record<string, string>;
const visit = (o: object) => ({ type: "VISIT", patientRef: "SYN-0019", pathway: "neurorehab", what: "Home exercises", memberId: who["M. Clarke"], startsAt: at("10:00"), minutes: 60, place: "HOME", kit: [], taskId: null, ...o });
const find = async (id: string, from = day) => (await (await as("u-osei")).get<Week>(`/week?from=${from}`)).body.items.find((i) => i.id === id) as WeekItem;
/** As if the day of the booking had come. */
const today = async (id: string) => {
  await db.query("ALTER TABLE mdt_booking_events DISABLE TRIGGER mdt_booking_events_keep");
  await db.query("UPDATE mdt_booking_events SET event = jsonb_set(event, '{startsAt}', to_jsonb($2::text)) WHERE booking_id=$1", [id, new Date().toISOString()]);
  await db.query("ALTER TABLE mdt_booking_events ENABLE TRIGGER mdt_booking_events_keep");
};
beforeAll(async () => {
  db = await openPglite();
  app = await buildApp({ releasedRulesDir: fileURLToPath(new URL("../../../rules/released", import.meta.url)), db, publisher: {} as ReleasePublisher, rp: { rpId: "localhost", origin: "http://localhost:5173" }, devSignIn: true });
  await loadMdtDemo(db, new StubEhr());
  who = Object.fromEntries((await (await as("u-osei")).get<Week>("/week")).body.people.map((p) => [p.name, p.memberId]));
}, 60_000);
afterAll(async () => { await app.close(); await db.close(); });

it("gives away the person, the patient, the room and the equipment only once", async () => {
  const lead = await as("u-osei"), book = async (o: object) => { const r = await lead.post("/bookings", visit(o)); return r.status === 200 ? "ok" : r.body.error; };
  expect(await book({ place: "ROOM", kit: ["RECOVERIX", "MOUTHLAB"] })).toBe("ok");
  expect(await book({ patientRef: "SYN-0021", startsAt: at("10:59") })).toBe("PERSON_BUSY");
  expect(await book({ memberId: who["J. Patel RN"], startsAt: at("10:30") })).toBe("PATIENT_BUSY");
  const nurse = { memberId: who["J. Patel RN"], patientRef: "SYN-0021", startsAt: at("10:30") };
  expect(await book({ ...nurse, place: "ROOM" })).toBe("ROOM_TAKEN");
  expect(await book({ ...nurse, kit: ["RECOVERIX"] })).toBe("KIT_TAKEN");
  expect(await book({ ...nurse, kit: ["MOUTHLAB"] })).toBe("ok"); // there are two
  expect(await book({ patientRef: "SYN-0021", startsAt: at("11:30") })).toBe("ok");
  expect(await book({ startsAt: at("11:00"), minutes: 30 })).toBe("ok"); // straight after is allowed
});

it("refuses someone who cannot do it, a patient on another pathway, and a time in the past", async () => {
  const lead = await as("u-osei"), why = async (o: object) => (await lead.post("/bookings", visit({ startsAt: at("18:00"), ...o }))).body.error;
  expect(await why({ type: "RECOVERIX", memberId: who["T. Brown"] })).toBe("WRONG_ROLE");
  expect(await why({ patientRef: "SYN-0030" })).toBe("NOT_ON_PATHWAY");
  expect(await why({ startsAt: "2026-01-01T10:00:00.000Z" })).toBe("BAD_DATE");
  expect((await (await as("u-brown")).post("/bookings", visit({}))).status).toBe(403);
});

it("moves and cancels with a reason, and frees the time", async () => {
  const lead = await as("u-osei"), { id } = (await lead.post("/bookings", visit({ startsAt: at("14:00") }))).body;
  expect((await lead.post(`/bookings/${id}/MOVE`, { seen: 1, memberId: who["M. Clarke"], startsAt: at("14:30"), minutes: 30, why: "Later suits him" })).status).toBe(200);
  expect((await lead.post(`/bookings/${id}/CANCEL`, { seen: 1, why: "x" })).body.error).toBe("CHANGED_SINCE_OPENED");
  expect(await find(id)).toMatchObject({ startsAtUtc: at("14:30"), note: "Moved: Later suits him" });
  expect((await lead.post(`/bookings/${id}/CANCEL`, { seen: 2, why: "On holiday" })).status).toBe(200);
  expect((await lead.post("/bookings", visit({ startsAt: at("14:30") }))).status).toBe(200);
});

it("records a session on the day only, and gives the report to the pathway lead", async () => {
  const [lead, tech] = [await as("u-osei"), await as("u-clarke")], { id } = (await lead.post("/bookings", visit({ type: "RECOVERIX", what: "recoveriX, session 1 of 25", startsAt: at("16:00") }))).body;
  const report = { seen: 1, temperature: 36.8, fatigue: 3, systolic: 184, diastolic: 84, confirmed: ["Skin under the FES electrodes checked", "EEG cap fitted, signal check passed"], decision: "PROCEED", minutes: 45, accuracy: 80, note: "" };
  const send = async (o: object = {}) => (await tech.post(`/bookings/${id}/SESSION`, { ...report, ...o })).body;
  expect((await send()).error).toBe("TOO_EARLY");
  await today(id);
  expect((await lead.post(`/bookings/${id}/SESSION`, report)).body.error).toBe("NOT_YOURS");
  expect((await send({ confirmed: [] })).error).toBe("CONFIRM_FIRST");
  expect((await send()).message).toMatch(/second look/); // 184 systolic needs a reason
  expect(await send({ note: "Rested 10 min, then 172/84" })).toEqual({ ok: true });
  expect((await find(id, ukDate(new Date()))).status.text).toBe("✓ Done");
  expect(JSON.stringify((await lead.get<Queues>("/queues")).body)).toContain("Read the session report: recoveriX, session 1 of 25");
});

it("does not start a session while the pathway lead has the decision", async () => {
  const [lead, tech] = [await as("u-osei"), await as("u-clarke")];
  const r = await lead.post("/bookings", visit({ type: "RECOVERIX", patientRef: "SYN-0017", what: "recoveriX, extra session", startsAt: at("18:00") }));
  await today(r.body.id);
  const report = { seen: 1, temperature: 36.8, fatigue: 3, systolic: 134, diastolic: 84, confirmed: ["Skin under the FES electrodes checked", "EEG cap fitted, signal check passed"], decision: "PROCEED", minutes: 45, accuracy: null, note: "" };
  expect((await tech.post(`/bookings/${r.body.id}/SESSION`, report)).body.error).toBe("ON_HOLD");
  expect((await tech.post(`/bookings/${r.body.id}/SESSION`, { ...report, decision: "DEFER", note: "Waiting for Dr Osei" })).status).toBe(200);
});

it("shows visiting staff their own visits only, and lets them open the patient on the day", async () => {
  const [lead, hca] = [await as("u-osei"), await as("u-brown")], patient = "SYN-0024";
  const { id } = (await lead.post("/bookings", visit({ patientRef: patient, memberId: who["T. Brown"], startsAt: at("09:00") }))).body;
  const week = (await hca.get<Week>(`/week?from=${day}`)).body;
  expect(week.items.map((i) => i.id)).toEqual([id]);
  expect([week.people, week.canBook]).toEqual([[], false]);
  expect((await hca.get(`/patients/${patient}`)).status).toBe(403);
  await today(id);
  expect((await hca.get<PatientPage>(`/patients/${patient}`)).body).toMatchObject({ limited: true, record: null });
  expect((await hca.post(`/bookings/${id}/DONE`, { seen: 1, note: "Seen, all well" })).status).toBe(200);
  expect((await hca.get(`/patients/${patient}`)).status).toBe(403);
});

it("gives a task a time once, and finishes both together", async () => {
  const lead = await as("u-osei"), nurse = await as("u-reid"), task = (await lead.get<Week>("/week")).body.unbooked.find((t) => t.owner === "A. Reid RN")!;
  const b = visit({ taskId: task.taskId, startsAt: at("12:00"), memberId: who["M. Clarke"] }), { id } = (await lead.post("/bookings", b)).body;
  expect(await find(id)).toMatchObject({ person: "A. Reid RN", patientRef: task.patientRef, status: { text: "! After the due time" } });
  expect((await lead.post("/bookings", b)).body.error).toBe("BOOKED");
  await today(id);
  expect((await nurse.post(`/bookings/${id}/DONE`, { seen: 1, note: "134/80" })).status).toBe(200);
  expect(await db.query("SELECT status, closing_note FROM mdt_tasks WHERE task_id=$1", [task.taskId])).toEqual([{ status: "DONE", closing_note: "134/80" }]);
});

it("loads the prototype's week without a clash", async () => {
  const from = addDays(ukDate(new Date()), 1), items = [from, addDays(from, 7)].map(async (f) => (await (await as("u-clarke")).get<Week>(`/week?from=${f}`)).body.items);
  const mine = (await Promise.all(items)).flat().filter((i) => i.mine);
  expect(mine.filter((i) => i.source === "BOOKING").map((i) => `${i.name} ${i.what}`)).toEqual(expect.arrayContaining(["Joan R. recoveriX, session 7 of 25", "Daniel O. recoveriX, session 1 of 25", "Joan R. recoveriX, session 9 of 25"]));
  expect(mine.filter((i) => i.clash)).toEqual([]);
});
