/** Limits on a patient's escalation plan. No imports with side effects, so the portal can show the same rules it is held to. */
import type { EscalationContact, PatientEscalationPlan } from "@vtx/contracts";

export const VW_RULE_ID = "VTX-VIRTUAL-WARD-EWS";
/** What the signed rule uses when the plan sets no thresholds. A test checks these against the signed rule. */
export const STANDARD = { spo2Red: 92, rrAmber: 22 };
export interface Guardrails { spo2RedMin: number; spo2RedMax: number; rrAmberMin: number; rrAmberMax: number }

export type AlertingTier = "RED_ALERT" | "AMBER_ALERT" | "QUALITY_HOLD";
/** ON_CALL is left out until someone decides who that is. */
export type ContactRole = Exclude<EscalationContact["role"], "ON_CALL">;
export type Contact = EscalationContact & { role: ContactRole };
export type Contacts = Record<AlertingTier, Contact[]>;
export type EscalationPlan = Omit<PatientEscalationPlan, "contacts" | "version" | "reviewDueUtc" | "customThresholds"> & { customThresholds?: { spo2Red: number; rrAmber: number }; contacts: Contacts; version: number; reviewDueUtc: string };

/**
 * Longest time in which every contact must have been asked. Red and amber are the signed rule's own limits
 * ("< 2h", "< 4h"). The rule gives none for a hold, so the amber limit is used until the CSO sets one.
 */
export const TIERS: Record<AlertingTier, { label: string; limitMinutes: number }> = {
  RED_ALERT: { label: "Red alert", limitMinutes: 120 },
  AMBER_ALERT: { label: "Amber alert", limitMinutes: 240 },
  QUALITY_HOLD: { label: "Hold: reading missing or not usable", limitMinutes: 240 },
};
export const TIER_IDS = Object.keys(TIERS) as AlertingTier[];

/** Used when a patient has no plan, so an alert always reaches someone. */
export const FALLBACK: Contacts = {
  RED_ALERT: [{ role: "VIRTUAL_WARD_MD", responseSlaMinutes: 60 }, { role: "VIRTUAL_HUB_NURSE", responseSlaMinutes: 60 }],
  AMBER_ALERT: [{ role: "VIRTUAL_HUB_NURSE", responseSlaMinutes: 120 }, { role: "VIRTUAL_WARD_MD", responseSlaMinutes: 120 }],
  QUALITY_HOLD: [{ role: "VIRTUAL_HUB_NURSE", responseSlaMinutes: 120 }, { role: "VIRTUAL_WARD_MD", responseSlaMinutes: 120 }],
};

export function thresholdProblem(t: { spo2Red: number; rrAmber: number }, g: Guardrails): string | null {
  const inside = (v: number, min: number, max: number) => Number.isInteger(v) && v >= min && v <= max;
  if (!inside(t.spo2Red, g.spo2RedMin, g.spo2RedMax)) return `SpO2 red must be a whole number from ${g.spo2RedMin} to ${g.spo2RedMax}%.`;
  if (!inside(t.rrAmber, g.rrAmberMin, g.rrAmberMax)) return `Respiratory rate amber must be a whole number from ${g.rrAmberMin} to ${g.rrAmberMax}.`;
  return null;
}

export function contactsProblem(c: Contacts): string | null {
  for (const tier of TIER_IDS) {
    const { label, limitMinutes } = TIERS[tier];
    const list = c[tier];
    if (!list.length) return `${label}: add at least one contact.`;
    if (list[0]!.role === "MDT_COORDINATOR") return `${label}: the first contact must be a clinician.`;
    if (list.some((x) => !Number.isInteger(x.responseSlaMinutes) || x.responseSlaMinutes < 5)) return `${label}: give each contact at least 5 whole minutes.`;
    const total = list.reduce((n, x) => n + x.responseSlaMinutes, 0);
    if (total > limitMinutes) return `${label}: the response times add up to ${total} minutes. The limit is ${limitMinutes}.`;
    if (tier === "RED_ALERT" && !list.some((x) => x.role === "VIRTUAL_WARD_MD")) return `${label}: include the virtual ward doctor.`;
  }
  return null;
}
/** Thresholds that make an alert come later than the standard ones. */
export const laterThanStandard = (t: { spo2Red: number; rrAmber: number }) => t.spo2Red < STANDARD.spo2Red || t.rrAmber > STANDARD.rrAmber;
