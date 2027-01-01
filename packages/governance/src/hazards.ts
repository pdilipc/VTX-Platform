/** Hazard register, from VTX-HAZ-004 v1.2. These ten are fixed. The CSO adds others while reviewing: see hazard-register.ts. No Node code here, so the portal can use it. */
export type RiskBand = "LOW" | "MODERATE" | "HIGH" | "UNACCEPTABLE";
export interface Risk { severity: number; likelihood: number; score: number; band: RiskBand }
/** `controls`: what keeps the risk down. Only on hazards the CSO added here; for the first ten it is in VTX-HAZ-004. */
export interface Hazard {
  id: string; situation: string; initial: Risk; residual: Risk; controls?: string;
  /** The register's wording in plain words, for the screens. Hazards added here are already plain. */
  plain?: string;
  /** True: a danger in the software itself. VTX controls it, so no pathway can. */
  software?: true;
}
export const plainly = (h: Hazard): string => h.plain ?? h.situation;
export interface NewHazard { situation: string; controls: string; initial: { severity: number; likelihood: number }; residual: { severity: number; likelihood: number } }

/** VTX-HAZ-004 section 1. The position is the score, from 1. */
export const SEVERITY = ["Minor", "Significant", "Considerable", "Major", "Catastrophic"];
export const LIKELIHOOD = ["Very low", "Low", "Medium", "High", "Very high"];

/** VTX-HAZ-004 section 1: 1-4 low, 5-9 moderate, 10-15 high, 16-25 unacceptable. */
export function risk(severity: number, likelihood: number): Risk {
  const score = severity * likelihood;
  return { severity, likelihood, score, band: score <= 4 ? "LOW" : score <= 9 ? "MODERATE" : score <= 15 ? "HIGH" : "UNACCEPTABLE" };
}

const rows: [id: string, situation: string, initial: [number, number], residual: [number, number], plain: string, software?: true][] = [
  ["HAZ-VTX-001", "Unauthorised or unverified edit to clinical decision table thresholds", [4, 3], [4, 1], "Somebody changes a rule without permission or checks", true],
  ["HAZ-VTX-002", "Missed same-day red flag for ESS ≥ 16, Group 2 driver or drowsy driving", [5, 3], [5, 1], "A same-day warning sign is missed, such as severe sleepiness or a drowsy driver"],
  ["HAZ-VTX-003", "Patient-specific SpO2 or respiratory rate target set outside safe bounds", [4, 3], [4, 1], "A patient's own oxygen or breathing limit is set outside the safe range"],
  ["HAZ-VTX-004", "Sleep restriction or abrupt taper when PHQ-4 ≥ 9 or bipolar/mania present", [5, 2], [5, 1], "Sleep is restricted, or a medicine reduced suddenly, in someone with severe anxiety or low mood, or bipolar disorder"],
  ["HAZ-VTX-005", "RBD1Q+, cataplexy or venous HCO3- > 27 mmol/L routed to a routine home pathway", [4, 3], [4, 1], "A serious sleep or breathing condition is sent down the routine home route"],
  ["HAZ-VTX-006", "Missing, null or malformed telemetry or biomarker evaluated silently as normal", [4, 3], [4, 1], "A missing or faulty reading is treated as normal"],
  ["HAZ-VTX-007", "Defect or vulnerability in third-party software (zen-engine, jdm-editor)", [4, 2], [4, 1], "A fault in software that VTX relies on", true],
  ["HAZ-VTX-008", "Loss of traceability between runtime decision, media and openEHR composition", [3, 3], [3, 1], "A decision cannot be traced back to its evidence", true],
  ["HAZ-VTX-009", "Wrong-patient media, magic-link spoofing or mixed staff and public channels", [4, 3], [4, 1], "Photos, links or messages reach the wrong patient or the wrong place", true],
  ["HAZ-VTX-010", "PIFU patient has red-flag deterioration or misses a CIFU milestone", [5, 3], [5, 1], "A patient gets worse, or misses a follow-up, and nobody notices"],
];

export const HAZARDS: Hazard[] = rows.map(([id, situation, i, r, plain, software]) => ({ id, situation, initial: risk(...i), residual: risk(...r), plain, ...(software && { software }) }));
