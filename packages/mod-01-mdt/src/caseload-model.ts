/** What each pathway and service tracks, the monitoring wards and the 12-week cycle. Text is the V3.1 prototype's. No imports with code, so the portal can use it. */
import type { PathwayKey, TeamRole } from "./roles.js";

/** `measures`: for people to read. VTX does not check readings against them. */
export const PATHWAY_INFO: Record<PathwayKey, { conditions: string; team: string; measures: string[] }> = {
  sleep: { conditions: "Obstructive sleep apnoea, insomnia, nasal obstruction", team: "Sleep MDT", measures: ["AHI, ODI", "SpO2 awake", "Epworth", "ISI", "STOP-Bang", "PHQ-4", "NOSE", "Ferritin", "BMI"] },
  "virtual-ward": { conditions: "Readings checked at home against signed limits", team: "Virtual nurse hub and ward doctor", measures: ["SpO2", "Respiratory rate", "Heart rate"] },
  perioperative: { conditions: "Preoperative optimisation, recovery after surgery", team: "Perioperative MDT, with anaesthetic partner", measures: ["Optimisation: Hb, HbA1c, blood pressure, smoking", "DASI", "Fitness decision", "Pain", "Temperature", "Wound photos", "Steps", "Eating and drinking", "Readmission"] },
  respiratory: { conditions: "Obstructive sleep apnoea, COPD, asthma, bronchiectasis", team: "Respiratory MDT", measures: ["AHI, ODI", "CPAP nights of 4 h or more", "Mask leak", "Epworth", "CAT", "Exacerbations", "SpO2 against target", "Peak flow"] },
  cardiovascular: { conditions: "Heart failure, atrial fibrillation, hypertension", team: "Cardiovascular MDT", measures: ["Weight against dry weight", "Blood pressure against target", "Heart rate and rhythm", "NYHA class", "KCCQ-12", "Anticoagulation", "Titration step"] },
  "metabolic-renal": { conditions: "Type 1 and type 2 diabetes, chronic kidney disease", team: "Metabolic and Renal MDT", measures: ["CGM time in range", "Glucose below 4 mmol/L", "HbA1c", "eGFR and potassium", "Urine ACR", "Blood pressure", "Weight"] },
  "frailty-falls": { conditions: "Frailty, falls and near misses, night-time bed exits", team: "Frailty and Falls MDT, with Verada GP", measures: ["Clinical Frailty Scale", "Falls and near misses", "Night bed exits", "Timed Up and Go", "MUST", "4AT", "ReSPECT", "What matters to me"] },
  neurorehab: { conditions: "Stroke, Parkinson's, multiple sclerosis, acquired brain injury", team: "Neurorehabilitation MDT", measures: ["Therapy minutes against plan", "GAS", "COPM", "Modified Barthel, NEADL", "OCS", "FSS", "MAL", "EQ-5D-5L", "10-metre walk", "Berg Balance", "mRS, Fugl-Meyer (stroke)", "MDS-UPDRS III, ON/OFF diary (Parkinson's)", "MSIS-29, MFIS (MS)", "Mayo-Portland (brain injury)", "Falls"] },
  msk: { conditions: "Joints, back and soft tissue, after orthopaedic surgery", team: "Musculoskeletal MDT", measures: ["Pain 0 to 10", "MSK-HQ", "Oxford Hip and Knee", "EQ-5D-5L", "Range of movement", "Exercise adherence", "Return to work"] },
};

/** Work across every pathway. */
export const SERVICES = {
  medicines: { label: "Medicines", who: "Clinical pharmacist, all pathways", list: "Pharmacist worklist", measures: ["Reconciled within 7 days of a change", "High-risk medicines monitoring", "Renal dosing", "Adherence", "Bloods due", "Medicines calls"] },
  "mental-health": { label: "Mental Health", who: "Mental health clinician, all pathways", list: "Mental health worklist", measures: ["PHQ-9", "PHQ-9 item 9", "GAD-7", "GDS-15", "SADQ-10 (aphasia)"] },
} as const;
export type Service = keyof typeof SERVICES;
export const SERVICE_IDS = Object.keys(SERVICES) as Service[];

/**
 * Patients stay where they live. `leadRole` reviews, writes the plan and steps a patient down; `leadPathway` when it is always the lead of that pathway.
 * `at` and `days`: the round, in UK time. The limit, entry and return wording are the prototype's and wait for the clinical lead.
 */
export const WARDS = {
  infection: { label: "Infection", days: 7, leadRole: "VIRTUAL_WARD_MD", limit: 8, at: 11, round: "Daily review 11:00", covers: "Urinary, chest and surgical site infection", admit: "Suspected infection that can be treated where the patient lives", back: "Off antibiotics, NEWS2 below 3 for 48 h", criteria: ["Off antibiotics", "NEWS2 below 3 for 48 h"] },
  "heart-failure": { label: "Heart Failure and Fluid", days: 10, leadRole: "PATHWAY_LEAD", leadPathway: "cardiovascular", limit: 6, at: 12, round: "Daily review 12:00", covers: "Fluid overload, decompensation", admit: "Weight up 2 kg in 3 days, or new breathlessness", back: "Back to dry weight for 72 h", criteria: ["Back to dry weight for 72 h"] },
  arrhythmia: { label: "Arrhythmia", days: 7, leadRole: "PATHWAY_LEAD", leadPathway: "cardiovascular", limit: 4, at: 12, round: "Daily review 12:00", covers: "New or fast AF, palpitations", admit: "Heart rate over 110 at rest, or new AF", back: "Rate controlled for 72 h", criteria: ["Rate controlled for 72 h"] },
  mood: { label: "Mood and Fatigue", days: 14, leadRole: "MENTAL_HEALTH_PRACTITIONER", limit: 6, at: 14, on: ["Mon", "Wed", "Fri"], round: "Review 14:00 Mon, Wed, Fri", covers: "Depression, anxiety, post-stroke fatigue", admit: "PHQ-9 15 or more, item 9 above 0, or fatigue stopping rehab", back: "Safety plan in place, PHQ-9 falling", criteria: ["Safety plan in place", "PHQ-9 falling"] },
} as const satisfies Record<string, { label: string; days: number; leadRole: TeamRole; leadPathway?: PathwayKey; limit: number; at: number; on?: readonly string[]; round: string; covers: string; admit: string; back: string; criteria: readonly string[] }>;
export type Ward = keyof typeof WARDS;
export const WARD_IDS = Object.keys(WARDS) as Ward[];
/** One thing that has to be true before the patient goes back, and how it is now. */
export interface Criterion { what: string; value: string; met: boolean }
/** What the ward lead writes. `referredBy` and `acceptedBy` only when that happened before VTX held the stay. */
export interface WardPlan { where: string; treatment: string; monitoring: string; worse: string; score: string; checks: { what: string; when: string }[]; criteria: Criterion[]; referredBy?: string; acceptedBy?: string }
export const ADMISSION_REVIEW = "Review the ward admission and write the plan", DAILY_REVIEW = "Daily review by video or phone";
export const WARD_TASKS: readonly string[] = [ADMISSION_REVIEW, DAILY_REVIEW];
/** Who may admit a patient from a pathway they cover. */
export const ADMIT_ROLES: readonly TeamRole[] = ["VIRTUAL_HUB_NURSE", "SPECIALIST_NURSE", "PATHWAY_LEAD", "VIRTUAL_WARD_MD", "MENTAL_HEALTH_PRACTITIONER"];
/** Who may take a patient back onto a pathway they cover. */
export const ACCEPT_ROLES: readonly TeamRole[] = ["SPECIALIST_NURSE", "PATHWAY_LEAD", "VIRTUAL_HUB_NURSE"];

export const STAGES = { TRIAGE: "Triage", BASELINE: "Baseline", GOALS: "Goals", ACTIVE: "Active", MID_POINT: "Mid-point", STEP_DOWN: "Step-down" } as const;
export type Stage = keyof typeof STAGES;
export const STAGE_IDS = Object.keys(STAGES) as Stage[];
/** Pathways that run as a 12-week cycle, and who may move a patient to another stage. */
export const CYCLE_PATHWAYS: readonly PathwayKey[] = ["neurorehab"];
export const STAGE_ROLES: readonly TeamRole[] = ["SPECIALIST_NURSE", "PATHWAY_LEAD", "OCCUPATIONAL_THERAPIST", "PHYSIOTHERAPIST", "SPEECH_LANGUAGE_THERAPIST"];
