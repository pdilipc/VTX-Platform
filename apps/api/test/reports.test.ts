import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { openPglite, type Db, type ReleasePublisher } from "@vtx/governance";
import { PROTOCOL_IDS, PROTOCOLS, recordsOf, type PatientPage, type Reports } from "@vtx/mod-01-mdt";
import { buildApp } from "../src/app.js";
import { loadDemoChecks } from "../src/demo-records.js";
import { StubEhr } from "../src/ehr-stub.js";
import { loadMdtDemo } from "../src/mdt-demo.js";

const M = "/api/v1/mdt", ORG = "verada-clinics-ltd";
let app: Awaited<ReturnType<typeof buildApp>>, db: Db;
const as = async (userId: string) => {
  const r = await app.inject({ method: "POST", url: "/api/v1/auth/dev-sign-in", payload: { userId } });
  const cookies = { vtx_session: r.cookies[0]!.value };
  return {
    get: async <T>(url: string) => { const x = await app.inject({ url: M + url, cookies }); return { status: x.statusCode, body: x.json() as T }; },
    post: async (url: string, payload?: object) => { const x = await app.inject({ method: "POST", url: M + url, cookies, payload }); return { status: x.statusCode, body: x.json() as Record<string, any> }; },
  };
};
const reports = async (userId = "u-okafor", days = 7) => (await (await as(userId)).get<Reports>(`/reports?days=${days}`)).body;
const stat = (r: Reports, id: string, label: string) => r.reports.find((x) => x.id === id)!.stats.find((s) => s.label === label)?.value;
beforeAll(async () => {
  db = await openPglite();
  app = await buildApp({ releasedRulesDir: fileURLToPath(new URL("../../../rules/released", import.meta.url)), db, publisher: {} as ReleasePublisher, rp: { rpId: "localhost", origin: "http://localhost:5173" }, devSignIn: true });
  await loadMdtDemo(db, new StubEhr());
}, 60_000);
afterAll(async () => { await app.close(); await db.close(); });

it("counts an alert once, and what the nurse did with it", async () => {
  const before = await reports(), n = Number(stat(before, "alerts", "Alerts raised"));
  expect(n).toBeGreaterThan(0);
  expect(before.byTime.reduce((a, b) => a + b, 0)).toBe(n);
  const nurse = await as("u-okafor"), page = (await nurse.get<PatientPage>("/patients/SYN-0017")).body;
  const sent = await nurse.post("/patients/SYN-0017/loop/DECIDE", { episodeRef: page.loop!.episodeRef, seen: page.loop!.seen, decision: "DISMISS", reason: "ARTEFACT", note: "" });
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  const after = await reports();
  expect(stat(after, "alerts", "Alerts raised")).toBe(String(n));
  expect(stat(after, "alerts", "Answered")).toBe(`1 of ${n}`);
  expect(stat(after, "alerts", "Half answered within")).toBe("under 1 min");
  expect(stat(after, "alerts", "Acted on, not dismissed")).toBe("0 of 1");
  expect(stat(after, "alerts", "Why dismissed")).toBe("Signal artefact or sensor out of place (1)");
  expect(stat(after, "wards", "On a ward now")).toBe("6");
});

it("says there is no data instead of showing a made-up figure, and names nobody", async () => {
  const r = await reports();
  for (const id of ["monitoring", "missed", "completeness", "mood", "outcomes"]) expect(r.reports.find((x) => x.id === id)).toMatchObject({ stats: [], none: expect.stringMatching(/./) });
  const names = (await db.query<{ name: string }>("SELECT card->>'name' AS name FROM mdt_patients UNION SELECT name FROM mdt_members")).map((x) => x.name);
  for (const name of names) expect(JSON.stringify(r)).not.toContain(name);
});

it("is open to the care team and the safety officer, and to nobody else", async () => {
  expect((await reports("u-grant")).byTime).toEqual((await reports()).byTime);
  for (const u of ["u-brown", "u-reid"]) expect((await (await as(u)).get("/reports")).status).toBe(403);
  expect((await (await as("u-okafor")).get("/reports?days=5")).status).toBe(400);
});

it("gives every check on a patient its standard, and adds the checks once to an older demo", async () => {
  const r = (await recordsOf(db, ORG, "SYN-0017")).get("SYN-0017")!;
  for (const id of PROTOCOL_IDS) for (const c of r.checks?.[id] ?? []) expect(PROTOCOLS[id].rows.map((x) => x.area)).toContain(c.area);
  const versions = async () => (await db.query("SELECT 1 AS x FROM mdt_patient_records WHERE patient_ref='SYN-0017'")).length, n = await versions();
  await loadDemoChecks(db, { userId: "x", name: "x", registration: "x", jobTitle: "x", orgIds: [ORG], roles: ["MDT_COORDINATOR"] }, ORG, new Date());
  expect(await versions()).toBe(n);
});
