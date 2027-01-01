/**
 * Asks the live signed sleep rule for a track. If it cannot run, the board says so and the team decides.
 * In development only, made-up patients then get the UNSIGNED candidate's answer, clearly marked, so the board can be tried.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ZenEngine } from "@gorules/zen-engine";
import type { EhrAdapter } from "@vtx/contracts";
import { GovernanceError, liveVersion, RuntimeService, type Db } from "@vtx/governance";
import { SLEEP_RULE_ID, trackOf, type AdviceResult, type Recommender } from "@vtx/mod-01-mdt";
import { pathwayFor, runPathway, sleep, type JdmGraph } from "@vtx/mod-02-pathways";

const DRAFT = { file: "vtx-sleep-pathway-v2.9.2-candidate.jdm.json", version: "2.9.2-candidate" };

export function sleepRecommender(d: { db: Db; ehr: EhrAdapter; draftRulesDir?: string | undefined }): Recommender {
  const engine = new ZenEngine();
  const runtime = new RuntimeService(d.db, ({ ruleId }) => {
    const pathway = pathwayFor(ruleId);
    return pathway ? (graph, input) => runPathway(engine, pathway, graph, input) : null;
  }, (c) => d.ehr.commitComposition({ tenantId: c.orgId, patientId: c.patientRef, templateId: "vtx_rule_evaluation.v0", actorProvenance: "VTX_RUNTIME", content: { ...c } }));
  const draft = d.draftRulesDir ? JSON.parse(readFileSync(join(d.draftRulesDir, DRAFT.file), "utf8")) as JdmGraph : null;

  return {
    ruleKey: async () => { const v = await liveVersion(d.db, SLEEP_RULE_ID); return `${v?.semanticVersion ?? "none"}:${v?.jdmSha256 ?? ""}:${draft ? DRAFT.version : ""}`; },
    evaluate: async ({ orgId, patientRef, episodeRef, input, requestedBy }) => {
      const base = { ruleId: SLEEP_RULE_ID, compositionUid: null };
      try {
        const r = await runtime.evaluate({ orgId, patientRef, episodeRef, ruleId: SLEEP_RULE_ID, input, requestedBy });
        const o = r.outcome as typeof r.outcome & { details?: AdviceResult["details"] };
        return { ...base, source: "SIGNED", kind: o.kind as AdviceResult["kind"], track: trackOf(o.label), label: o.label, action: o.action, sla: o.sla ?? null, cautions: o.cautions, details: o.details ?? [], semanticVersion: r.semanticVersion, jdmGraphSha256: r.verifiedJdmSha256, compositionUid: r.compositionUid };
      } catch (e) {
        if (!(e instanceof GovernanceError)) throw e;
        if (!draft || !patientRef.startsWith("SYN-")) return { ...base, source: "NONE", kind: "NOT_RUN", track: null, label: "No recommendation", action: e.message, sla: null, cautions: [], details: [], semanticVersion: null, jdmGraphSha256: null };
        const r = await runPathway(engine, sleep, draft, input);
        const o = r.outcome;
        const content = { ruleId: SLEEP_RULE_ID, semanticVersion: DRAFT.version, verifiedJdmSha256: r.jdmGraphSha256, notApproved: true, input, outcome: o };
        const { compositionUid } = await d.ehr.commitComposition({ tenantId: orgId, patientId: patientRef, templateId: "vtx_rule_evaluation.v0", actorProvenance: "VTX_RUNTIME", content });
        return { ...base, source: "DRAFT", kind: o.kind as AdviceResult["kind"], track: trackOf(o.label), label: o.label, action: o.action, sla: o.sla ?? null, cautions: o.cautions, details: o.details, semanticVersion: DRAFT.version, jdmGraphSha256: r.jdmGraphSha256, compositionUid };
      }
    },
  };
}
