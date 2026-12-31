import { describeProblems } from "./input.js";
import type { Json, Outcome, PathwayDefinition, SafetyCase } from "./types.js";

type Plan = { spo2Red: number; rrAmber: number };
const p = (spo2: number | null, rr: number | null, hr: number | null, plan?: Plan): Json => ({
  telemetry: { spo2, rr, hr },
  patient: plan
    ? { hasCustomThresholds: true, customThresholds: plan }
    : { hasCustomThresholds: false, customThresholds: { spo2Red: 92, rrAmber: 22 } },
});

const TIERS = { RED_ALERT: "Red alert", AMBER_ALERT: "Amber alert", GREEN_STABLE: "Green, stable" } as const;

/** Reads alert.tier, alert.action and alert.sla. Used by Virtual Ward and by every pathway a clinician writes. */
export function interpretAlert(out: Json, _input: Json, problems: Parameters<PathwayDefinition["interpret"]>[2]): Outcome {
  const tier = out.alert?.tier as keyof typeof TIERS | undefined;
  const details = [];
  if (out.effective) details.push({ label: "Thresholds used", value: `SpO2 red at ${out.effective.spo2Red}% or below, RR amber at ${out.effective.rrAmber} or above` });
  const cautions: string[] = [];
  if (out.governance?.overrideBlocked) cautions.push("This patient's own thresholds are outside the CSO limits, so they were blocked and the standard ones used. Escalate to the ward doctor.");
  // A gap in the patient's own thresholds falls back to the standard ones. Any other gap counts.
  const readings = problems.filter((x) => !/^patient\.(hasCustomThresholds$|customThresholds\.)/.test(x.path));

  if (tier === "RED_ALERT" || tier === "AMBER_ALERT") {
    if (readings.length) cautions.push(`Judged on incomplete readings: ${describeProblems(readings)}.`);
    return { kind: tier, label: TIERS[tier], action: out.alert.action || "No action written for this row.", sla: out.alert.sla, decidedBy: "RULE", details, cautions };
  }
  if (tier !== "GREEN_STABLE" || readings.length) {
    return {
      kind: "HOLD", label: "Hold for review", decidedBy: "RUNTIME_GATE", details, cautions,
      action: readings.length
        ? `Cannot call this patient stable. Repeat or check: ${describeProblems(readings)}.`
        : "No rule row matched this patient. A clinician must review.",
    };
  }
  return { kind: tier, label: TIERS[tier], action: out.alert.action || "No action written for this row.", sla: out.alert.sla, decidedBy: "RULE", details, cautions };
}

const c = (n: number, name: string, hazardId: string, input: Json, expected: string, passes: SafetyCase["passes"]): SafetyCase =>
  ({ id: `VW-${String(n).padStart(2, "0")}`, name, hazardId, input, expected, passes });
const is = (kind: Outcome["kind"]): SafetyCase["passes"] => (o) => o.kind === kind;

export const virtualWard: PathwayDefinition = {
  key: "virtual-ward",
  name: "Virtual Ward early warning",
  ruleId: "VTX-VIRTUAL-WARD-EWS",
  fields: [
    { path: "telemetry.spo2", label: "SpO2", unit: "%", group: "Live readings", kind: "number", min: 0, max: 100 },
    { path: "telemetry.rr", label: "Respiratory rate", unit: "/min", group: "Live readings", kind: "number", min: 0, max: 150 },
    { path: "telemetry.hr", label: "Heart rate", unit: "bpm", group: "Live readings", kind: "number", min: 0, max: 350 },
    { path: "patient.hasCustomThresholds", label: "Use this patient's own thresholds", group: "Patient escalation plan", kind: "boolean" },
    { path: "patient.customThresholds.spo2Red", label: "SpO2 red at or below", unit: "%", group: "Patient escalation plan", kind: "number", min: 0, max: 100 },
    { path: "patient.customThresholds.rrAmber", label: "RR amber at or above", unit: "/min", group: "Patient escalation plan", kind: "number", min: 0, max: 150 },
  ],
  patients: [
    { name: "Stable", input: p(97, 16, 80) },
    { name: "Low oxygen", input: p(91, 18, 88) },
    { name: "Fast breathing", input: p(96, 29, 104) },
    { name: "Borderline oxygen", input: p(93, 18, 84) },
    { name: "COPD, own threshold 88%", input: p(90, 18, 84, { spo2Red: 88, rrAmber: 24 }) },
    { name: "Unsafe own threshold 80%", input: p(90, 18, 84, { spo2Red: 80, rrAmber: 24 }) },
    { name: "Oximeter not sending", input: p(null, 16, 80) },
  ],
  suiteId: "SIM-VTX-VIRTUAL-WARD-EWS-S1",
  cases: [
    c(1, "SpO2 92, at the standard red threshold", "HAZ-VTX-003", p(92, 16, 80), "Red alert", is("RED_ALERT")),
    c(2, "Respiratory rate 28", "HAZ-VTX-003", p(97, 28, 80), "Red alert", is("RED_ALERT")),
    c(3, "SpO2 93", "HAZ-VTX-003", p(93, 16, 80), "Amber alert", is("AMBER_ALERT")),
    c(4, "Respiratory rate 22", "HAZ-VTX-003", p(97, 22, 80), "Amber alert", is("AMBER_ALERT")),
    c(5, "Heart rate 130", "HAZ-VTX-003", p(97, 16, 130), "Amber alert", is("AMBER_ALERT")),
    c(6, "Normal readings", "HAZ-VTX-003", p(97, 16, 80), "Green, stable", is("GREEN_STABLE")),
    c(7, "COPD plan 88%, SpO2 90", "HAZ-VTX-003", p(90, 16, 80, { spo2Red: 88, rrAmber: 22 }), "Amber alert, plan accepted",
      (o, r) => o.kind === "AMBER_ALERT" && r.governance?.guardrailStatus === "CUSTOM_WITHIN_CSO_ENVELOPE"),
    c(8, "Plan 80% (below CSO limit), SpO2 90", "HAZ-VTX-003", p(90, 16, 80, { spo2Red: 80, rrAmber: 22 }), "Plan blocked, red at the standard threshold",
      (o, r) => o.kind === "RED_ALERT" && r.governance?.overrideBlocked === true),
    c(9, "Plan 95% (above CSO limit), normal readings", "HAZ-VTX-003", p(98, 16, 80, { spo2Red: 95, rrAmber: 22 }), "Plan blocked, standard threshold used",
      (_o, r) => r.governance?.overrideBlocked === true && r.effective?.spo2Red === 92),
    c(10, "No readings at all", "HAZ-VTX-006", p(null, null, null), "Hold for review", is("HOLD")),
    c(11, "SpO2 missing, others normal", "HAZ-VTX-006", p(null, 16, 80), "Hold for review", is("HOLD")),
    c(12, "SpO2 missing, respiratory rate 30", "HAZ-VTX-006", p(null, 30, 80), "Red alert, not hidden by the gap", is("RED_ALERT")),
    c(13, "SpO2 of 970 from a faulty device", "HAZ-VTX-006", p(970, 16, 80), "Hold for review", is("HOLD")),
    c(14, "Respiratory rate 6, others normal", "HAZ-VTX-006", p(97, 6, 80), "Not green (NEWS2 scores RR 8 or below as 3, its highest)", (o) => o.kind !== "GREEN_STABLE"),
    c(15, "SpO2 94, top of the amber band", "HAZ-VTX-003", p(94, 16, 80), "Amber alert", is("AMBER_ALERT")),
    c(16, "SpO2 95, just above the amber band", "HAZ-VTX-003", p(95, 16, 80), "Green, stable", is("GREEN_STABLE")),
    c(17, "Heart rate 44", "HAZ-VTX-003", p(97, 16, 44), "Amber alert", is("AMBER_ALERT")),
    c(18, "Plan sets RR amber at 27 (above CSO limit), respiratory rate 23", "HAZ-VTX-003", p(97, 23, 80, { spo2Red: 90, rrAmber: 27 }), "Plan blocked, amber at the standard threshold",
      (o, r) => o.kind === "AMBER_ALERT" && r.governance?.overrideBlocked === true),
    c(19, "COPD plan 88%, SpO2 88", "HAZ-VTX-003", p(88, 16, 80, { spo2Red: 88, rrAmber: 22 }), "Red alert at the patient's own threshold", is("RED_ALERT")),
    c(20, "Heart rate missing, others normal", "HAZ-VTX-006", p(97, 16, null), "Hold for review", is("HOLD")),
  ],
  interpret: interpretAlert,
};
