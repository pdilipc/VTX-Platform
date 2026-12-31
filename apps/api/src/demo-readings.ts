/**
 * Development only: try a made-up reading against a patient's plan, end to end.
 * It uses the UNSIGNED Virtual Ward candidate, because the signed v1.0 returns green for everyone (S1).
 * Registered only with development sign-in, which the server refuses in production.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { ZenEngine } from "@gorules/zen-engine";
import { toVwEwsRuleInput, type EhrAdapter, type RuleEvaluationResult } from "@vtx/contracts";
import { GovernanceError, requirePermission, type Db } from "@vtx/governance";
import { activePlan, receiveEvaluation, VW_RULE_ID } from "@vtx/mod-01-mdt";
import { runPathway, virtualWard, type JdmGraph } from "@vtx/mod-02-pathways";
import type { Session } from "./auth.js";

export const NOT_APPROVED = "Unsigned candidate rule on made-up readings. Not approved for patient use.";
type Reading = NonNullable<RuleEvaluationResult["telemetry"]>;

export function registerDemoReadings(app: FastifyInstance, d: { db: Db; ehr: EhrAdapter; draftRulesDir: string; now: () => Date; sessionOf: (r: FastifyRequest) => Session }) {
  const graph = JSON.parse(readFileSync(join(d.draftRulesDir, "vtx-virtual-ward-ews-v1.0.1-candidate.jdm.json"), "utf8")) as JdmGraph;
  const engine = new ZenEngine();
  const number = { anyOf: [{ type: "null" }, { type: "number" }] };
  app.post<{ Body: Reading & { patientRef: string; episodeRef: string } }>("/api/v1/mdt/demo/readings", {
    schema: { body: { type: "object", additionalProperties: false, required: ["patientRef", "episodeRef", "spo2", "rr", "hr"], properties: { patientRef: { type: "string", minLength: 1, maxLength: 60 }, episodeRef: { type: "string", minLength: 1, maxLength: 60 }, spo2: number, rr: number, hr: number } } },
  }, async (req) => {
    const { user } = d.sessionOf(req);
    requirePermission(user, "task:work");
    const orgId = user.orgIds[0]!;
    const { patientRef, episodeRef, ...telemetry } = req.body;
    if (!patientRef.startsWith("SYN-")) throw new GovernanceError(400, "SYNTHETIC_ONLY", "Use a made-up patient whose reference starts with SYN-.");
    const plan = await activePlan(d.db, orgId, episodeRef);
    if (plan && plan.plan.patientId !== patientRef) throw new GovernanceError(409, "WRONG_PATIENT", "That episode belongs to a different patient.");
    const input = plan ? toVwEwsRuleInput(plan.plan, telemetry) : { patient: { hasCustomThresholds: false }, telemetry };
    const run = await runPathway(engine, virtualWard, graph, input);
    const kind = run.outcome.kind;
    if (kind !== "RED_ALERT" && kind !== "AMBER_ALERT" && kind !== "GREEN_STABLE" && kind !== "HOLD") throw new Error(`Unexpected Virtual Ward outcome ${kind}`);
    const evaluatedAtUtc = d.now().toISOString();
    const evaluation = {
      ruleId: VW_RULE_ID, semanticVersion: "1.0.1-candidate", verifiedJdmSha256: run.jdmGraphSha256, tier: kind === "HOLD" ? "QUALITY_HOLD" as const : kind,
      guardrailStatus: run.ruleOutput.governance?.guardrailStatus, effectiveThresholds: run.ruleOutput.effective, evaluatedAtUtc, telemetry, action: run.outcome.action,
      cautions: [NOT_APPROVED, ...run.outcome.cautions],
    };
    const { compositionUid } = await d.ehr.commitComposition({ tenantId: orgId, patientId: patientRef, templateId: "vtx_rule_evaluation.v0", actorProvenance: "VTX_RUNTIME", content: evaluation });
    const alert = await receiveEvaluation(d.db, orgId, { patientRef, episodeRef }, { ...evaluation, ehrCompositionUid: compositionUid }, d.now());
    return { notice: NOT_APPROVED, evaluation, planVersion: plan?.plan.version ?? null, alert };
  });
}
