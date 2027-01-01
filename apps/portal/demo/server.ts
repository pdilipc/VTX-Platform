/**
 * The VTX API, run inside the page for the hosted demo. The routes, checks, rules engine and SQL are the real ones.
 * Every record stays in the visitor's own browser. Nothing is sent anywhere, and all patients and staff are made up.
 */
import type { Db, ReleasePublisher } from "@vtx/governance";
import { openPglite } from "@vtx/governance";
import { addMember, confirmationsFor, listMembers, recordCheck, setDuty, sweepQueues } from "@vtx/mod-01-mdt";
import { buildApp } from "../../api/src/app";
import { DEV_STAFF } from "../../api/src/auth";
import { loadExamplePathways } from "../../api/src/authored-routes";
import { loadDemoData } from "../../api/src/demo-data";
import { StubEhr } from "../../api/src/ehr-stub";
import { loadMdtDemo, repeatDemoSignal } from "../../api/src/mdt-demo";

/** Change the number when the tables change, so nobody's browser opens an old layout. */
const STORE = "vtx-demo-1";
const WHO = "vtx-demo-who";
/** Sees every menu entry. A first-time visitor starts at the sign-in screen and finds this account under "Older test accounts". */
const EVERYONE = { userId: "u-demo", name: "Demo user", registration: "GMC-0000009", jobTitle: "Can open every screen", orgIds: ["verada-clinics-ltd", "verada-health-ltd"], roles: ["PATHWAY_AUTHOR", "CSO_APPROVER", "MDT_COORDINATOR", "MDT_CLINICIAN"] } as (typeof DEV_STAFF)[number];

/** Puts the demo user in the team, and starts a new shift for the same people each time the page opens. */
async function joinTeam(db: Db) {
  const ORG = "verada-clinics-ltd", now = new Date(), day = 24 * 3_600_000;
  const setUp = { ...DEV_STAFF.find((u) => u.userId === "u-coord")!, userId: "demo-set-up", name: "Demo set-up", registration: "DEMO-SETUP" };
  await db.tx(async (q) => {
    if (!(await listMembers(q, ORG)).some((m) => m.userId === EVERYONE.userId)) {
      const roles = ["SLEEP_PHYSICIAN", "VIRTUAL_WARD_MD"] as const;
      const m = await addMember(q, setUp, ORG, { name: EVERYONE.name, roles: [...roles], pathways: ["sleep", "virtual-ward"], userId: EVERYONE.userId, registration: { regulator: "GMC", number: "0000009" } }, DEV_STAFF);
      await recordCheck(q, setUp, ORG, m.memberId, { outcome: "CLEAR", nextCheckDue: new Date(now.getTime() + 90 * day).toISOString(), confirmed: confirmationsFor([...roles]) }, now);
    }
    for (const m of await listMembers(q, ORG)) if (m.userId && !["u-pharm", "u-night"].includes(m.userId)) await setDuty(q, setUp, ORG, m.memberId, new Date(now.getTime() + 10 * 3_600_000).toISOString(), now);
  });
}

/** Releases are written to a signed Git repository on the server. Here the step is only recorded. */
const publisher: ReleasePublisher = { publish: async () => ({ commit: crypto.randomUUID().replace(/-/g, "").padEnd(40, "0"), undo: async () => undefined, push: async () => undefined }) };

/**
 * Two tabs writing to one database would damage it, so only one tab opens it. The next tab waits and says so: starting
 * it on an empty copy made saved pathways look lost. It carries on by itself when the first tab closes.
 */
const ourTurn = (onWait: () => void) => new Promise<void>((yes) => {
  const slow = setTimeout(onWait, 1_500); // a refresh frees the database within this time
  void navigator.locks.request(STORE, () => { clearTimeout(slow); yes(); return new Promise<void>(() => undefined); });
});

/** `kept` is false when this browser cannot store anything, for example in some private windows. */
export async function startDemo(onWait: () => void): Promise<{ kept: boolean }> {
  let db: Db, kept = false;
  if (navigator.locks) {
    await ourTurn(onWait);
    try { db = await openPglite(`idb://${STORE}`); kept = true; } catch (e) { console.error(e); db = await openPglite(); }
  } else db = await openPglite();
  const ehr = new StubEhr();
  if (!DEV_STAFF.includes(EVERYONE)) DEV_STAFF.unshift(EVERYONE);
  const app = await buildApp({
    releasedRulesDir: "rules/released", draftRulesDir: "rules/drafts", db, publisher, devSignIn: true, ehr, repeatDemoSignal,
    rp: { rpId: location.hostname, origin: location.origin },
  }) as unknown as { answer(method: string, url: string, body: unknown): Promise<{ status: number; payload: unknown }> };
  await loadDemoData(db, "rules/drafts");
  await loadMdtDemo(db, ehr);
  await loadExamplePathways(db);
  await joinTeam(db);
  const signIn = (userId: string) => app.answer("POST", "/api/v1/auth/dev-sign-in", { userId });
  const who = localStorage.getItem(WHO);
  if (who) await signIn(who);

  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    if (typeof input !== "string" || !input.startsWith("/api/")) return real(input, init);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const { status, payload } = await app.answer(init?.method ?? "GET", input, body);
    if (status === 200 && input.endsWith("/auth/dev-sign-in")) localStorage.setItem(WHO, body.userId);
    if (input.endsWith("/auth/sign-out")) localStorage.setItem(WHO, "");
    return new Response(JSON.stringify(payload ?? null), { status, headers: { "content-type": "application/json" } });
  };
  setInterval(() => { sweepQueues(db, new Date()).catch((e: Error) => console.error("MDT queue sweep:", e.message)); }, 60_000);
  return { kept };
}
