/** MDT API (MOD-01): team directory, register checks, duty, role queues. */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { canReadRules, GovernanceError, liveVersion, permissionsOf, requirePermission, type Db, type Queryable, type StaffUser } from "@vtx/governance";
import {
  acceptTask, endEpisode, addMember, advanceAlerts, guardrails, listPlans, readBoard, setPlan, assignTask, cancelTask, completeTask, createTask, handBack, listMembers, lockQueues, PATHWAY_IDS, recordCheck,
  REGULATORS, registrationState, routeWaiting, setDuty, TEAM_ROLE_IDS, updateMember, TIER_IDS, addCase, askUrgentReview, decide, readCase, recordAssessment, refreshAdvice, TRACK_IDS, type Answers, type DecisionInput, type Recommender, listPatients, patientNames, readPatient, savePatient, SEXES, CARD_TEXT, type PatientCard, CHECK_CODES, QUALITY_IDS, readMdtList, recordResult, withdrawCase, type CaseInput, type ResultInput, type MemberInput, type PlanInput, type TaskInput,
  acceptBack, readCaseload, setStage, STAGE_IDS, stepDown, type PathwayKey, type Stage,
  actOnBooking, BOOKING_KINDS, KIT, makeBooking, PLACES, readWeek, SESSION_OPTIONS, type BookingAct, type BookInput,
  readReports, type ReportDays,
  actOnWard, admitPatient, readWards, REVIEW_HOW, WARD_IDS, type WardAct,
  actOnConnection, CONNECTION_IDS, readAccess, readConnections, SETTING_IDS, type ConnectionAct, type ConnectionId,
  actOnItem, listForMeeting, MEETING_DECISION_IDS, MEETING_PATHWAYS, NEED_IDS, readHub, readMeetings, type ItemAct, type ListInput,
  actOnRehab, READINESS_RANGES, REHAB_DECISIONS, SESSION_DECISIONS, type RehabAct, type RehabActKind,
  handOver, actOnLoop, sendLoopMessage, BLOOD_BANDS, BLOOD_TESTS, CALM_REASONS, DEVICES, DISMISS_REASONS, GP_OUTCOMES, VITAL_RANGES, type ActKind, type LoopAct,
} from "@vtx/mod-01-mdt";
import { pathways as signedPathways } from "@vtx/mod-02-pathways";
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
  app.post<{ Body: { to: string; items: { taskId: string; note: string }[] } }>(`${base}/handover`, body({
    to: text(100), items: { type: "array", maxItems: 100, items: { type: "object", additionalProperties: false, required: ["taskId", "note"], properties: { taskId: text(100), note: text() } } },
  }), async (req) => {
    const { user, orgId } = who(req);
    await d.db.tx((q) => handOver(q, user, orgId, req.body.to, req.body.items, d.now()));
    return { ok: true };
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

  app.get<{ Querystring: { from?: string; patient?: string } }>(`${base}/week`, { schema: { querystring: { type: "object", additionalProperties: false, properties: { from: { type: "string", format: "date" }, patient: text(60) } } } }, async (req) => {
    const { user, orgId } = who(req);
    return readWeek(d.db, user, orgId, { ...(req.query.from ? { from: req.query.from } : {}), ...(req.query.patient ? { patientRef: req.query.patient } : {}) }, d.now());
  });
  const slot = { memberId: text(100), startsAt: instant, minutes: { type: "integer", minimum: 1, maximum: 1440 } }, free = { type: "string", maxLength: 2000 };
  app.post<{ Body: BookInput }>(`${base}/bookings`, body({
    type: oneOf(Object.keys(BOOKING_KINDS)), patientRef: text(60), pathway: oneOf(PATHWAY_IDS), what: text(200), ...slot, place: oneOf(Object.keys(PLACES)),
    kit: { type: "array", maxItems: 4, items: oneOf(Object.keys(KIT)) }, taskId: { type: ["string", "null"], maxLength: 100 },
  }), async (req) => {
    const { user, orgId } = who(req);
    return d.db.tx((q) => makeBooking(q, user, orgId, req.body, d.now()));
  });
  const onBooking: Record<BookingAct["kind"], Record<string, unknown>> = {
    MOVE: { ...slot, why: text() }, CANCEL: { why: text() }, DONE: { note: text() },
    SESSION: { temperature: { type: "number" }, fatigue: { type: "number" }, systolic: { type: "number" }, diastolic: { type: "number" }, confirmed: { type: "array", maxItems: 4, items: text(200) }, decision: oneOf(Object.keys(SESSION_OPTIONS)), minutes: { type: ["number", "null"] }, accuracy: { type: ["number", "null"] }, note: free },
  };
  for (const [kind, fields] of Object.entries(onBooking)) app.post<Id & { Body: { seen: number } }>(`${base}/bookings/:id/${kind}`, body({ seen: { type: "integer", minimum: 1 }, ...fields }), async (req) => {
    const { user, orgId } = who(req), { seen, ...act } = req.body;
    await d.db.tx((q) => actOnBooking(q, user, orgId, req.params.id, seen, { kind, ...act } as BookingAct, d.now()));
    return { ok: true };
  });

  // Administration. Verada Health runs the platform for its one tenant so far, so its staff act on that tenant here.
  const tenantOf = (req: FastifyRequest) => { const { user, orgId } = who(req); return { user, orgId: orgId === "verada-health-ltd" ? "verada-clinics-ltd" : orgId }; };
  app.get<{ Querystring: { days: ReportDays } }>(`${base}/reports`, { schema: { querystring: { type: "object", additionalProperties: false, properties: { days: { type: "integer", enum: [1, 7, 30], default: 7 } } } } }, async (req) => {
    const { user, orgId } = tenantOf(req);
    return readReports(d.db, user, orgId, req.query.days, d.now());
  });
  app.get("/api/v1/admin/access", async (req) => readAccess(d.db, d.sessionOf(req).user, d.staff));
  app.get("/api/v1/admin/connections", async (req) => {
    const { user, orgId } = tenantOf(req);
    return readConnections(d.db, user, orgId);
  });
  const count = { type: "integer", minimum: 0, maximum: 100_000 };
  const onConnection: Record<ConnectionAct["kind"], Record<string, unknown>> = {
    SETTINGS: { settings: { type: "object", additionalProperties: false, required: SETTING_IDS, properties: Object.fromEntries(SETTING_IDS.map((k) => [k, text(500)])) } },
    TRIED: {}, SENT: {}, APPROVED: { note: text() }, DECLINED: { note: text() },
    STOCK: { stock: { type: "object", additionalProperties: false, required: ["assigned", "inStock", "offline"], properties: { assigned: count, inStock: count, offline: count } } },
  };
  for (const [kind, properties] of Object.entries(onConnection)) {
    app.post<Id & { Body: { seen: number } }>(`/api/v1/admin/connections/:id/${kind}`, { schema: { ...body({ seen: { type: "integer", minimum: 0 }, ...properties }).schema, params: { type: "object", properties: { id: oneOf(CONNECTION_IDS) } } } }, async (req) => {
      const { user, orgId } = tenantOf(req), { seen, ...act } = req.body;
      await d.db.tx((q) => actOnConnection(q, user, orgId, req.params.id as ConnectionId, seen, { ...act, kind } as ConnectionAct, d.now()));
      return { ok: true };
    });
  }
  app.get(`${base}/hub`, async (req) => {
    const { user, orgId } = who(req);
    return readHub(d.db, user, orgId, d.now());
  });
  app.get(`${base}/meetings`, async (req) => {
    const { user, orgId } = who(req);
    return readMeetings(d.db, user, orgId, await listPatients(d.db, user, orgId, d.now()), d.now());
  });
  app.post<{ Body: ListInput }>(`${base}/meetings/list`, body({
    pathway: oneOf(MEETING_PATHWAYS), patientRef: text(60), question: text(1000), evidence: text(1000), needs: { type: "array", items: oneOf(NEED_IDS), maxItems: NEED_IDS.length },
  }), async (req) => {
    const { user, orgId } = who(req);
    return d.db.tx((q) => listForMeeting(q, user, orgId, req.body, d.now()));
  });
  const onItem: Record<ItemAct["kind"], Record<string, unknown>> = {
    QUESTION: { text: text(1000) }, INPUT: { need: oneOf(NEED_IDS), text: text() }, READY: { index: { type: "integer", minimum: 0, maximum: 50 } },
    OUTCOME: { seen: { type: "integer", minimum: 1 }, decision: oneOf(MEETING_DECISION_IDS), why: text(), actions: { type: "array", maxItems: 20, items: { type: "object", additionalProperties: false, required: ["what", "ownerId", "dueOn"], properties: { what: text(300), ownerId: text(60), dueOn: { type: "string", format: "date" } } } } },
  };
  for (const [kind, properties] of Object.entries(onItem)) {
    app.post<Id & { Body: Record<string, unknown> }>(`${base}/meetings/items/:id/${kind}`, body(properties), async (req) => {
      const { user, orgId } = who(req);
      await d.db.tx((q) => actOnItem(q, user, orgId, req.params.id, { ...req.body, kind } as ItemAct, d.now()));
      return { ok: true };
    });
  }
  app.get(`${base}/caseload`, async (req) => {
    const { user, orgId } = who(req);
    const caseload = await readCaseload(d.db, user, orgId, d.now());
    const rules: Partial<Record<PathwayKey, { ruleId: string; semanticVersion: string; signedBy: string | null; signedAtUtc: string | null }>> = {};
    if (canReadRules(user)) for (const p of signedPathways) {
      const v = await liveVersion(d.db, p.ruleId);
      if (v) rules[p.key as PathwayKey] = { ruleId: v.ruleId, semanticVersion: v.semanticVersion, signedBy: v.csoApproval?.signedBy ?? null, signedAtUtc: v.csoApproval?.signedAtUtc ?? null };
    }
    return { ...caseload, rules: canReadRules(user) ? rules : null };
  });
  app.get(`${base}/wards`, async (req) => { const { user, orgId } = who(req); return readWards(d.db, user, orgId, d.now()); });
  app.post<Id & { Body: Parameters<typeof admitPatient>[4] }>(`${base}/patients/:id/ward-admit`, body({ ward: oneOf(WARD_IDS), from: oneOf(PATHWAY_IDS), where: text(300), why: text(), criteriaMet: { type: "boolean" } }), async (req) => {
    const { user, orgId } = who(req);
    await d.db.tx((q) => admitPatient(q, user, orgId, req.params.id, req.body, d.now()));
    return { ok: true };
  });
  const list = (properties: Record<string, unknown>, maxItems = 12) => ({ type: "array", maxItems, items: { type: "object", additionalProperties: false, required: Object.keys(properties), properties } });
  const short = { type: "string", maxLength: 300 }, met = { type: "boolean" };
  const onWard: Record<WardAct["kind"], Record<string, unknown>> = {
    PLAN: { plan: { type: "object", additionalProperties: false, required: ["where", "treatment", "monitoring", "worse", "score", "checks", "criteria"], properties: { where: short, treatment: text(), monitoring: text(), worse: text(), score: short, checks: list({ what: short, when: short }), criteria: list({ what: short, value: short, met }) } } },
    REVIEW: { how: oneOf(Object.keys(REVIEW_HOW)), note: text(), score: short, criteria: list({ value: short, met }) },
    CHECK: { what: short, done: met, note: { type: "string", maxLength: 2000 } },
  };
  for (const [kind, properties] of Object.entries(onWard)) {
    app.post<Id & { Body: { seen: number } }>(`${base}/patients/:id/ward/${kind}`, body({ seen: { type: "integer", minimum: 0 }, ...properties }), async (req) => {
      const { user, orgId } = who(req), { seen, ...act } = req.body;
      await d.db.tx((q) => actOnWard(q, user, orgId, req.params.id, seen, { ...act, kind } as WardAct, d.now()));
      return { ok: true };
    });
  }
  app.post<Id & { Body: { note: string } }>(`${base}/patients/:id/step-down`, body({ note: text() }), async (req) => {
    const { user, orgId } = who(req);
    await d.db.tx((q) => stepDown(q, user, orgId, req.params.id, req.body.note, d.now()));
    return { ok: true };
  });
  app.post<Id>(`${base}/patients/:id/accept-back`, async (req) => {
    const { user, orgId } = who(req);
    await d.db.tx((q) => acceptBack(q, user, orgId, req.params.id, d.now()));
    return { ok: true };
  });
  app.post<Id & { Body: { pathway: PathwayKey; stage: Stage; note: string } }>(`${base}/patients/:id/stage`, body({ pathway: oneOf(PATHWAY_IDS), stage: oneOf(STAGE_IDS), note: text() }), async (req) => {
    const { user, orgId } = who(req);
    await d.db.tx((q) => setStage(q, user, orgId, req.params.id, req.body.pathway, req.body.stage, req.body.note, d.now()));
    return { ok: true };
  });

  // The care loop: one address for each step, so each has its own list of allowed fields.
  const devices = Object.keys(DEVICES), number = { type: "number" }, confirmed = { type: "array", maxItems: 10, items: text(200) };
  const assign = { memberId: text(100), dueAt: instant, note: text() };
  const vitals = { type: "object", additionalProperties: false, required: [...Object.keys(VITAL_RANGES), "spo2Scale", "oxygen", "consciousness"], properties: { ...Object.fromEntries(Object.keys(VITAL_RANGES).map((k) => [k, number])), spo2Scale: { type: "integer", enum: [1, 2] }, oxygen: { type: "boolean" }, consciousness: oneOf(["ALERT", "CVPU"]) } };
  const steps: Record<ActKind, Record<string, unknown>> = {
    DECIDE: { decision: oneOf(["REVIEW", "URGENT", "DISMISS"]), reason: { type: ["string", "null"], enum: [...Object.keys(DISMISS_REASONS), null] }, note: text() },
    ASSIGN_CHECK: { ...assign, devices: { type: "array", maxItems: 10, items: oneOf(devices) } },
    CHECK: {
      vitals,
      deviceResults: { type: "object", additionalProperties: false, properties: Object.fromEntries(devices.map((k) => [k, text(500)])) }, confirmed, note: text(),
    },
    NO_ACTION: { note: text() }, ASSIGN_BLOODS: assign, SKIP_BLOODS: { note: text() },
    BLOODS: { bloods: { type: "object", additionalProperties: false, required: Object.keys(BLOOD_TESTS), properties: Object.fromEntries(Object.keys(BLOOD_TESTS).map((k) => [k, { type: ["number", "null"], minimum: 0, maximum: 5000 }])) }, band: oneOf(Object.keys(BLOOD_BANDS)), confirmed, note: text() },
    SBAR: { situation: text(), background: text(), assessment: text(), recommendation: text(), respondBy: instant, admit: { type: "boolean" } },
    GP: { outcome: oneOf(GP_OUTCOMES), newMedicine: { type: "boolean" }, note: text() },
    PHARMACY: { confirmed, note: text() }, ACK: { note: text() }, RED_FLAG: { note: text() },
    CALM: { reason: oneOf(Object.keys(CALM_REASONS)), note: text() }, COSIGN: { agree: { type: "boolean" }, note: text() }, RECHECK: { vitals, note: text() },
  };
  for (const [kind, properties] of Object.entries(steps)) {
    app.post<Id & { Body: { episodeRef: string; seen: number } & Record<string, unknown> }>(`${base}/patients/:id/loop/${kind}`, body({ episodeRef: text(60), seen: { type: "integer", minimum: 1 }, ...properties }), async (req) => {
      const { user, orgId } = who(req);
      const { episodeRef, seen, ...act } = req.body;
      const next = await d.db.tx((q) => actOnLoop(q, user, orgId, req.params.id, episodeRef, seen, { kind, ...act } as unknown as LoopAct, d.now()));
      return { next };
    });
  }
  const rehab: Record<RehabActKind, Record<string, unknown>> = {
    DECIDE: { decision: oneOf(Object.keys(REHAB_DECISIONS)), note: text() }, CONFIRM: { confirmed, note: text() }, RESTART: { met: confirmed, note: text() },
    READINESS: { ...Object.fromEntries(Object.keys(READINESS_RANGES).map((k) => [k, number])), confirmed, decision: oneOf(Object.keys(SESSION_DECISIONS)), note: text() },
    REPORT: { minutes: number, accuracy: { type: ["number", "null"] }, note: text() },
  };
  for (const [kind, properties] of Object.entries(rehab)) {
    app.post<Id & { Body: { episodeRef: string; seen: number } & Record<string, unknown> }>(`${base}/patients/:id/rehab/${kind}`, body({ episodeRef: text(80), seen: { type: "integer", minimum: 1 }, ...properties }), async (req) => {
      const { user, orgId } = who(req);
      requirePermission(user, "task:work");
      const { episodeRef, seen, ...act } = req.body;
      return { next: await d.db.tx((q) => actOnRehab(q, user, orgId, req.params.id, episodeRef, seen, { kind, ...act } as unknown as RehabAct, d.now())) };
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
