/**
 * Shared contracts between modules. Draft for MOD-10 S1 review.
 *
 * MOD-01 (care plan) owns the patient-level escalation plan.
 * MOD-02 (rules runtime) evaluates the CSO-signed pathway rule with it as input.
 * Field names match what the signed VW EWS v1.0 graph reads
 * (patient.hasCustomThresholds, patient.customThresholds.spo2Red / rrAmber).
 */

export type TenantId = string; // Verada Clinics Ltd is tenant 1 (D4)

export type AlertTier = "RED_ALERT" | "AMBER_ALERT" | "GREEN_STABLE" | "QUALITY_HOLD";

export interface PatientEscalationPlan {
  tenantId: TenantId;
  patientId: string;
  episodeId: string;
  pathwayRuleId: string; // e.g. "VTX-VIRTUAL-WARD-EWS"
  /** Inputs to the signed rule. Clamped by the CSO guardrail envelope at runtime. */
  hasCustomThresholds: boolean;
  customThresholds?: { spo2Red?: number; rrAmber?: number };
  /** Who is contacted for each tier, and how fast. Owned by MOD-01, not by the rule.
   *  In order: each contact has responseSlaMinutes to accept before the next one is asked. */
  contacts: Partial<Record<Exclude<AlertTier, "GREEN_STABLE">, EscalationContact[]>>;
  setBy: { name: string; registration: string; role: "RESPONSIBLE_CLINICIAN" };
  setAtUtc: string;
  /** Each change makes a new version. Older versions are kept. */
  version?: number;
  reviewDueUtc?: string;
  rationale: string;
}

export interface EscalationContact {
  role: "VIRTUAL_HUB_NURSE" | "VIRTUAL_WARD_MD" | "MDT_COORDINATOR" | "ON_CALL";
  userId?: string;
  responseSlaMinutes: number;
}

/** Input that MOD-02's runtime passes to the VW EWS graph. */
export interface VwEwsRuleInput {
  patient: { hasCustomThresholds: boolean; customThresholds?: { spo2Red?: number; rrAmber?: number } };
  telemetry: { spo2: number | null; rr: number | null; hr: number | null };
}

export function toVwEwsRuleInput(plan: PatientEscalationPlan, telemetry: VwEwsRuleInput["telemetry"]): VwEwsRuleInput {
  return {
    patient: {
      hasCustomThresholds: plan.hasCustomThresholds,
      ...(plan.customThresholds ? { customThresholds: plan.customThresholds } : {}),
    },
    telemetry,
  };
}

/** What MOD-02's runtime returns. MOD-01 routes the alert using the plan's contacts. */
export interface RuleEvaluationResult {
  ruleId: string;
  semanticVersion: string;
  verifiedJdmSha256: string;
  tier: AlertTier;
  guardrailStatus?: "CUSTOM_WITHIN_CSO_ENVELOPE" | "OUT_OF_BOUNDS_BLOCKED_ESCALATE_MD" | "STANDARD_PATHWAY_BASELINE";
  effectiveThresholds?: { spo2Red: number; rrAmber: number };
  evaluatedAtUtc: string;
  /** What the person receiving the alert needs to see. */
  telemetry?: VwEwsRuleInput["telemetry"];
  action?: string;
  cautions?: string[];
  ehrCompositionUid: string;
}

/**
 * EHR adapter (MOD-09). Stubbed in Phase A with an in-memory fake;
 * EHRbase implements the same interface later.
 */
export interface EhrAdapter {
  commitComposition(input: {
    tenantId: TenantId;
    patientId: string;
    templateId: string;
    actorProvenance: "CLINICIAN" | "PATIENT" | "CAREGIVER" | "VTX_HCA_APP" | "VTX_RUNTIME";
    content: Record<string, unknown>;
  }): Promise<{ compositionUid: string }>;
}
