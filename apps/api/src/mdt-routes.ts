/** MDT API (MOD-01): team directory, register checks, duty, role queues. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { GovernanceError, permissionsOf, requirePermission, type Db, type Queryable, type StaffUser } from "@vtx/governance";
import {
  acceptTask, addMember, assignTask, cancelTask, completeTask, createTask, handBack, listMembers, lockQueues, PATHWAY_IDS, readQueues, recordCheck,
  REGULATORS, registrationState, routeWaiting, setDuty, TEAM_ROLE_IDS, updateMember, type MemberInput, type TaskInput,
} from "@vtx/mod-01-mdt";
import type { Session } from "./auth.js";

const text = (max = 2000) => ({ type: "string", maxLength: max });
const oneOf = (values: readonly string[]) => ({ type: "string", enum: values });
const list = (values: readonly string[]) => ({ type: "array", items: oneOf(values), minItems: 1, maxItems: 20 });
const orNull = (schema: object) => ({ anyOf: [{ type: "null" }, schema] }) // null first: Fastify would otherwise turn null into "";
/** A real instant with a time zone, so a due time cannot be misread. */
const instant = { type: "string", format: "date-time" };
const body = (properties: Record<string, unknown>) => ({ schema: { body: { type: "object", additionalProperties: false, required: Object.keys(properties), properties } } });

const member = {
  name: text(200), roles: list(TEAM_ROLE_IDS), pathways: list(PATHWAY_IDS), userId: orNull(text(100)),
  registration: orNull({ type: "object", additionalProperties: false, required: ["regulator", "number"], properties: { regulator: oneOf(REGULATORS), number: text(30) } }),
};
type Id = { Params: { id: string } };

export function registerMdtRoutes(app: FastifyInstance, d: { db: Db; staff: StaffUser[]; sessionOf: (r: FastifyRequest) => Session; now: () => Date }) {
  const base = "/api/v1/mdt";
  const who = (req: FastifyRequest) => {
    const { user } = d.sessionOf(req);
    const orgId = user.orgIds[0];
    if (!orgId) throw new GovernanceError(403, "NO_ORGANISATION", "You are not linked to an organisation.");
    return { user, orgId };
  };
  /** Changes to people and duty can free up work that had no cover, so they route it in the same transaction. */
  const changingCover = <T>(orgId: string, fn: (q: Queryable) => Promise<T>) => d.db.tx(async (q) => {
    await lockQueues(q, orgId);
    const out = await fn(q);
    await routeWaiting(q, orgId, d.now());
    return out;
  });

  app.get(`${base}/team`, async (req) => {
    const { user, orgId } = who(req);
    requirePermission(user, "directory:read");
    const now = d.now();
    return (await listMembers(d.db, orgId)).map((m) => ({
      ...m, registrationState: registrationState(m, now), onDuty: m.active && !!m.onDutyUntilUtc && new Date(m.onDutyUntilUtc) > now,
    }));
  });
  /** Sign-ins that can be linked to a directory entry. */
  app.get(`${base}/sign-ins`, async (req) => {
    const { user, orgId } = who(req);
    requirePermission(user, "directory:manage");
    return d.staff.filter((s) => s.orgIds.includes(orgId) && permissionsOf(s).includes("task:work")).map((s) => ({ userId: s.userId, name: s.name, registration: s.registration }));
  });
  app.post<{ Body: MemberInput }>(`${base}/team`, body(member), async (req) => {
    const { user, orgId } = who(req);
    return d.db.tx((q) => addMember(q, user, orgId, req.body, d.staff));
  });
  app.post<Id & { Body: MemberInput & { active: boolean } }>(`${base}/team/:id`, body({ ...member, active: { type: "boolean" } }), async (req) => {
    const { user, orgId } = who(req);
    return changingCover(orgId, (q) => updateMember(q, user, orgId, req.params.id, req.body, d.staff));
  });
  app.post<Id & { Body: { outcome: "CLEAR"; nextCheckDue: string; confirmed: string[] } }>(`${base}/team/:id/register-check`, body({
    outcome: oneOf(["CLEAR", "RESTRICTED", "NOT_FOUND"]), nextCheckDue: instant, confirmed: { type: "array", items: text(200), maxItems: 10 },
  }), async (req) => {
    const { user, orgId } = who(req);
    return changingCover(orgId, (q) => recordCheck(q, user, orgId, req.params.id, req.body, d.now()));
  });
  app.post<Id & { Body: { until: string | null } }>(`${base}/team/:id/duty`, body({ until: orNull(instant) }), async (req) => {
    const { user, orgId } = who(req);
    return changingCover(orgId, (q) => setDuty(q, user, orgId, req.params.id, req.body.until, d.now()));
  });

  app.get(`${base}/queues`, async (req) => {
    const { user, orgId } = who(req);
    return readQueues(d.db, user, orgId, d.now());
  });
  app.post<{ Body: TaskInput }>(`${base}/tasks`, body({
    patientRef: text(60), episodeRef: text(60), title: text(300), role: oneOf(TEAM_ROLE_IDS), pathway: oneOf(PATHWAY_IDS), priority: oneOf(["URGENT", "ROUTINE"]), dueAt: instant,
  }), async (req) => {
    const { user, orgId } = who(req);
    return d.db.tx((q) => createTask(q, user, orgId, req.body, d.now()));
  });
  app.post<Id>(`${base}/tasks/:id/accept`, async (req) => {
    const { user, orgId } = who(req);
    return d.db.tx((q) => acceptTask(q, user, orgId, req.params.id, d.now()));
  });
  for (const [path, run] of [["complete", completeTask], ["hand-back", handBack], ["cancel", cancelTask]] as const) {
    app.post<Id & { Body: { note: string } }>(`${base}/tasks/:id/${path}`, body({ note: text() }), async (req) => {
      const { user, orgId } = who(req);
      return d.db.tx((q) => run(q, user, orgId, req.params.id, req.body.note, d.now()));
    });
  }
  app.post<Id & { Body: { memberId: string; note: string } }>(`${base}/tasks/:id/assign`, body({ memberId: text(100), note: text() }), async (req) => {
    const { user, orgId } = who(req);
    return d.db.tx((q) => assignTask(q, user, orgId, req.params.id, req.body.memberId, req.body.note, d.now()));
  });
}
