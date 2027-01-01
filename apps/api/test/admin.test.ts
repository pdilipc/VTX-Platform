import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { openPglite, type Db, type ReleasePublisher } from "@vtx/governance";
import { checkMessage, CONNECTION_IDS, KIND_IDS, typeOf, type Access, type Connections } from "@vtx/mod-01-mdt";
import { buildApp } from "../src/app.js";
import { StubEhr } from "../src/ehr-stub.js";
import { loadMdtDemo } from "../src/mdt-demo.js";

const C = "/api/v1/admin/connections";
let app: Awaited<ReturnType<typeof buildApp>>, db: Db;
const as = async (userId: string) => {
  const r = await app.inject({ method: "POST", url: "/api/v1/auth/dev-sign-in", payload: { userId } });
  const cookies = { vtx_session: r.cookies[0]!.value };
  return {
    get: async <T>(url: string) => { const x = await app.inject({ url, cookies }); return { status: x.statusCode, body: x.json() as T }; },
    post: async (url: string, payload: object) => { const x = await app.inject({ method: "POST", url, cookies, payload }); return { status: x.statusCode, body: x.json() as Record<string, any> }; },
  };
};
const settings = { supplier: "Sample supplier", contact: "Service desk", product: "Sample 1.0", purpose: "Overnight readings", certificate: "To be confirmed", dataProtection: "DPIA-SAMPLE" };

beforeAll(async () => {
  db = await openPglite();
  app = await buildApp({ releasedRulesDir: fileURLToPath(new URL("../../../rules/released", import.meta.url)), db, publisher: {} as ReleasePublisher, rp: { rpId: "localhost", origin: "http://localhost:5173" }, devSignIn: true });
  await loadMdtDemo(db, new StubEhr());
}, 60_000);
afterAll(async () => { await app.close(); await db.close(); });

it("keeps administration away from clinical colleagues, and clinical screens away from the administrator", async () => {
  const [admin, cso, nurse, doctor] = [await as("u-hale"), await as("u-grant"), await as("u-okafor"), await as("u-osei")];
  for (const p of [nurse, doctor]) for (const url of [C, "/api/v1/admin/access"]) expect((await p.get(url)).status).toBe(403);
  expect((await nurse.post(`${C}/dozee/TRIED`, { seen: 1 })).status).toBe(403);
  expect((await cso.get("/api/v1/admin/access")).status).toBe(403);
  for (const url of ["hub", "patients", "meetings"]) expect((await admin.get(`/api/v1/mdt/${url}`)).status).toBe(403);
  const people = (await admin.get<Access[]>("/api/v1/admin/access")).body;
  expect(people.find((p) => p.name === "K. Hale")!.lastSignInUtc).toBeTruthy();
  expect(people.some((p) => p.lastSignInUtc === null)).toBe(true);
});

it("starts with the prototype's device numbers and refuses a count that cannot be right", async () => {
  const admin = await as("u-hale"), read = async () => (await admin.get<Connections>(C)).body.connections;
  const d = (await read()).filter((c) => c.stock);
  expect(d.map((c) => [c.id, c.stock!.assigned, c.stock!.inStock, c.stock!.offline])).toEqual([["dozee", 38, 6, 2], ["libre", 14, 10, 1], ["bp-cuff", 29, 12, 0], ["airview", 9, 0, 0]]);
  expect((await admin.post(`${C}/airview/STOCK`, { seen: 1, stock: { assigned: 2, inStock: 0, offline: 3 } })).body.error).toBe("COUNT");
  expect((await admin.post(`${C}/synphne/STOCK`, { seen: 0, stock: { assigned: 2, inStock: 0, offline: 0 } })).body.error).toBe("NO_STOCK");
  expect((await admin.post(`${C}/airview/STOCK`, { seen: 1, stock: { assigned: 10, inStock: 1, offline: 0 } })).status).toBe(200);
  expect((await read()).find((c) => c.id === "airview")!.countedBy!.name).toBe("K. Hale");
});

it("goes live only on paper: details, samples, safety officer. New details start again", async () => {
  const [admin, cso] = [await as("u-hale"), await as("u-grant")], read = async () => (await admin.get<Connections>(C)).body.connections.find((c) => c.id === "dozee")!;
  const go = async (who: typeof admin, kind: string, body: object = {}) => who.post(`${C}/dozee/${kind}`, { seen: (await read()).seen, ...body });
  expect((await go(admin, "TRIED")).body.error).toBe("WRONG_STEP");
  expect((await go(admin, "SETTINGS", { settings: { ...settings, certificate: " " } })).status).toBe(400);
  expect((await go(admin, "SETTINGS", { settings })).status).toBe(200);
  expect((await go(admin, "SENT")).body.error).toBe("WRONG_STEP");
  await go(admin, "TRIED"); await go(admin, "SENT");
  expect((await go(admin, "APPROVED", { note: "x" })).status).toBe(403);
  expect((await cso.post(`${C}/dozee/APPROVED`, { seen: 0, note: "x" })).body.error).toBe("CHANGED_SINCE_OPENED");
  expect((await go(cso, "APPROVED", { note: "Checked units and times." })).status).toBe(200);
  expect(await read()).toMatchObject({ status: "APPROVED", stock: { assigned: 38 }, answer: { by: "L. Grant" } });
  await go(admin, "SETTINGS", { settings });
  expect(await read()).toMatchObject({ status: "SET_UP", answer: null, tried: null });
  await expect(db.query("DELETE FROM mdt_connection_events")).rejects.toThrow();
});

it("accepts every good sample, holds every faulty one, and never corrects a value", () => {
  const now = new Date("2027-01-01T12:00:00Z"), known = (r: string) => r === "SYN-0017";
  for (const id of CONNECTION_IDS) {
    const t = typeOf(id), at = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();
    expect(checkMessage(t, { ...t.good, atUtc: at(t.good.minutesAgo) }, known, now), id).toMatchObject({ held: [] });
    expect(checkMessage(t, { ...t.faulty, atUtc: at(t.faulty.minutesAgo) }, known, now).held.length, id).toBeGreaterThan(0);
  }
  expect(new Set(CONNECTION_IDS.map((id) => typeOf(id).kind)).size).toBe(KIND_IDS.length);
  const dozee = typeOf("dozee"), send = (m: object) => checkMessage(dozee, { patientRef: "SYN-0017", atUtc: now.toISOString(), items: [{ name: "rr", value: 17, unit: "/min" }], ...m }, known, now);
  expect(send({ atUtc: "2026-12-30T12:00:00Z" }).held[0]!.why).toBe("More than a day old");
  expect(send({ atUtc: "nonsense" }).taken).toEqual([]);
  expect(send({ items: [] }).held).toHaveLength(1);
  expect(send({ items: [{ name: "constructor", value: 1 }, { name: "rr", value: "17", unit: "/min" }] }).taken).toEqual([]);
});
