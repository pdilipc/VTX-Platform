import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { openPglite, permissionsOf, type ReleasePublisher } from "@vtx/governance";
import { listMembers } from "@vtx/mod-01-mdt";
import { DEMO_ROLES } from "../../portal/src/signin/roles.js";
import { forEditor, fromEditor } from "../../portal/src/pathways/output-ids.js";
import { buildApp } from "../src/app.js";
import { DEV_STAFF } from "../src/auth.js";
import { StubEhr } from "../src/ehr-stub.js";
import { loadMdtDemo } from "../src/mdt-demo.js";

const ORG = "verada-clinics-ltd";

it("gives every ready role one account with the same name, and no account to the others", () => {
  for (const r of DEMO_ROLES) {
    if (r.state !== "READY") { expect(r.userId, r.role).toBeUndefined(); continue; }
    const user = DEV_STAFF.find((s) => s.userId === r.userId);
    expect(user?.name, r.role).toBe(r.name);
    expect(permissionsOf(user!).length, r.role).toBeGreaterThan(0);
  }
  for (const id of ["u-brown", "u-reid"]) expect(permissionsOf(DEV_STAFF.find((s) => s.userId === id)!), id).toEqual(["task:own"]);
  for (const key of ["userId", "registration"] as const) expect(new Set(DEV_STAFF.map((s) => s[key])).size).toBe(DEV_STAFF.length);
  const emails = DEMO_ROLES.flatMap((r) => r.email ?? []);
  expect(new Set(emails).size).toBe(emails.length);
});

it("lets every clinic role read the pathways, and nobody from another organisation", async () => {
  const outsider = { userId: "u-else", name: "Other Nurse", registration: "OTHER-2", jobTitle: "Nurse", orgIds: ["verada-health-cic"], roles: ["MDT_CLINICIAN" as const] };
  const app = await buildApp({
    releasedRulesDir: fileURLToPath(new URL("../../../rules/released", import.meta.url)), db: await openPglite(), publisher: {} as ReleasePublisher,
    rp: { rpId: "localhost", origin: "http://localhost:5173" }, devSignIn: true, staff: [...DEV_STAFF, outsider],
  });
  for (const u of [...DEV_STAFF, outsider].filter((u) => permissionsOf(u).includes("rule:read"))) {
    const r = await app.inject({ method: "POST", url: "/api/v1/auth/dev-sign-in", payload: { userId: u.userId } });
    const sees = u !== outsider;
    expect(r.json().readsPathways, u.userId).toBe(sees);
    const cookies = { vtx_session: r.cookies[0]!.value };
    expect((await app.inject({ url: "/api/v1/authored-pathways", cookies })).statusCode, u.userId).toBe(sees ? 200 : 404);
    expect((await app.inject({ url: "/api/v1/check-ins/virtual-ward", cookies })).statusCode, u.userId).toBe(sees ? 200 : 404);
    if (!sees) expect((await app.inject({ url: "/api/v1/pathways", cookies })).json()).toEqual([]);
  }
  await app.close();
}, 30_000);

it("hides dots in result column ids from the rule editor, and puts them back", () => {
  const table = { hitPolicy: "first", inputs: [{ id: "in-patient.age" }], outputs: [{ id: "out-triage.redFlag", field: "triage.redFlag" }, { id: "out-tier", field: "tier" }], rules: [{ _id: "r.1", "in-patient.age": "< 16", "out-triage.redFlag": "true", "out-tier": "1" }] };
  const shown = forEditor(table);
  expect(shown.outputs.every((o) => !o.id.includes("."))).toBe(true);
  expect(Object.values(shown.rules[0]!)).toEqual(Object.values(table.rules[0]!));
  expect(fromEditor(shown)).toEqual(table);
});

it("adds the new people to a demo team saved by an earlier version, once, without adding work again", async () => {
  const db = await openPglite();
  const app = await buildApp({
    releasedRulesDir: fileURLToPath(new URL("../../../rules/released", import.meta.url)), db, publisher: {} as ReleasePublisher,
    rp: { rpId: "localhost", origin: "http://localhost:5173" }, devSignIn: true,
  });
  const ehr = new StubEhr();
  await loadMdtDemo(db, ehr);
  const full = (await listMembers(db, ORG)).length;
  const tasks = async () => (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM mdt_tasks"))[0]!.n;
  const before = await tasks();
  // As if these two had never been added. Their old entries stay, because tasks are never deleted.
  await db.query("UPDATE mdt_members SET user_id = NULL, regulator = NULL, reg_number = NULL WHERE user_id IN ('u-mensah', 'u-hughes')");
  await loadMdtDemo(db, ehr);
  await loadMdtDemo(db, ehr);
  const after = await listMembers(db, ORG);
  expect(after.length).toBe(full + 2);
  expect(after.filter((m) => m.userId === "u-mensah").length).toBe(1);
  expect(await tasks()).toBe(before);
  await app.close();
  await db.close();
}, 30_000);
