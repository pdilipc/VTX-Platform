/** Production: evaluate patients with the live signed rule, watch decisions, roll back (FR-28 to FR-32). */
import { ZenEngine } from "@gorules/zen-engine";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { toVwEwsRuleInput, type AlertTier, type EhrAdapter, type RuleEvaluationResult } from "@vtx/contracts";
import { GovernanceError, requirePermission, RollbackService, RuntimeService, type Db, type RecordedDecision, type RelyingParty } from "@vtx/governance";
import { activePlan, receiveEvaluation, VW_RULE_ID } from "@vtx/mod-01-mdt";
import { definitionOf, joinPathway, pathwayFor, runPathway, type PathwayContent, type PathwayDefinition } from "@vtx/mod-02-pathways";
import type { Session } from "./auth.js";
import { DEMO_PATIENTS, DEMO_RULE, demoPathway } from "./demo-data.js";

type Reading = NonNullable<RuleEvaluationResult["telemetry"]>;
const text = (max: number) => ({ type: "string", minLength: 1, maxLength: max });
const body = (required: Record<string, unknown>, optional: Record<string, unknown> = {}) =>
  ({ schema: { body: { type: "object", additionalProperties: false, required: Object.keys(required), properties: { ...required, ...optional } } } });
const reading = (v: unknown) => (typeof v === "number" ? v : null);

export async function registerRuntimeRoutes(app: FastifyInstance, d: {
  db: Db; rp: RelyingParty; ehr: EhrAdapter; now: () => Date; demo: boolean; sessionOf: (r: FastifyRequest) => Session;
}) {
  const engine = new ZenEngine();
  const runtime = new RuntimeService(d.db, ({ ruleId, pathwayContent, jdmGraph }) => {
    const pathway = pathwayContent ? definitionOf(ruleId, joinPathway(pathwayContent as unknown as PathwayContent, jdmGraph)) : pathwayFor(ruleId) ?? (d.demo && ruleId === DEMO_RULE ? (demoPathway as PathwayDefinition) : undefined);
    return pathway ? (graph, input) => runPathway(engine, pathway, graph, input) : null;
  }, (c) => d.ehr.commitComposition({
    tenantId: c.orgId, patientId: c.patientRef, templateId: "vtx_rule_evaluation.v0", actorProvenance: "VTX_RUNTIME", content: { ...c },
  }));
  const rollback = new RollbackService(d.db, d.rp);

  let retrying = false;
  const timer = setInterval(() => {
    if (retrying) return;
    retrying = true;
    runtime.retryUnrecorded().catch((e: Error) => console.error("Patient record retry:", e.message)).finally(() => { retrying = false; });
  }, 60_000).unref();
  app.addHook("onClose", async () => clearInterval(timer));

  /** Virtual Ward: thresholds come from the patient's saved plan, never from the caller, and the result goes to the people in that plan. */
  async function evaluateWard(orgId: string, patientRef: string, episodeRef: string, telemetry: Reading, requestedBy: { userId: string; registration: string }) {
    const plan = await activePlan(d.db, orgId, episodeRef);
    if (plan && plan.plan.patientId !== patientRef) throw new GovernanceError(409, "WRONG_PATIENT", "That episode belongs to a different patient.");
    const input = plan ? toVwEwsRuleInput(plan.plan, telemetry) : { patient: { hasCustomThresholds: false }, telemetry };
    const alert = (r: RuleEvaluationResult) => receiveEvaluation(d.db, orgId, { patientRef, episodeRef }, r, d.now());
    let c: RecordedDecision;
    try {
      c = await runtime.evaluate({ orgId, patientRef, episodeRef, ruleId: VW_RULE_ID, input: { ...input }, requestedBy });
    } catch (e) {
      // A reading that no rule judged must not go unnoticed (HAZ-VTX-006). The caller still gets the error.
      await alert({
        ruleId: VW_RULE_ID, semanticVersion: "not run", verifiedJdmSha256: "not run", tier: "QUALITY_HOLD", evaluatedAtUtc: d.now().toISOString(), telemetry,
        action: "The early warning rule did not run. Assess this patient's readings yourself.", ehrCompositionUid: "not recorded",
      });
      throw e;
    }
    const out = c.ruleOutput as { governance?: { guardrailStatus?: RuleEvaluationResult["guardrailStatus"] }; effective?: RuleEvaluationResult["effectiveThresholds"] };
    return {
      ...c,
      alert: await alert({
        ruleId: c.ruleId, semanticVersion: c.semanticVersion, verifiedJdmSha256: c.verifiedJdmSha256, tier: c.outcome.kind === "HOLD" ? "QUALITY_HOLD" : c.outcome.kind as AlertTier,
        ...(out.governance?.guardrailStatus ? { guardrailStatus: out.governance.guardrailStatus } : {}), ...(out.effective ? { effectiveThresholds: out.effective } : {}),
        evaluatedAtUtc: c.evaluatedAtUtc, telemetry, action: c.outcome.action, cautions: c.outcome.cautions, ehrCompositionUid: c.compositionUid ?? `pending:${c.decisionId}`,
      }),
    };
  }

  app.post<{ Body: { ruleId: string; patientRef: string; episodeRef?: string; input: Record<string, unknown> } }>("/api/v1/runtime/evaluate",
    body({ ruleId: text(60), patientRef: text(60), input: { type: "object" } }, { episodeRef: text(60) }), async (req) => {
      const { user } = d.sessionOf(req);
      requirePermission(user, "task:work");
      const { ruleId, patientRef, episodeRef, input } = req.body;
      if (!patientRef.startsWith("SYN-")) throw new GovernanceError(400, "SYNTHETIC_ONLY", "Use a made-up patient whose reference starts with SYN-.");
      const requestedBy = { userId: user.userId, registration: user.registration };
      const orgId = user.orgIds[0]!;
      if (ruleId !== VW_RULE_ID) return runtime.evaluate({ orgId, patientRef, episodeRef: episodeRef ?? null, ruleId, input, requestedBy });
      if (!episodeRef) throw new GovernanceError(422, "EPISODE_REQUIRED", "A Virtual Ward reading needs the patient's episode.");
      return evaluateWard(orgId, patientRef, episodeRef, { spo2: reading(input.spo2), rr: reading(input.rr), hr: reading(input.hr) }, requestedBy);
    });

  app.get("/api/v1/runtime/production", async (req) => ({ demoRule: d.demo ? DEMO_RULE : null, rules: await runtime.production(d.sessionOf(req).user) }));
  app.get("/api/v1/runtime/decisions", async (req) => runtime.stream(d.sessionOf(req).user));

  if (d.demo) {
    let next = 0;
    app.post("/api/v1/runtime/demo", async (req) => {
      const { user } = d.sessionOf(req);
      requirePermission(user, "rule:read");
      const p = DEMO_PATIENTS[next++ % DEMO_PATIENTS.length]!;
      return runtime.evaluate({ orgId: "verada-clinics-ltd", patientRef: p.patientRef, episodeRef: null, ruleId: DEMO_RULE, input: p.input, requestedBy: { userId: user.userId, registration: user.registration } });
    });
  }

  type Ref = { ruleId: string; version: string };
  const one = "/api/v1/runtime/rules/:ruleId/rollback/:version";
  app.post<{ Params: Ref; Body: { reason: string } }>(`${one}/begin`, body({ reason: { type: "string", maxLength: 2000 } }), async (req) => {
    const s = d.sessionOf(req);
    return rollback.begin(s.user, s.id, req.params.ruleId, req.params.version, req.body.reason);
  });
  app.post<{ Params: Ref; Body: { challengeId: string; assertion: never } }>(`${one}/complete`, body({ challengeId: text(100), assertion: { type: "object" } }), async (req) => {
    const s = d.sessionOf(req);
    return rollback.complete(s.user, s.id, req.params.ruleId, req.params.version, req.body.challengeId, req.body.assertion);
  });
}
