/**
 * Development only. Loads a demo rule that mirrors Figure 5, plus the two real
 * candidates as drafts for comparison. The demo rule is synthetic and its id says
 * so. Its test evidence is real: 18 cases run through zen-engine here.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ZenEngine } from "@gorules/zen-engine";
import { canonicalSha256, graphHash, type JdmGraph, type VtxRuleEnvelope } from "@vtx/rules-core";
import { describeProblems, type PathwayDefinition } from "@vtx/mod-02-pathways";
import { findVersion, importReleased, recordVerification, saveDraft, submitForReview, type Db, type StaffUser } from "@vtx/governance";

export const DEMO_RULE = "DEMO-SLEEP-OHS-GATE";
const demoAuthor: StaffUser = { userId: "demo-author", name: "Demo Author", registration: "DEMO-AUTHOR", jobTitle: "Pathway Author", orgIds: ["verada-health-ltd"], roles: ["PATHWAY_AUTHOR"] };
const unattributed: StaffUser = { ...demoAuthor, userId: "unattributed", name: "Unattributed (needs a named author)", registration: "UNATTRIBUTED" };

type Row = [id: string, bmi: string, spo2: string, hco3: string, nose: string, ferritin: string, action: string, track: string];
const graph = (rows: Row[]): JdmGraph => ({
  contentType: "application/vnd.gorules.decision",
  nodes: [
    { id: "in", type: "inputNode", name: "Patient intake and labs", position: { x: 0, y: 0 } },
    {
      id: "stage-2", type: "decisionTableNode", name: "Stage 2: OHS Venous HCO3- & Airway Gates", position: { x: 300, y: 0 },
      content: {
        hitPolicy: "first",
        inputs: [["bmi", "BMI", "vitals.bmi"], ["spo2", "Awake SpO2 (%)", "vitals.awakeSpo2"], ["hco3", "Venous HCO3- (mmol/L)", "labs.venousHco3"], ["nose", "NOSE score", "scores.nose"], ["fer", "Ferritin (µg/L)", "labs.ferritin"]]
          .map(([id, name, field]) => ({ id, name, field })),
        outputs: [{ id: "act", name: "Action", field: "action" }, { id: "trk", name: "Track", field: "track" }],
        rules: rows.map(([_id, bmi, spo2, hco3, nose, fer, act, trk]) => ({ _id, bmi, spo2, hco3, nose, fer, act: JSON.stringify(act), trk: JSON.stringify(trk) })),
      },
    },
    { id: "out", type: "outputNode", name: "Care plan", position: { x: 600, y: 0 } },
  ],
  edges: [{ id: "e1", type: "edge", sourceId: "in", targetId: "stage-2" }, { id: "e2", type: "edge", sourceId: "stage-2", targetId: "out" }],
});

const urgent: Row = ["r1", ">= 35", "<= 92", "", "", "", "IMMEDIATE (<2h): urgent NHS respiratory / NIV unit", "Track 1"];
const iron: Row = ["r4", "", "", "", "", "< 30", "LAB ALERT: start oral iron protocol", "Labs"];
const routine: Row = ["r5", "", "", "", "", "", "Routine MDT review", "Routine"];
const live = graph([urgent, ["r2", ">= 35", "> 92", "> 28", "", "", "Routine MDT review: delayed clinical escalation", "Track 3"], iron, routine]);
const candidate = graph([urgent,
  ["r2b", ">= 35", "> 92", "> 27", "", "", "IMMEDIATE (<2h): do NOT start unsupervised APAP; ABG and Sleep MD", "Track 1"],
  ["r3", "", "", "", ">= 30", "", "Airway: ENT clinic nasendoscopy within 21 days", "Track 3"], iron, routine]);

/** The data-quality gate for the demo rule: a missing value holds the result unless it is already urgent. */
export const demoPathway: Pick<PathwayDefinition, "fields" | "interpret"> = {
  fields: ([["vitals.bmi", "BMI", 5, 150], ["vitals.awakeSpo2", "Awake SpO2", 0, 100], ["labs.venousHco3", "Venous HCO3-", 1, 60], ["scores.nose", "NOSE score", 0, 100], ["labs.ferritin", "Ferritin", 0, 10000]] as const)
    .map(([path, label, min, max]) => ({ path, label, group: "Demo", kind: "number" as const, min, max })),
  interpret: (out, _input, problems) => {
    const track = out.track as string | undefined;
    const urgent = track === "Track 1";
    if (!track || (problems.length && !urgent)) {
      return { kind: "HOLD", label: "Hold for review", action: problems.length ? `Repeat or check: ${describeProblems(problems)}.` : "No rule row matched. A clinician must review.", decidedBy: "RUNTIME_GATE", details: [], cautions: [] };
    }
    return { kind: urgent ? "TRACK_URGENT" : "TRACK", label: track, action: out.action, decidedBy: "RULE", details: [], cautions: problems.length ? [`Judged on incomplete results: ${describeProblems(problems)}.`] : [] };
  },
};

/** Made-up patients. The first gets a different answer from v2.9.0 and v2.9.1, so a swap is visible. */
export const DEMO_PATIENTS = ([["SYN-1001", 38, 96, 27.5, 10, 100], ["SYN-1002", 41, 90, 26, 20, 80], ["SYN-1003", 27, 97, 24, 45, 90], ["SYN-1004", 38, 96, null, 10, 100]] as const)
  .map(([patientRef, bmi, awakeSpo2, venousHco3, nose, ferritin]) => ({ patientRef, input: { vitals: { bmi, awakeSpo2 }, labs: { venousHco3, ferritin }, scores: { nose } } }));

/** 18 cases whose expected track comes from the written clinical intent, not from the graph. */
async function runDemoSuite(g: JdmGraph, gate: number, aboveGate: string, noseTrack: boolean) {
  const decision = new ZenEngine().createDecision(g as never);
  const results: { input: unknown; expected: string; actual: string }[] = [];
  for (const awakeSpo2 of [90, 92, 96]) for (const venousHco3 of [24, 27.5, 29]) for (const [bmi, nose, ferritin] of [[38, 10, 100], [30, 40, 20]] as const) {
    const input = { vitals: { bmi, awakeSpo2 }, labs: { venousHco3, ferritin }, scores: { nose } };
    const expected = bmi >= 35 && awakeSpo2 <= 92 ? "Track 1" : bmi >= 35 && venousHco3 > gate ? aboveGate : noseTrack && nose >= 30 ? "Track 3" : ferritin < 30 ? "Labs" : "Routine";
    results.push({ input, expected, actual: ((await decision.evaluate(input)).result as { track: string }).track });
  }
  return {
    testSuiteId: "SIM-DEMO-OHS-GATE", totalCases: results.length, passedCases: results.filter((r) => r.actual === r.expected).length,
    simulatorReportHash: canonicalSha256(results), verifiedAtUtc: new Date().toISOString(), jdmGraphSha256: graphHash(g),
  };
}

export async function loadDemoData(db: Db, draftsDir: string): Promise<void> {
  if (await findVersion(db, DEMO_RULE, "2.9.0")) return;
  const at = "2026-12-30T09:00:00Z";
  const baseline: VtxRuleEnvelope = {
    vtxEnvelopeVersion: "1.2", ruleId: DEMO_RULE, semanticVersion: "2.9.0", status: "APPROVED_ACTIVE",
    authoringAudit: { authoredBy: demoAuthor.name, registration: demoAuthor.registration, role: "PATHWAY_AUTHOR", authoredAtUtc: at, changeSummary: "Demo baseline" },
    csoApproval: { signedBy: "Demo CSO", registration: "DEMO-CSO", signedAtUtc: at, mfaMethod: "WEBAUTHN_FIDO2", hazardLogId: "HAZ-VTX-005", attestation: "Demo data. Not a real approval.", jdmGraphSha256: graphHash(live), gitReleaseTag: "release/demo-sleep-ohs-gate-v2.9.0" },
    jdmGraph: live,
  };
  // The old wording is unsafe on purpose: it is what v2.9.1 corrects. The suite checks it does what it was written to do.
  const { jdmGraphSha256: _tested, ...evidence } = await runDemoSuite(live, 28, "Track 3", false);
  if (evidence.passedCases !== evidence.totalCases) throw new Error("The demo baseline fails its own suite.");
  await importReleased(db, [{ ...baseline, verificationAudit: evidence }], { testedHere: true });
  await saveDraft(db, demoAuthor, { ruleId: DEMO_RULE, semanticVersion: "2.9.1", changeSummary: "Lower the venous HCO3- gate from 28 to 27 mmol/L and add the airway track", jdmGraph: candidate });
  await recordVerification(db, DEMO_RULE, "2.9.1", await runDemoSuite(candidate, 27, "Track 1", true));
  await submitForReview(db, demoAuthor, DEMO_RULE, "2.9.1", "HAZ-VTX-005", "Closes the gap between 27 and 28 mmol/L where suspected OHS went to routine review.");

  const draft = (file: string) => JSON.parse(readFileSync(join(draftsDir, file), "utf8")) as JdmGraph;
  const why = "Fixes S1: stages now pass patient data on. Not simulated or reviewed.";
  await saveDraft(db, unattributed, { ruleId: "VTX-VIRTUAL-WARD-EWS", semanticVersion: "1.0.1", changeSummary: why, jdmGraph: draft("vtx-virtual-ward-ews-v1.0.1-candidate.jdm.json"), guardrailEnvelope: { spo2RedMin: 86, spo2RedMax: 94, rrAmberMin: 20, rrAmberMax: 26 } });
  await saveDraft(db, unattributed, { ruleId: "VCL-RULE-SLEEP-002A", semanticVersion: "2.9.2", changeSummary: why, jdmGraph: draft("vtx-sleep-pathway-v2.9.2-candidate.jdm.json") });
}
