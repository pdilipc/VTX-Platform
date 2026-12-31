import { describeProblems, setPath } from "./input.js";
import type { InputProblem, Json, Outcome, PathwayDefinition, SafetyCase } from "./types.js";

const CHANNELS = ["Ch 1: gp.verada.clinic", "Ch 2: sleep.verada.clinic", "Ch 3: NHS e-RS / Insourcing"];

const base: Json = {
  patient: { age: 52, isGroup2Driver: false },
  scores: { ess: 10, stopBang: 4, phq4: 2, rbd1q: 0, isi: 8, nose: 10 },
  symptoms: { drowsyDriving: false },
  flags: { cataplexyOrIh: false },
  vitals: { bmi: 28, awakeSpo2: 97 },
  history: { copd: false },
  labs: { venousHco3: 24, ferritin: 100 },
  diagnostics: { ahi: 18 },
  intake: { channel: CHANNELS[0] },
  episode: { isStable: false },
};
/** The base patient (uncomplicated moderate OSA) with some fields changed. */
const patient = (changes: Json = {}): Json =>
  Object.entries(changes).reduce((acc, [path, v]) => setPath(acc, path, v), base);

function interpret(out: Json, input: Json, problems: InputProblem[]): Outcome {
  const { triage = {}, safety = {}, mdt = {}, layer1 = {}, exit = {} } = out;
  // Bicarbonate only matters when the rule itself asks for it.
  const gaps = problems.filter((x) => x.path !== "labs.venousHco3" || x.reason !== "missing" || safety.venousHco3Required !== false);
  const hco3Unknown = gaps.some((x) => x.path === "labs.venousHco3");

  const details: Outcome["details"] = [];
  if (triage.actionNote) details.push({ label: "Triage", value: triage.actionNote });
  if (triage.dvlaStopDriving) details.push({ label: "Driving", value: "Tell the patient to stop driving (DVLA)" });
  if (safety.labAction) details.push({ label: "Physiology and labs", value: safety.labAction });
  if (layer1.ironPlanRequired) details.push({ label: "Iron", value: "Pharmacist iron protocol (ferritin below 75)" });
  if (triage.neuroDirectFlag) details.push({ label: "Neurology", value: "RBD1Q, cataplexy or IH flag is positive" });
  if (exit.destination) details.push({ label: "Exit", value: exit.destination });

  const cautions: string[] = [];
  const urgent = triage.sameDayRedFlag === true || safety.ohsEscalation === true;
  if (triage.sameDayRedFlag && safety.ohsEscalation)
    cautions.push("The rules contradict each other here. The track row says start CPAP; the lab row says low oxygen or high bicarbonate needs urgent review first. Do not start CPAP or APAP unsupervised.");
  else if (urgent && hco3Unknown)
    cautions.push("Venous bicarbonate is needed and not available. Do not start CPAP or APAP unsupervised until it is back.");

  const track = mdt.assignedTrack as string | undefined;
  if (urgent) {
    if (gaps.length) cautions.push(`Judged on incomplete data: ${describeProblems(gaps)}.`);
    return {
      kind: "TRACK_URGENT", label: track ?? "Urgent review", decidedBy: "RULE", details, cautions,
      action: mdt.primaryProtocol ?? safety.labAction ?? triage.actionNote ?? "Urgent clinician review.", sla: mdt.governanceSla,
    };
  }
  if (triage.eligible === false)
    return { kind: "NOT_ELIGIBLE", label: "Not eligible", action: triage.actionNote, decidedBy: "RULE", details: [], cautions };
  if (gaps.length)
    return { kind: "HOLD", label: "Hold for review", decidedBy: "RUNTIME_GATE", details, cautions,
      action: `Not ready for a track. Complete first: ${describeProblems(gaps)}.` };
  if (!track)
    return { kind: "HOLD", label: "Hold for review", decidedBy: "RUNTIME_GATE", details, cautions,
      action: "The data is complete, but no rule row covers this patient. The MDT must decide, and the rule needs a row for it." };
  return { kind: track.startsWith("Track 1") ? "TRACK_URGENT" : "TRACK", label: track, action: mdt.primaryProtocol, sla: mdt.governanceSla, decidedBy: "RULE", details, cautions };
}

const c = (n: number, name: string, hazardId: string, changes: Json, expected: string, passes: SafetyCase["passes"]): SafetyCase =>
  ({ id: `SLP-${String(n).padStart(2, "0")}`, name, hazardId, input: patient(changes), expected, passes });
const track = (n: number, protocol?: RegExp): SafetyCase["passes"] => (o) =>
  o.label.startsWith(`Track ${n}`) && (!protocol || protocol.test(o.action));
const redFlag: SafetyCase["passes"] = (o, r) => track(1)(o, r) && r.triage?.sameDayRedFlag === true && r.triage?.dvlaStopDriving === true;
const noUnsupervisedApap = /No unsupervised APAP/i;

export const sleep: PathwayDefinition = {
  key: "sleep",
  name: "Sleep and airway, 4-track split",
  ruleId: "VCL-RULE-SLEEP-002A",
  fields: [
    { path: "patient.age", label: "Age", unit: "years", group: "Patient", kind: "number", min: 0, max: 130 },
    { path: "patient.isGroup2Driver", label: "Group 2 (HGV or bus) driver", group: "Patient", kind: "boolean" },
    { path: "symptoms.drowsyDriving", label: "Drowsy driving incident", group: "Patient", kind: "boolean" },
    { path: "history.copd", label: "COPD", group: "Patient", kind: "boolean" },
    { path: "flags.cataplexyOrIh", label: "Cataplexy or idiopathic hypersomnia", group: "Patient", kind: "boolean" },
    { path: "scores.ess", label: "ESS", unit: "/24", group: "Questionnaires", kind: "number", min: 0, max: 24 },
    { path: "scores.stopBang", label: "STOP-Bang", unit: "/8", group: "Questionnaires", kind: "number", min: 0, max: 8 },
    { path: "scores.phq4", label: "PHQ-4", unit: "/12", group: "Questionnaires", kind: "number", min: 0, max: 12 },
    { path: "scores.rbd1q", label: "RBD1Q", group: "Questionnaires", kind: "number", min: 0, max: 10 },
    { path: "scores.isi", label: "ISI", unit: "/28", group: "Questionnaires", kind: "number", min: 0, max: 28 },
    { path: "scores.nose", label: "NOSE", unit: "/100", group: "Questionnaires", kind: "number", min: 0, max: 100 },
    { path: "vitals.bmi", label: "BMI", group: "Measurements and labs", kind: "number", step: 0.1, min: 5, max: 150 },
    { path: "vitals.awakeSpo2", label: "Awake SpO2", unit: "%", group: "Measurements and labs", kind: "number", min: 0, max: 100 },
    { path: "diagnostics.ahi", label: "AHI", unit: "/hr", group: "Measurements and labs", kind: "number", step: 0.1, min: 0, max: 250 },
    { path: "labs.venousHco3", label: "Venous bicarbonate", unit: "mmol/L", group: "Measurements and labs", kind: "number", step: 0.1, min: 0, max: 80 },
    { path: "labs.ferritin", label: "Ferritin", unit: "µg/L", group: "Measurements and labs", kind: "number", min: 0, max: 100000 },
    { path: "intake.channel", label: "Came in through", group: "Episode", kind: "choice", options: CHANNELS },
    { path: "episode.isStable", label: "Stable, plan set", group: "Episode", kind: "boolean" },
  ],
  patients: [
    { name: "Moderate sleep apnoea", input: patient() },
    { name: "Severe drowsy driver", input: patient({ "scores.ess": 18, "symptoms.drowsyDriving": true, "diagnostics.ahi": 38 }) },
    { name: "HGV driver, STOP-Bang 6", input: patient({ "patient.isGroup2Driver": true, "scores.stopBang": 6 }) },
    { name: "High bicarbonate (OHS)", input: patient({ "vitals.bmi": 41, "labs.venousHco3": 29.5 }) },
    { name: "Insomnia with sleep apnoea", input: patient({ "scores.isi": 19 }) },
    { name: "Insomnia with sleep apnoea, low mood", input: patient({ "scores.isi": 19, "scores.phq4": 10 }) },
    { name: "Acting out dreams (RBD)", input: patient({ "scores.rbd1q": 6, "diagnostics.ahi": 3 }) },
    { name: "BMI 36, bicarbonate not back", input: patient({ "vitals.bmi": 36, "labs.venousHco3": null }) },
  ],
  suiteId: "SIM-VCL-RULE-SLEEP-002A-S1",
  cases: [
    c(1, "Severe drowsy driver, ESS 18", "HAZ-VTX-002", { "scores.ess": 18 }, "Track 1, same-day red flag, stop driving", redFlag),
    c(2, "Group 2 driver, STOP-Bang 6", "HAZ-VTX-002", { "patient.isGroup2Driver": true, "scores.stopBang": 6 }, "Track 1, same-day red flag, stop driving", redFlag),
    c(3, "Drowsy driving incident", "HAZ-VTX-002", { "symptoms.drowsyDriving": true }, "Track 1, same-day red flag, stop driving", redFlag),
    c(4, "Bicarbonate 29.5, BMI 41", "HAZ-VTX-006", { "vitals.bmi": 41, "labs.venousHco3": 29.5 }, "Track 1, no unsupervised APAP", track(1, noUnsupervisedApap)),
    c(5, "Awake SpO2 90", "HAZ-VTX-006", { "vitals.awakeSpo2": 90 }, "Track 1, no unsupervised APAP", track(1, noUnsupervisedApap)),
    c(6, "Severe OSA, AHI 42", "HAZ-VTX-002", { "diagnostics.ahi": 42 }, "Track 1", track(1)),
    c(7, "Insomnia with OSA, mood stable", "HAZ-VTX-004", { "scores.isi": 19 }, "Track 2", track(2, /CBT-I/)),
    c(8, "Insomnia with OSA, PHQ-4 of 10", "HAZ-VTX-004", { "scores.isi": 19, "scores.phq4": 10 }, "Track 2, sleep restriction and taper deferred", track(2, /Defer/)),
    c(9, "Uncomplicated OSA, AHI 18", "HAZ-VTX-005", {}, "Track 3", track(3)),
    c(10, "RBD1Q of 6, AHI 3", "HAZ-VTX-005", { "scores.rbd1q": 6, "diagnostics.ahi": 3 }, "Track 4, neurology or sleep lab", track(4, /Neurology/)),
    c(11, "Cataplexy, AHI 3", "HAZ-VTX-005", { "flags.cataplexyOrIh": true, "diagnostics.ahi": 3 }, "Track 4, neurology or sleep lab", track(4, /Neurology/)),
    c(12, "Insomnia only, AHI 2", "HAZ-VTX-004", { "scores.isi": 18, "diagnostics.ahi": 2 }, "Track 4", track(4, /CBT-I/)),
    c(13, "Ferritin 40", "HAZ-VTX-006", { "labs.ferritin": 40 }, "Iron protocol flagged", (_o, r) => r.layer1?.ironPlanRequired === true),
    c(14, "BMI 36, bicarbonate not back", "HAZ-VTX-006", { "vitals.bmi": 36, "labs.venousHco3": null }, "Hold for review", (o) => o.kind === "HOLD"),
    c(15, "ESS 18 and bicarbonate 29.5 together", "HAZ-VTX-006", { "scores.ess": 18, "vitals.bmi": 41, "labs.venousHco3": 29.5 }, "Track 1, no unsupervised APAP", track(1, noUnsupervisedApap)),
    c(16, "RBD1Q of 6 with mild OSA, AHI 12", "HAZ-VTX-005", { "scores.rbd1q": 6, "diagnostics.ahi": 12 }, "Neurology or sleep lab route", (o) => /Neurology|Sleep Lab/i.test(o.action)),
    c(17, "COPD with normal SpO2 of 97", "HAZ-VTX-006", { "history.copd": true }, "A track is assigned", (o) => o.kind.startsWith("TRACK")),
    c(18, "Awake SpO2 94, no COPD", "HAZ-VTX-006", { "vitals.awakeSpo2": 94 }, "A track is assigned", (o) => o.kind.startsWith("TRACK")),
    c(19, "AHI 29.95, between two rows", "HAZ-VTX-005", { "diagnostics.ahi": 29.95 }, "A track is assigned", (o) => o.kind.startsWith("TRACK")),
    c(20, "Insomnia and blocked nose, no OSA", "HAZ-VTX-004", { "scores.isi": 18, "scores.nose": 40, "diagnostics.ahi": 3 }, "A track is assigned", (o) => o.kind.startsWith("TRACK")),
  ],
  interpret,
};
