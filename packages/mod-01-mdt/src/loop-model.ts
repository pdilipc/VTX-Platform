/**
 * The care loop: the eight steps an early warning signal goes through, and who holds it at each one.
 * Steps, wording and order are those of the V3.1 prototype. Pure functions and no imports with code, so the portal can use it.
 */
import type { WardPlan } from "./caseload-model.js";
import type { RehabSetup } from "./rehab-model.js";
import type { TeamRole } from "./roles.js";

export const STATIONS = {
  SIGNAL: { label: "EWS signal", letter: "E", what: "Early warning signal" }, NURSE: { label: "Nurse", letter: "N", what: "Nurse decides on the alert" },
  HCA: { label: "HCA", letter: "H", what: "Home spot check" }, BLOODS: { label: "Bloods", letter: "B", what: "Point-of-care bloods" },
  SBAR: { label: "SBAR", letter: "S", what: "SBAR to the GP" }, GP: { label: "GP", letter: "G", what: "Decision from the GP" },
  PHARMACY: { label: "Pharmacy", letter: "P", what: "Medicines check before the first dose" }, ACK: { label: "Ack", letter: "A", what: "Nurse acknowledges the plan" },
} as const;
export type Station = keyof typeof STATIONS;
export const STATION_IDS = Object.keys(STATIONS) as Station[];

/** Where the loop is. Each open phase is one task that one person holds. `roles`: who may be given it, the usual role first. */
export const PHASES = {
  DECIDE: { station: "NURSE", now: "Nurse to decide", task: "Decide on the overnight alert", roles: ["VIRTUAL_HUB_NURSE"], minutes: 60 },
  ASSIGN_CHECK: { station: "HCA", now: "Assign a spot check", task: "Assign a home spot check", roles: ["VIRTUAL_HUB_NURSE"], minutes: 60 },
  CHECK: { station: "HCA", now: "Spot check", task: "Home spot check", roles: ["HEALTHCARE_ASSISTANT", "COMMUNITY_NURSE", "SPECIALIST_NURSE"], minutes: 120 },
  DECIDE_BLOODS: { station: "BLOODS", now: "Decide on bloods", task: "Review the spot check and decide on bloods", roles: ["VIRTUAL_HUB_NURSE"], minutes: 60 },
  BLOODS: { station: "BLOODS", now: "Bloods", task: "Point-of-care bloods at home", roles: ["COMMUNITY_NURSE", "SPECIALIST_NURSE"], minutes: 60 },
  SBAR: { station: "SBAR", now: "Write SBAR", task: "Write the SBAR to the GP", roles: ["VIRTUAL_HUB_NURSE"], minutes: 60 },
  GP: { station: "GP", now: "GP decision", task: "Read the SBAR and decide the plan", roles: ["VIRTUAL_WARD_MD"], minutes: 60 },
  PHARMACY: { station: "PHARMACY", now: "Pharmacist check", task: "Medicines check before the first dose", roles: ["IP_PHARMACIST"], minutes: 120 },
  ACK: { station: "ACK", now: "Acknowledge plan", task: "Acknowledge the plan", roles: ["VIRTUAL_HUB_NURSE"], minutes: 60 },
} as const satisfies Record<string, { station: Station; now: string; task: string; roles: readonly TeamRole[]; minutes: number }>;
export type OpenPhase = keyof typeof PHASES;
export type Phase = OpenPhase | "CLOSED";

/** `note`: this reason needs a few words with it. */
export const DISMISS_REASONS = {
  ARTEFACT: { label: "Signal artefact or sensor out of place", note: false }, NOT_PATIENT: { label: "Reading not from this patient", note: false },
  KNOWN: { label: "Known cause, covered by the plan", note: true }, REVIEWED: { label: "Reviewed with the patient, no concern", note: true },
  MANAGED: { label: "Already managed in an open episode", note: false }, LIMIT: { label: "Threshold not right for this patient", note: false },
} as const;
export type DismissReason = keyof typeof DISMISS_REASONS;

export const DEVICES = {
  MOUTHLAB: { label: "MouthLab spot check", what: "Breathing, SpO2, blood pressure, pulse, temperature, 1-lead ECG" }, ECG: { label: "12-lead ECG", what: "Rhythm and ST changes" },
  URINE: { label: "Urine dipstick", what: "Leucocytes, nitrite, blood" }, GLUCOSE: { label: "Capillary glucose", what: "Fingerprick" },
} as const;
export type Device = keyof typeof DEVICES;

/** What the person confirms before the step can be sent. */
export const CONFIRM = {
  CHECK: ["Name and date of birth checked with the patient", "Readings checked with the patient present"],
  BLOODS: ["ReSPECT confirmed with the patient", "Sample and patient ID matched on the analyser"],
  PHARMACY: ["Dose checked against kidney function", "Interactions checked and any sick-day rules given", "Allergy confirmed and medicines list reconciled"],
} as const;

/** Why an Urgent alert may go back to Review. `check`: only with a spot check on record. `note`: say what the evidence is. */
export const CALM_REASONS = {
  REPEAT: { label: "Repeat reading", hint: "A spot check newer than the alert", check: true, note: false }, BASELINE: { label: "Within the patient's agreed baseline", hint: "Say which baseline, and who agreed it", check: true, note: true },
  DEVICE: { label: "Device or signal fault", hint: "Say what was wrong", check: false, note: true }, SEEN: { label: "Clinician assessed in person", hint: "Say who, and when", check: false, note: true },
} as const;
export type CalmReason = keyof typeof CALM_REASONS;
/** Going back to Review: a doctor signs first if the patient still scores, then the observations are repeated. */
export const CALM_STEPS = {
  COSIGN: { task: "Co-sign: back to Review?", role: "VIRTUAL_WARD_MD", minutes: 30 }, RECHECK: { task: "Recheck the observations", role: "VIRTUAL_HUB_NURSE", minutes: 60 },
} as const satisfies Record<string, { task: string; role: TeamRole; minutes: number }>;
export type CalmStep = keyof typeof CALM_STEPS;

export const OUTCOMES = {
  WARD: { label: "Infection monitoring ward", option: "Infection monitoring ward", note: "Stays at home. You are ward lead. Daily review", centre: "Monitoring ward" },
  HOME: { label: "Managed on the pathway", option: "Manage on the pathway", note: "Stays with the pathway team at home", centre: "On pathway" },
  HOSPITAL: { label: "Transferred to hospital", option: "Same-day hospital assessment", note: "Not safe for remote care", centre: "In hospital" },
  NO_ACTION: { label: "No further action", option: "", note: "", centre: "Back to monitoring" },
  DISMISSED: { label: "Dismissed with reason", option: "", note: "", centre: "Back to monitoring" },
} as const;
export type Outcome = keyof typeof OUTCOMES;
export const GP_OUTCOMES = ["WARD", "HOME", "HOSPITAL"] as const;

export interface Vitals { rr: number; spo2: number; spo2Scale: 1 | 2; oxygen: boolean; systolic: number; diastolic: number; pulse: number; consciousness: "ALERT" | "CVPU"; temperature: number }
export const VITAL_RANGES = { rr: [1, 80], spo2: [50, 100], systolic: [40, 300], diastolic: [20, 200], pulse: [20, 250], temperature: [25, 45] } as const;

export const NEWS2_LABELS = { rr: "Breathing rate", spo2: "SpO2", oxygen: "Air or oxygen", systolic: "Systolic blood pressure", pulse: "Pulse", consciousness: "Consciousness", temperature: "Temperature" } as const;
/** NEWS2 as published by the Royal College of Physicians (2017). Scale 2 is only for a patient with a prescribed 88 to 92% target. */
export function news2(v: Vitals): { total: number; parts: Record<keyof typeof NEWS2_LABELS, number>; band: "Low" | "Low to medium" | "Medium" | "High" } {
  const { rr, spo2: s, systolic: bp, pulse: p } = v, t = Math.round(v.temperature * 10) / 10;
  const scale2 = s <= 83 ? 3 : s <= 85 ? 2 : s <= 87 ? 1 : s <= 92 || !v.oxygen ? 0 : s <= 94 ? 1 : s <= 96 ? 2 : 3;
  const parts = {
    rr: rr <= 8 ? 3 : rr <= 11 ? 1 : rr <= 20 ? 0 : rr <= 24 ? 2 : 3,
    spo2: v.spo2Scale === 2 ? scale2 : s <= 91 ? 3 : s <= 93 ? 2 : s <= 95 ? 1 : 0,
    oxygen: v.oxygen ? 2 : 0,
    systolic: bp <= 90 ? 3 : bp <= 100 ? 2 : bp <= 110 ? 1 : bp <= 219 ? 0 : 3,
    pulse: p <= 40 ? 3 : p <= 50 ? 1 : p <= 90 ? 0 : p <= 110 ? 1 : p <= 130 ? 2 : 3,
    consciousness: v.consciousness === "ALERT" ? 0 : 3,
    temperature: t <= 35 ? 3 : t <= 36 ? 1 : t <= 38 ? 0 : t <= 39 ? 1 : 2,
  };
  const scores = Object.values(parts), total = scores.reduce((a, b) => a + b, 0);
  return { total, parts, band: total >= 7 ? "High" : total >= 5 ? "Medium" : scores.includes(3) ? "Low to medium" : "Low" };
}

export const BLOOD_TESTS = { lactate: { label: "Lactate", unit: "mmol/L" }, potassium: { label: "Potassium", unit: "mmol/L" }, sodium: { label: "Sodium", unit: "mmol/L" }, creatinine: { label: "Creatinine", unit: "µmol/L" }, ph: { label: "pH", unit: "" }, glucose: { label: "Glucose", unit: "mmol/L" } } as const;
export type BloodTest = keyof typeof BLOOD_TESTS;
export type Bloods = Record<BloodTest, number | null>;
/** The nurse at the bedside chooses this. VTX does not band the results: those limits are not confirmed by the clinical lead. */
export const BLOOD_BANDS = { GREEN: "In range", AMBER: "Amber", RED: "Red" } as const;

/** A check in the plan. Without a role it is done by the patient or a device, and VTX does not watch it yet. */
export interface PlanCheck { what: string; when: string; who: string; role: TeamRole | null; hours: number | null; /** UK hour of the day it is due, the first one at least `hours` from now. */ at?: number }
/** `days`: the longest it may run, for the picture of how far along it is. `review`: when the patient is next looked at. */
export interface LoopPlan { title: string; span: string; days: number; review: string; checks: PlanCheck[]; /** For a ward: what the ward plan starts with. */ ward?: Pick<WardPlan, "where" | "monitoring" | "worse" | "checks" | "criteria"> }
export interface Signal {
  title: string; rule: string; sinceUtc: string;
  readings: { label: string; value: string; unit: string; usual: string }[]; notMeasured: string; background: string;
  /** Something that waits for the outcome, and the task in the plan that settles it. */
  gate: { title: string; task: string } | null;
  /** Therapy the patient is having. The plan then starts the rehab decision instead of an ordinary task. */
  rehab?: RehabSetup;
  plans: Partial<Record<Outcome, LoopPlan>>;
  /** Made-up answers for the demo patient, offered as a button on each form. */
  example: LoopExample | null;
}
export interface LoopExample { checkNote: string; vitals: Vitals; deviceResults: Partial<Record<Device, string>>; visitNote: string; bloodsNote: string; bloods: Bloods; band: keyof typeof BLOOD_BANDS; bloodsResultNote: string; assessment: string; recommendation: string; gpNote: string; pharmacyNote: string }

export type LoopAct =
  | { kind: "DECIDE"; decision: "REVIEW" | "URGENT" | "DISMISS"; reason: DismissReason | null; note: string }
  | { kind: "ASSIGN_CHECK"; memberId: string; dueAt: string; devices: Device[]; note: string }
  | { kind: "CHECK"; vitals: Vitals; deviceResults: Partial<Record<Device, string>>; confirmed: string[]; note: string }
  | { kind: "NO_ACTION"; note: string }
  | { kind: "ASSIGN_BLOODS"; memberId: string; dueAt: string; note: string }
  | { kind: "SKIP_BLOODS"; note: string }
  | { kind: "BLOODS"; bloods: Bloods; band: keyof typeof BLOOD_BANDS; confirmed: string[]; note: string }
  | { kind: "SBAR"; situation: string; background: string; assessment: string; recommendation: string; respondBy: string; admit: boolean }
  | { kind: "GP"; outcome: (typeof GP_OUTCOMES)[number]; newMedicine: boolean; note: string }
  | { kind: "PHARMACY"; confirmed: string[]; note: string }
  | { kind: "ACK"; note: string }
  | { kind: "RED_FLAG"; note: string }
  | { kind: "CALM"; reason: CalmReason; note: string }
  | { kind: "COSIGN"; agree: boolean; note: string }
  | { kind: "RECHECK"; vitals: Vitals; note: string };
export type LoopEvent = { kind: "SIGNAL"; signal: Signal; pathway: string } | LoopAct;
export type ActKind = LoopAct["kind"];

/** What may be done in each phase. Calling 999 is allowed in all of them until the plan is being acknowledged. */
export const ALLOWED: Record<Phase, readonly ActKind[]> = {
  DECIDE: ["DECIDE"], ASSIGN_CHECK: ["ASSIGN_CHECK"], CHECK: ["CHECK"], DECIDE_BLOODS: ["ASSIGN_BLOODS", "SKIP_BLOODS", "NO_ACTION"], BLOODS: ["BLOODS"],
  SBAR: ["SBAR"], GP: ["GP"], PHARMACY: ["PHARMACY"], ACK: ["ACK"], CLOSED: [],
};
export const canCall999 = (p: Phase) => p !== "ACK" && p !== "CLOSED";
/** Beside the eight steps: they change how urgent the alert is, not where it is. */
export const isCalmAct = (k: ActKind): k is "CALM" | CalmStep => k === "CALM" || k in CALM_STEPS;
export const canCalm = (s: LoopState) => s.urgent && !s.calm && s.phase !== "CLOSED" && s.outcome !== "HOSPITAL";
/** Medium or high, or 3 in any one part: the scores that NEWS2 says need an urgent review. */
export const stillUnwell = (v: Vitals) => news2(v).band !== "Low";

export type StationState = "DONE" | "NOW" | "TODO" | "SKIPPED";
export interface LoopState { phase: Phase; urgent: boolean; admitted: boolean; outcome: Outcome | null; done: Partial<Record<Station, string>>; skipped: Station[]; /** Going back to Review, and what that waits for. */ calm: CalmStep | null; /** The newest full set of observations. */ vitals: Vitals | null }

/** The whole state comes from the recorded steps, so the picture can never disagree with the record. */
export function loopState(events: { event: LoopEvent; atUtc: string }[]): LoopState {
  const s: LoopState = { phase: "DECIDE", urgent: false, admitted: false, outcome: null, done: {}, skipped: [], calm: null, vitals: null };
  const skipOpen = (keep: Station[] = []) => { s.skipped = STATION_IDS.filter((x) => !s.done[x] && !keep.includes(x)); };
  for (const { event: e, atUtc } of events) {
    switch (e.kind) {
      case "SIGNAL": s.done.SIGNAL = e.signal.sinceUtc; break;
      case "DECIDE":
        s.done.NURSE = atUtc;
        if (e.decision === "DISMISS") { s.phase = "CLOSED"; s.outcome = "DISMISSED"; skipOpen(); } else { s.phase = "ASSIGN_CHECK"; s.urgent = e.decision === "URGENT"; }
        break;
      case "ASSIGN_CHECK": s.phase = "CHECK"; break;
      case "CHECK": s.done.HCA = atUtc; s.vitals = e.vitals; s.phase = "DECIDE_BLOODS"; break;
      case "NO_ACTION": s.phase = "CLOSED"; s.outcome = "NO_ACTION"; skipOpen(); break;
      case "ASSIGN_BLOODS": s.phase = "BLOODS"; break;
      case "SKIP_BLOODS": s.skipped.push("BLOODS"); s.phase = "SBAR"; break;
      case "BLOODS": s.done.BLOODS = atUtc; s.phase = "SBAR"; break;
      case "SBAR": s.done.SBAR = atUtc; s.phase = "GP"; s.admitted = e.admit; break;
      case "GP":
        s.done.GP = atUtc; s.outcome = e.outcome; s.admitted = e.outcome === "WARD"; if (e.outcome === "HOSPITAL") s.calm = null;
        if (e.newMedicine) s.phase = "PHARMACY"; else { s.skipped.push("PHARMACY"); s.phase = "ACK"; }
        break;
      case "PHARMACY": s.done.PHARMACY = atUtc; s.phase = "ACK"; break;
      case "RED_FLAG": s.urgent = true; s.calm = null; s.admitted = false; s.outcome = "HOSPITAL"; s.phase = "ACK"; skipOpen(["ACK"]); break;
      case "CALM": if (s.vitals && stillUnwell(s.vitals)) s.calm = "COSIGN"; else { s.calm = "RECHECK"; s.urgent = false; } break;
      case "COSIGN": s.calm = e.agree ? "RECHECK" : null; s.urgent = !e.agree; break;
      case "RECHECK": s.vitals = e.vitals; s.calm = null; s.urgent = stillUnwell(e.vitals); break;
      case "ACK": s.done.ACK = atUtc; s.phase = "CLOSED"; break;
    }
  }
  return s;
}
export const stationState = (s: LoopState, x: Station): StationState => (s.done[x] ? "DONE" : s.skipped.includes(x) ? "SKIPPED" : s.phase !== "CLOSED" && PHASES[s.phase].station === x ? "NOW" : "TODO");

/** Which step a note or message belongs to, so the thread can be filtered by pressing a step. Null: after the loop closed. */
export const stationOf = (p: Phase): Station | null => (p === "CLOSED" ? null : PHASES[p].station);

const bloodLine = (b: Bloods) => (Object.keys(BLOOD_TESTS) as BloodTest[]).filter((k) => b[k] !== null).map((k, i) => `${i || k === "ph" ? BLOOD_TESTS[k].label.toLowerCase().replace("ph", "pH") : BLOOD_TESTS[k].label} ${b[k]}${BLOOD_TESTS[k].unit ? ` ${BLOOD_TESTS[k].unit}` : ""}`).join(", ");
export const vitalLine = (v: Vitals) => `Temperature ${v.temperature} °C, SpO2 ${v.spo2}% on ${v.oxygen ? "oxygen" : "air"}, pulse ${v.pulse}, BP ${v.systolic}/${v.diastolic}, breathing ${v.rr}, ${v.consciousness === "ALERT" ? "alert" : "new confusion or not alert"}`;
/** One recorded step in words. */
export function describe(e: LoopEvent, name: (id: string) => string): { what: string; detail: string } {
  const list = (r: Partial<Record<Device, string>>) => Object.entries(r).map(([d, t]) => `${DEVICES[d as Device].label}: ${t}`).join(". ");
  switch (e.kind) {
    case "SIGNAL": return { what: e.signal.title, detail: e.signal.readings.map((r) => `${r.label} ${r.value}${r.unit ? ` ${r.unit}` : ""}`).join(", ") };
    case "DECIDE": return e.decision === "DISMISS" ? { what: "Dismissed", detail: DISMISS_REASONS[e.reason!].label } : { what: e.decision === "URGENT" ? "Escalated to Urgent" : "Acting on Review", detail: "" };
    case "ASSIGN_CHECK": return { what: "Spot check assigned", detail: `${name(e.memberId)}. ${e.devices.map((d) => DEVICES[d].label).join(", ")}` };
    case "CHECK": { const n = news2(e.vitals); return { what: `Spot check: NEWS2 ${n.total}, ${n.band.toLowerCase()}`, detail: [vitalLine(e.vitals), list(e.deviceResults)].filter(Boolean).join(". ") }; }
    case "NO_ACTION": return { what: "No further action", detail: "" };
    case "ASSIGN_BLOODS": return { what: "Bloods assigned", detail: name(e.memberId) };
    case "SKIP_BLOODS": return { what: "Bloods not needed", detail: "" };
    case "BLOODS": return { what: `Bloods: ${BLOOD_BANDS[e.band].toLowerCase()}`, detail: bloodLine(e.bloods) };
    case "SBAR": return { what: e.admit ? "Admitted to the Infection monitoring ward, SBAR sent" : "SBAR sent", detail: "" };
    case "GP": return { what: `GP decision: ${OUTCOMES[e.outcome].option}`, detail: e.newMedicine ? "New medicine prescribed" : "No new medicine" };
    case "PHARMACY": return { what: "Pharmacist check", detail: e.confirmed.join(". ") };
    case "RED_FLAG": return { what: "999 called", detail: "" };
    case "CALM": return { what: "Asked to go back to Review", detail: CALM_REASONS[e.reason].label };
    case "COSIGN": return e.agree ? { what: "Co-signed: back to Review", detail: "Recheck within 1 hour" } : { what: "Not co-signed: stays Urgent", detail: "" };
    case "RECHECK": { const n = news2(e.vitals); return { what: `Recheck: NEWS2 ${n.total}, ${n.band.toLowerCase()}. ${stillUnwell(e.vitals) ? "Urgent again" : "Stays at Review"}`, detail: vitalLine(e.vitals) }; }
    case "ACK": return { what: "Plan acknowledged, loop closed", detail: "" };
  }
}
