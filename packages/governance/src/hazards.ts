/** Hazard register, from VTX-HAZ-004 v1.2. These ten are fixed. The CSO adds others while reviewing: see hazard-register.ts. No Node code here, so the portal can use it. */
export type RiskBand = "LOW" | "MODERATE" | "HIGH" | "UNACCEPTABLE";
export interface Risk { severity: number; likelihood: number; score: number; band: RiskBand }
/** `controls`: what keeps the risk down. Only on hazards the CSO added here; for the first ten it is in VTX-HAZ-004. */
export interface Hazard { id: string; situation: string; initial: Risk; residual: Risk; controls?: string }
export interface NewHazard { situation: string; controls: string; initial: { severity: number; likelihood: number }; residual: { severity: number; likelihood: number } }

/** VTX-HAZ-004 section 1. The position is the score, from 1. */
export const SEVERITY = ["Minor", "Significant", "Considerable", "Major", "Catastrophic"];
export const LIKELIHOOD = ["Very low", "Low", "Medium", "High", "Very high"];

/** VTX-HAZ-004 section 1: 1-4 low, 5-9 moderate, 10-15 high, 16-25 unacceptable. */
export function risk(severity: number, likelihood: number): Risk {
  const score = severity * likelihood;
  return { severity, likelihood, score, band: score <= 4 ? "LOW" : score <= 9 ? "MODERATE" : score <= 15 ? "HIGH" : "UNACCEPTABLE" };
}

const rows: [id: string, situation: string, initial: [number, number], residual: [number, number]][] = [
  ["HAZ-VTX-001", "Unauthorised or unverified edit to clinical decision table thresholds", [4, 3], [4, 1]],
  ["HAZ-VTX-002", "Missed same-day red flag for ESS ≥ 16, Group 2 driver or drowsy driving", [5, 3], [5, 1]],
  ["HAZ-VTX-003", "Patient-specific SpO2 or respiratory rate target set outside safe bounds", [4, 3], [4, 1]],
  ["HAZ-VTX-004", "Sleep restriction or abrupt taper when PHQ-4 ≥ 9 or bipolar/mania present", [5, 2], [5, 1]],
  ["HAZ-VTX-005", "RBD1Q+, cataplexy or venous HCO3- > 27 mmol/L routed to a routine home pathway", [4, 3], [4, 1]],
  ["HAZ-VTX-006", "Missing, null or malformed telemetry or biomarker evaluated silently as normal", [4, 3], [4, 1]],
  ["HAZ-VTX-007", "Defect or vulnerability in third-party software (zen-engine, jdm-editor)", [4, 2], [4, 1]],
  ["HAZ-VTX-008", "Loss of traceability between runtime decision, media and openEHR composition", [3, 3], [3, 1]],
  ["HAZ-VTX-009", "Wrong-patient media, magic-link spoofing or mixed staff and public channels", [4, 3], [4, 1]],
  ["HAZ-VTX-010", "PIFU patient has red-flag deterioration or misses a CIFU milestone", [5, 3], [5, 1]],
];

export const HAZARDS: Hazard[] = rows.map(([id, situation, i, r]) => ({ id, situation, initial: risk(...i), residual: risk(...r) }));
