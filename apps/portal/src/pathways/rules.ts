/** Unsigned candidate graphs for editing, and the signed releases for comparison. */
import type { JdmGraph, VtxRuleEnvelope } from "@vtx/rules-core";
import type { PathwayDefinition } from "@vtx/mod-02-pathways";
import vwCandidate from "../../../../rules/drafts/vtx-virtual-ward-ews-v1.0.1-candidate.jdm.json";
import sleepCandidate from "../../../../rules/drafts/vtx-sleep-pathway-v2.9.2-candidate.jdm.json";
import vwSigned from "../../../../rules/released/vtx-virtual-ward-ews-v1.0.vtx.json";
import sleepSigned from "../../../../rules/released/vtx-sleep-pathway-v2.9.1.vtx.json";

export const rules: Record<PathwayDefinition["key"], { candidateVersion: string; candidate: JdmGraph; signed: VtxRuleEnvelope; mainTable: string }> = {
  "virtual-ward": { candidateVersion: "1.0.1", candidate: vwCandidate as unknown as JdmGraph, signed: vwSigned as unknown as VtxRuleEnvelope, mainTable: "node-ews-ladder" },
  sleep: { candidateVersion: "2.9.2", candidate: sleepCandidate as unknown as JdmGraph, signed: sleepSigned as unknown as VtxRuleEnvelope, mainTable: "node-stage3-mdt-split" },
};
