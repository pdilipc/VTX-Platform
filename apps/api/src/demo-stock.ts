/** Development only. The device numbers in the V3.1 prototype's admin console. */
import type { Db, StaffUser } from "@vtx/governance";
import { actOnConnection, type ConnectionId, type Stock } from "@vtx/mod-01-mdt";

const NUMBERS: [ConnectionId, Stock][] = [
  ["dozee", { assigned: 38, inStock: 6, offline: 2 }], ["libre", { assigned: 14, inStock: 10, offline: 1 }], ["bp-cuff", { assigned: 29, inStock: 12, offline: 0 }], ["airview", { assigned: 9, inStock: 0, offline: 0 }],
];
const PROTOTYPE: StaffUser = { userId: "demo-prototype", name: "Sample from the prototype", registration: "DEMO-PROTOTYPE", jobTitle: "Demo set-up", orgIds: ["verada-clinics-ltd"], roles: ["PLATFORM_ADMIN"] };

/** Runs once, also over a demo saved by an earlier version. */
export async function loadDemoStock(db: Db, orgId: string, now: Date): Promise<void> {
  if ((await db.query("SELECT 1 FROM mdt_connection_events WHERE org_id=$1 LIMIT 1", [orgId])).length) return;
  await db.tx(async (q) => { for (const [id, stock] of NUMBERS) await actOnConnection(q, PROTOTYPE, orgId, id, 0, { kind: "STOCK", stock }, now); });
}
