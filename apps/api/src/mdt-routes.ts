/** MDT API (MOD-01): team directory, register checks, duty, role queues. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { GovernanceError, permissionsOf, requirePermission, type Db, type Queryable, type StaffUser } from "@vtx/governance";
import {
  acceptTask, endEpisode, addMember, advanceAlerts, guardrails, listPlans, readBoard, setPlan, assignTask, cancelTask, completeTask, createTask, handBack, listMembers, lockQueues, PATHWAY_IDS, recordCheck,
  REGULATORS, registrationState, routeWaiting, setDuty, TEAM_ROLE_IDS, updateMember, TIER_IDS, addCase, askUrgentReview, decide, readCase, recordAssessment, refreshAdvice, TRACK_IDS, type Answers, type DecisionInput, type Recommender, listPatients, patientNames, readPatient, savePatient, SEXES, CARD_TEXT, type PatientCard, CHECK_CODES, QUALITY_IDS, readMdtList, recordResult, withdrawCase, type CaseInput, type ResultInput, type MemberInput, type PlanInput, type TaskInput,
  actOnLoop, sendLoopMessage, BLOOD_BANDS, BLOOD_TESTS, DEVICES, DISMISS_REASONS, GP_OUTCOMES, VITAL_RANGES, type ActKind, type LoopAct,
} from "@vtx/mod-01-mdt";
import type { EhrAdapter } from "@vtx/contracts";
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

export function registerMdtRoutes(app: FastifyInstance, d: { db: Db; staff: StaffUser[]; sessionOf: (r: FastifyRequest) => Session; now: () => Date; ehr: EhrAdapter; recommender: Recommender }) {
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
    await advanceAlerts(q, orgId, d.now());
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
    return d.staff.filter((s) => s.orgIds.includes(orgId) && permissionsOf(s).includes("task:own")).map((s) => ({ userId: s.userId, name: s.name, registration: s.registration }));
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
    const b = await readBoard(d.db, user, orgId, d.now());
    return { ...b, names: await patientNames(d.db, orgId, [...b.mine, ...b.roleQueue, ...(b.needsAttention ?? [])].map((t) => t.patientRef)) };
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
      return d.db.tx(async (q) => {
        const task = await run(q, user, orgId, req.params.id, req.body.note, d.now());
        await advanceAlerts(q, orgId, d.now()); // a handed-back alert must not wait for the timer
        return task;
      });
    });
  }
  app.post<Id & { Body: { memberId: string; note: string } }>(`${base}/tasks/:id/assign`, body({ memberId: text(100), note: text() }), async (req) => {
    const { user, orgId } = who(req);
    return d.db.tx((q) => assignTask(q, user, orgId, req.params.id, req.body.memberId, req.body.note, d.now()));
  });

  app.get(`${base}/plans`, async (req) => {
    const { user, orgId } = who(req);
    return { ...(await guardrails(d.db)), plans: await listPlans(d.db, user, orgId), names: await patientNames(d.db, orgId) };
  });
  const contact = { type: "object", additionalProperties: false, required: ["role", "responseSlaMinutes"], properties: { role: oneOf(["VIRTUAL_HUB_NURSE", "VIRTUAL_WARD_MD", "MDT_COORDINATOR"]), userId: text(100), responseSlaMinutes: { type: "integer" } } };
  app.post<{ Body: PlanInput }>(`${base}/plans`, body({
    patientRef: text(60), episodeRef: text(60), rationale: text(), reviewDue: instant, basedOnVersion: { type: "integer", minimum: 0 },
    // Both thresholds or neither: the signed rule treats one alone as out of bounds.
    customThresholds: orNull({ type: "object", additionalProperties: false, required: ["spo2Red", "rrAmber"], properties: { spo2Red: { type: "number" }, rrAmber: { type: "number" } } }),
    contacts: { type: "object", additionalProperties: false, required: TIER_IDS, properties: Object.fromEntries(TIER_IDS.map((t) => [t, { type: "array", maxItems: 6, items: contact }])) },
  }), async (req) => {
    const { user, orgId } = who(req);
    return setPlan(d.db, d.ehr, user, orgId, req.body, d.now());
  });

  const card = {
    name: text(200), bornOn: { type: "string", format: "date" }, sex: oneOf(SEXES), nhsNumber: text(20), allergies: text(500), respect: text(500),
    pathways: { type: "array", minItems: 1, maxItems: PATHWAY_IDS.length, items: { type: "object", additionalProperties: false, required: ["pathway", "condition"], properties: { pathway: oneOf(PATHWAY_IDS), condition: text(200) } } },
    careTeam: { type: "array", maxItems: 8, items: text(100) }, ...Object.fromEntries(CARD_TEXT.map((k) => [k, text(300)])),
    consentMonitoring: { type: ["boolean", "null"] }, consentGpSharing: { type: ["boolean", "null"] },
  };
  app.get(`${base}/patients`, async (req) => {
    const { user, orgId } = who(req);
    await refreshAdvice(d.db, d.recommender, user, orgId);
    return listPatients(d.db, user, orgId, d.now());
  });
  app.get<Id>(`${base}/patients/:id`, async (req) => {
    const { user, orgId } = who(req);
    // So that an urgent recommendation shows here even if nobody has opened the list today.
    if (permissionsOf(user).includes("task:work")) await refreshAdvice(d.db, d.recommender, user, orgId);
    return readPatient(d.db, user, orgId, req.params.id, d.now());
  });
  app.post<{ Body: { patientRef: string | null; basedOnVersion: number; card: PatientCard } }>(`${base}/patients`, body({
    patientRef: { type: ["string", "null"], maxLength: 60 }, basedOnVersion: { type: "integer", minimum: 0 },
    card: { type: "object", additionalProperties: false, required: Object.keys(card), properties: card },
  }), async (req) => {
    const { user, orgId } = who(req);
    return savePatient(d.db, user, orgId, req.body, d.now());
  });

  app.post<Id & { Body: { episodeRef: string; note: string } }>(`${base}/patients/:id/end-episode`, body({ episodeRef: text(60), note: text() }), async (req) => {
    const { user, orgId } = who(req);
    await d.db.tx((q) => endEpisode(q, user, orgId, req.params.id, req.body.episodeRef, req.body.note, d.now()));
    return { ok: true };
  });

  // The care loop: one address for each step, so each has its own list of allowed fields.
  const devices = Object.keys(DEVICES), number = { type: "number" }, confirmed = { type: "array", maxItems: 10, items: text(200) };
  const assign = { memberId: text(100), dueAt: instant, note: text() };
  const steps: Record<ActKind, Record<string, unknown>> = {
    DECIDE: { decision: oneOf(["REVIEW", "URGENT", "DISMISS"]), reason: { type: ["string", "null"], enum: [...Object.keys(DISMISS_REASONS), null] }, note: text() },
    ASSIGN_CHECK: { ...assign, devices: { type: "array", maxItems: 10, items: oneOf(devices) } },
    CHECK: {
      vitals: { type: "object", additionalProperties: false, required: [...Object.keys(VITAL_RANGES), "spo2Scale", "oxygen", "consciousness"], properties: { ...Object.fromEntries(Object.keys(VITAL_RANGES).map((k) => [k, number])), spo2Scale: { type: "integer", enum: [1, 2] }, oxygen: { type: "boolean" }, consciousness: oneOf(["ALERT", "CVPU"]) } },
      deviceResults: { type: "object", additionalProperties: false, properties: Object.fromEntries(devices.map((k) => [k, text(500)])) }, confirmed, note: text(),
    },
    NO_ACTION: { note: text() }, ASSIGN_BLOODS: assign, SKIP_BLOODS: { note: text() },
    BLOODS: { bloods: { type: "object", additionalProperties: false, required: Object.keys(BLOOD_TESTS), properties: Object.fromEntries(Object.keys(BLOOD_TESTS).map((k) => [k, { type: ["number", "null"], minimum: 0, maximum: 5000 }])) }, band: oneOf(Object.keys(BLOOD_BANDS)), confirmed, note: text() },
    SBAR: { situation: text(), background: text(), assessment: text(), recommendation: text(), respondBy: instant, admit: { type: "boolean" } },
    GP: { outcome: oneOf(GP_OUTCOMES), newMedicine: { type: "boolean" }, note: text() },
    PHARMACY: { confirmed, note: text() }, ACK: { note: text() }, RED_FLAG: { note: text() },
  };
  for (const [kind, properties] of Object.entries(steps)) {
    app.post<Id & { Body: { episodeRef: string; seen: number } & Record<string, unknown> }>(`${base}/patients/:id/loop/${kind}`, body({ episodeRef: text(60), seen: { type: "integer", minimum: 1 }, ...properties }), async (req) => {
      const { user, orgId } = who(req);
      const { episodeRef, seen, ...act } = req.body;
      const next = await d.db.tx((q) => actOnLoop(q, user, orgId, req.params.id, episodeRef, seen, { kind, ...act } as unknown as LoopAct, d.now()));
      return { next };
    });
  }
  app.post<Id & { Body: { episodeRef: string; to: string | null; text: string } }>(`${base}/patients/:id/loop-messages`, body({ episodeRef: text(60), to: { type: ["string", "null"], maxLength: 100 }, text: text() }), async (req) => {
    const { user, orgId } = who(req);
    await d.db.tx((q) => sendLoopMessage(q, user, orgId, req.params.id, req.body.episodeRef, req.body.to, req.body.text, !permissionsOf(user).includes("task:work"), d.now()));
    return { ok: true };
  });

  app.get(`${base}/list`, async (req) => {
    const { user, orgId } = who(req);
    await refreshAdvice(d.db, d.recommender, user, orgId);
    return { ...(await readMdtList(d.db, user, orgId, d.now())), names: await patientNames(d.db, orgId) };
  });
  app.get<Id>(`${base}/cases/:id`, async (req) => {
    const { user, orgId } = who(req);
    await refreshAdvice(d.db, d.recommender, user, orgId);
    const c = await readCase(d.db, user, orgId, req.params.id, d.now());
    return { ...c, patientName: (await patientNames(d.db, orgId, [c.case.patientRef]))[c.case.patientRef] ?? null };
  });
  app.post<Id & { Body: { answers: Answers } }>(`${base}/cases/:id/assessment`, body({
    answers: { type: "object", maxProperties: 40 }, // each answer is checked against the rule's own fields
  }), async (req) => {
    const { user, orgId } = who(req);
    await d.db.tx((q) => recordAssessment(q, d.ehr, user, orgId, req.params.id, req.body.answers, d.now()));
    return { ok: true };
  });
  app.post<Id & { Body: DecisionInput }>(`${base}/cases/:id/decision`, body({
    adviceId: { type: ["string", "null"], maxLength: 100 }, track: { type: ["integer", "null"], enum: [...TRACK_IDS, null] }, rationale: text(), basedOnVersion: { type: "integer", minimum: 0 },
  }), async (req) => {
    const { user, orgId } = who(req);
    return d.db.tx((q) => decide(q, d.ehr, user, orgId, req.params.id, req.body, d.now()));
  });
  app.post<{ Body: CaseInput }>(`${base}/cases`, body({ patientRef: text(60), episodeRef: text(60), question: text(500) }), async (req) => {
    const { user, orgId } = who(req);
    return d.db.tx((q) => addCase(q, user, orgId, req.body, d.now()));
  });
  // The two types are listed together: with orNull, Fastify would turn a real 0 into null.
  app.post<Id & { Body: ResultInput }>(`${base}/cases/:id/results`, body({
    code: oneOf(CHECK_CODES), value: { type: ["number", "null"] }, quality: oneOf(QUALITY_IDS), takenOn: { type: "string", format: "date" }, correction: { type: "boolean" },
  }), async (req) => {
    const { user, orgId } = who(req);
    return d.db.tx((q) => recordResult(q, d.ehr, user, orgId, req.params.id, req.body, d.now()));
  });
  app.post<Id & { Body: { note: string } }>(`${base}/cases/:id/withdraw`, body({ note: text() }), async (req) => {
    const { user, orgId } = who(req);
    await d.db.tx((q) => withdrawCase(q, user, orgId, req.params.id, req.body.note, d.now()));
    return { ok: true };
  });
  app.post<Id & { Body: { note: string } }>(`${base}/cases/:id/urgent-review`, body({ note: text(250) }), async (req) => {
    const { user, orgId } = who(req);
    return d.db.tx((q) => askUrgentReview(q, user, orgId, req.params.id, req.body.note, d.now()));
  });
}
