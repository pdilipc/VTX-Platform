/** Governance API: review queue, visual diff, CSO sign-off, security keys, audit. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  finishEnrolment, credentialsOf, GovernanceError, issueEnrolmentCode, listAudit, listHazards, requirePermission, startEnrolment, verifyAuditChain,
  type Db, type NewHazard, type RelyingParty, type SignOffService, type StaffUser,
} from "@vtx/governance";
import type { Session } from "./auth.js";

type Ref = { ruleId: string; version: string };
const text = (max = 4000) => ({ type: "string", maxLength: max });
const body = (properties: Record<string, unknown>) => ({ schema: { body: { type: "object", required: Object.keys(properties), properties } } });

export function registerGovernanceRoutes(app: FastifyInstance, d: {
  db: Db; rp: RelyingParty; signOff: SignOffService; staff: StaffUser[]; sessionOf: (r: FastifyRequest) => Session;
}) {
  const base = "/api/v1/governance";
  const one = `${base}/rules/:ruleId/versions/:version`;

  app.get(`${base}/reviews`, async (req) => d.signOff.queue(d.sessionOf(req).user));
  app.get<{ Params: Ref }>(`${one}/review`, async (req) => d.signOff.review(d.sessionOf(req).user, req.params.ruleId, req.params.version));

  app.post<{ Params: Ref; Body: { attestation: string } }>(`${one}/sign-off/begin`, body({ attestation: text() }), async (req) => {
    const s = d.sessionOf(req);
    return d.signOff.begin(s.user, s.id, req.params.ruleId, req.params.version, req.body.attestation);
  });
  app.post<{ Params: Ref; Body: { challengeId: string; assertion: never } }>(`${one}/sign-off/complete`, body({ challengeId: text(100), assertion: { type: "object" } }), async (req) => {
    const s = d.sessionOf(req);
    return d.signOff.complete(s.user, s.id, req.params.ruleId, req.params.version, req.body.challengeId, req.body.assertion);
  });
  app.post<{ Params: Ref; Body: { notes: string } }>(`${one}/return`, body({ notes: text() }), async (req) => {
    await d.signOff.returnToDraft(d.sessionOf(req).user, req.params.ruleId, req.params.version, req.body.notes);
    return { status: "DRAFT" };
  });

  app.get(`${base}/hazards`, async (req) => { requirePermission(d.sessionOf(req).user, "rule:read"); return listHazards(d.db); });
  const score = { type: "object", required: ["severity", "likelihood"], properties: { severity: { type: "integer" }, likelihood: { type: "integer" } } };
  app.post<{ Params: Ref; Body: { hazardLogId: string } | { hazard: NewHazard } }>(`${one}/hazard`, { schema: { body: { type: "object", oneOf: [
    { required: ["hazardLogId"], properties: { hazardLogId: text(20) } },
    { required: ["hazard"], properties: { hazard: { type: "object", required: ["situation", "controls", "initial", "residual"], properties: { situation: text(1000), controls: text(1000), initial: score, residual: score } } } },
  ] } } }, async (req) => d.signOff.linkHazard(d.sessionOf(req).user, req.params.ruleId, req.params.version, req.body));

  app.get("/api/v1/security-keys", async (req) => {
    const { user } = d.sessionOf(req);
    return (await credentialsOf(d.db, user.userId)).map((c) => ({ credentialId: c.credentialId, enrolledAt: c.enrolledAt, syncedPasskey: c.backedUp }));
  });
  app.get("/api/v1/security-keys/people", async (req) => {
    requirePermission(d.sessionOf(req).user, "key:issue-code");
    return d.staff.filter((u) => u.roles.includes("CSO_APPROVER")).map((u) => ({ userId: u.userId, name: u.name, registration: u.registration }));
  });
  app.post<{ Body: { userId: string } }>("/api/v1/security-keys/codes", body({ userId: text(100) }), async (req) => {
    const { user } = d.sessionOf(req);
    requirePermission(user, "key:issue-code");
    const target = d.staff.find((u) => u.userId === req.body.userId);
    if (!target) throw new GovernanceError(404, "UNKNOWN_USER", "Unknown staff member.");
    return issueEnrolmentCode(d.db, user, target);
  });
  app.post<{ Body: { code: string } }>("/api/v1/security-keys/enrol/begin", body({ code: text(100) }), async (req) => {
    const s = d.sessionOf(req);
    return startEnrolment(d.db, d.rp, s.user, s.id, req.body.code);
  });
  app.post<{ Body: { challengeId: string; response: never } }>("/api/v1/security-keys/enrol/complete", body({ challengeId: text(100), response: { type: "object" } }), async (req) => {
    const s = d.sessionOf(req);
    await finishEnrolment(d.db, d.rp, s.user, s.id, req.body.challengeId, req.body.response);
    return { ok: true };
  });

  app.get<{ Querystring: { limit?: number } }>(`${base}/audit`, {
    schema: { querystring: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 500 } } } },
  }, async (req) => {
    requirePermission(d.sessionOf(req).user, "audit:read");
    return { chain: await verifyAuditChain(d.db), entries: await listAudit(d.db, req.query.limit ?? 100) };
  });
}
