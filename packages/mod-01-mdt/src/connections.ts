/** Connections, server side. Each step is stored and logged. An approval is a record only: no live link exists in this version. */
import { appendAudit, canReadRules, normaliseRegistration, permissionsOf, requirePermission, type Permission, type Queryable, type StaffUser } from "@vtx/governance";
import { checkMessage, CONNECTION_IDS, connectionState, SETTING_IDS, SETTINGS, typeOf, type ConnectionEvent, type ConnectionId, type ConnectionState, type Message, type Settings, type Stock, type StoredConnectionEvent } from "./connections-model.js";
import { lockQueues, needNote } from "./tasks.js";
import { iso, refuse } from "./team.js";

type Row = Record<string, any>;
const eventsOf = async (q: Queryable, orgId: string): Promise<Map<string, StoredConnectionEvent[]>> => {
  const out = new Map<string, StoredConnectionEvent[]>();
  for (const r of await q.query<Row>("SELECT * FROM mdt_connection_events WHERE org_id=$1 ORDER BY connection_id, n", [orgId])) out.set(r.connection_id, [...(out.get(r.connection_id) ?? []), { event: r.event, by: r.done_by, atUtc: iso(r.at_utc)! }]);
  return out;
};
async function store(q: Queryable, actor: StaffUser, orgId: string, id: ConnectionId, n: number, event: ConnectionEvent, now: Date) {
  await q.query("INSERT INTO mdt_connection_events (org_id, connection_id, n, event, done_by, at_utc) VALUES ($1,$2,$3,$4::text::jsonb,$5::text::jsonb,$6)",
    [orgId, id, n, JSON.stringify(event), JSON.stringify({ userId: actor.userId, name: actor.name, registration: actor.registration }), now.toISOString()]);
  await appendAudit(q, { type: `CONNECTION_${event.kind}`, orgId, actor, subject: { connectionId: id }, detail: { n } });
}

export type ConnectionAct = { kind: "SETTINGS"; settings: Settings } | { kind: "TRIED" } | { kind: "SENT" } | { kind: "APPROVED" | "DECLINED"; note: string } | { kind: "STOCK"; stock: Stock };

/** `seen`: how many steps the person had on screen. */
export async function actOnConnection(q: Queryable, actor: StaffUser, orgId: string, id: ConnectionId, seen: number, act: ConnectionAct, now: Date): Promise<void> {
  const answering = act.kind === "APPROVED" || act.kind === "DECLINED";
  requirePermission(actor, answering ? "rule:sign" : "admin:manage");
  await lockQueues(q, orgId);
  const events = (await eventsOf(q, orgId)).get(id) ?? [], s = connectionState(events), type = typeOf(id);
  if (seen !== events.length) throw refuse(409, "CHANGED_SINCE_OPENED", "Someone changed this connection while you had it open. Check the latest, then act.");
  const save = (e: ConnectionEvent) => store(q, actor, orgId, id, events.length, e, now);
  const only = (...ok: ConnectionState["status"][]) => { if (!ok.includes(s.status)) throw refuse(409, "WRONG_STEP", "That is not the next step for this connection."); };
  switch (act.kind) {
    case "SETTINGS": {
      const settings = Object.fromEntries(SETTING_IDS.map((k) => [k, needNote(act.settings[k], `Fill in: ${SETTINGS[k].toLowerCase()}.`)])) as unknown as Settings;
      return save({ kind: "SETTINGS", settings });
    }
    case "TRIED": {
      only("SET_UP", "TRIED");
      const known = new Set((await q.query<Row>("SELECT DISTINCT patient_ref FROM mdt_patients WHERE org_id=$1", [orgId])).map((r) => r.patient_ref));
      const run = ({ minutesAgo, ...m }: typeof type.good) => checkMessage(type, { ...m, atUtc: new Date(now.getTime() - minutesAgo * 60_000).toISOString() } satisfies Message, (ref) => known.has(ref), now);
      const good = run(type.good), faulty = run(type.faulty);
      return save({ kind: "TRIED", good, faulty, passed: good.taken.length > 0 && !good.held.length && faulty.held.length > 0 });
    }
    case "SENT": only("TRIED"); return save({ kind: "SENT" });
    case "STOCK": {
      if (!type.stocked) throw refuse(400, "NO_STOCK", "Stock is not counted for this connection.");
      const { assigned, inStock, offline } = act.stock;
      if ([assigned, inStock, offline].some((x) => !Number.isInteger(x) || x < 0)) throw refuse(400, "COUNT", "Enter whole numbers, 0 or more.");
      if (offline > assigned) throw refuse(400, "COUNT", "More devices are offline than are with patients. Check the numbers.");
      return save({ kind: "STOCK", stock: { assigned, inStock, offline } });
    }
    default: {
      only("WITH_CSO");
      const mine = normaliseRegistration(actor.registration);
      // Everybody who worked on the settings or sent it, not only the last one.
      if (events.some((e) => e.event.kind !== "STOCK" && e.by.registration && normaliseRegistration(e.by.registration) === mine)) throw refuse(403, "SELF_APPROVAL_BLOCKED", "You worked on this connection, so somebody else has to approve it.");
      return save({ kind: act.kind, note: needNote(act.note, act.kind === "APPROVED" ? "Write what you checked." : "Say what has to change.") });
    }
  }
}

export interface ConnectionView extends ConnectionState { id: ConnectionId; seen: number; history: { kind: ConnectionEvent["kind"]; by: string; atUtc: string }[]; countedBy: { name: string; atUtc: string } | null }
export interface Connections { connections: ConnectionView[]; canManage: boolean; canApprove: boolean }
export async function readConnections(q: Queryable, actor: StaffUser, orgId: string): Promise<Connections> {
  const may = permissionsOf(actor);
  if (!may.includes("admin:manage")) requirePermission(actor, "rule:sign");
  const all = await eventsOf(q, orgId);
  return {
    canManage: may.includes("admin:manage"), canApprove: may.includes("rule:sign"),
    connections: CONNECTION_IDS.map((id) => {
      const events = all.get(id) ?? [], count = events.filter((e) => e.event.kind === "STOCK").at(-1);
      return { id, ...connectionState(events), seen: events.length, history: events.map((e) => ({ kind: e.event.kind, by: e.by.name, atUtc: e.atUtc })), countedBy: count ? { name: count.by.name, atUtc: count.atUtc } : null };
    }),
  };
}

export interface Access { name: string; jobTitle: string; registration: string; organisations: string[]; permissions: Permission[]; readsPathways: boolean; lastSignInUtc: string | null }
/** Who can sign in, and what each person can open. No clinical details. */
export async function readAccess(q: Queryable, actor: StaffUser, staff: StaffUser[]): Promise<Access[]> {
  requirePermission(actor, "admin:manage");
  const last = new Map((await q.query<Row>("SELECT entry->'subject'->>'userId' AS id, max(entry->>'atUtc') AS at FROM audit_log WHERE entry->>'type'='STAFF_SIGNED_IN' GROUP BY 1")).map((r) => [r.id, r.at as string]));
  return staff.map((u) => ({ name: u.name, jobTitle: u.jobTitle, registration: u.registration, organisations: u.orgIds, permissions: permissionsOf(u), readsPathways: canReadRules(u), lastSignInUtc: last.get(u.userId) ?? null }));
}
