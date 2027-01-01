/** The five protocols of the V3.1 prototype, as draft text. Nothing here is a rule: VTX compares no reading with it. No imports with code, so the portal can use it. */
import type { RecordTab } from "./record.js";

/** What VTX does about a standard today, as built. Not what the prototype planned. */
export const IN_VTX = { YES: { icon: "✓", label: "VTX does this" }, PART: { icon: "!", label: "In part" }, NO: { icon: "○", label: "Not yet" } } as const;
export type InVtx = keyof typeof IN_VTX;
export interface Standard { area: string; standard: string; /** The prototype's "Enforced by". */ planned: string; now: InVtx; how: string }
export interface Matrix { title: string; note: string; rows: { level: "RED" | "AMBER" | "GREEN"; label: string; when: string; act: string }[] }
export interface Protocol { title: string; lead: string; owner: string; version: string; review: string; applies: string; rows: Standard[]; matrices: Matrix[] }
export const PROTOCOL_IDS = ["early", "poct", "rehab", "medicines", "mental-health"] as const;
export type ProtocolId = (typeof PROTOCOL_IDS)[number];

const s = (area: string, standard: string, planned: string, now: InVtx, how: string): Standard => ({ area, standard, planned, now, how });

const NEWS: Matrix = { title: "NEWS2 at spot check", note: "Scored from MouthLab or the fallback kit. Dozee alone does not give a full NEWS2.", rows: [
  { level: "RED", label: "High", when: "7 or more", act: "999 or emergency response. RN stays on the line. GP informed" },
  { level: "AMBER", label: "Medium", when: "5 to 6", act: "RN review now. POCT if criteria met. GP or UCR within 1 h" },
  { level: "AMBER", label: "Low to medium", when: "3 to 4, or any single parameter scoring 3", act: "RN review within 1 h. POCT if criteria met. Repeat NEWS2 in 1 to 2 h" },
  { level: "GREEN", label: "Low", when: "0 to 2 and no new concern", act: "Back to Dozee monitoring. Exit with reason code" },
] };
const PANEL: Matrix = { title: "POCT panel", note: "The RN never interprets alone: every band goes to the GP, UCR or 999 clinician by SBAR.", rows: [
  { level: "RED", label: "Emergency", when: "Lactate ≥4.0. K⁺ >6.0 or <2.8. Na⁺ >155 or <125. pH <7.30. Glucose <3.0 not responding", act: "999 unless ReSPECT excludes transfer. POCT slip to crew. Observations every 15 min" },
  { level: "AMBER", label: "Same day", when: "Lactate 2.0 to 3.9. K⁺ 5.5 to 6.0 or 2.8 to 3.2. Creatinine or urea >1.5× baseline. pCO₂ above baseline with pH ≥7.30", act: "GP, UCR or monitoring ward within 1 h. Prepare IV antibiotics, fluids or medicine hold. Repeat NEWS2 in 1 to 2 h" },
  { level: "GREEN", label: "Treat in place", when: "Lactate <2.0. Electrolytes and renal at baseline. pH 7.35 to 7.45", act: "Routine GP plan (such as oral antibiotics, fluids). Episode plan with scheduled checks" },
] };
const GP = "Dr K. Rao, Verada GP", REVIEW = "June 2027";

export const PROTOCOLS: Record<ProtocolId, Protocol> = {
  early: { title: "Early warning", lead: GP, owner: "Virtual Nurse hub lead", version: "0.1, draft", review: "Yearly", applies: "All pathways. Adults 18 and over, above 40 kg (Dozee intended use)", matrices: [NEWS, PANEL], rows: [
    s("Red flags", "Airway problem, chest pain, FAST positive, AVPU P or U, uncontrolled bleeding: 999 at any step. Never delay 999 for a test", "All steps", "YES", "Calling 999 can be recorded at every step of the care loop until the plan is being acknowledged"),
    s("1. Dozee trigger", "Sustained change against own baseline (2 h or more), or Dozee early warning breach. Baseline set over the first 7 to 14 days", "E3, E6", "NO", "No Dozee data reaches VTX. The alert in the example is made up"),
    s("1. Signal check", "Before any clinical step: in bed, signal quality, sensor position. Device fault: HCA fixes, episode ends", "E5", "PART", "The nurse can dismiss the alert with a reason. VTX receives no signal quality"),
    s("2. HCA spot check", "RN confirms, HCA visits within 2 h at home. MouthLab gives full NEWS2; fallback kit if no mouth seal. HCA records, does not interpret ECG", "Task to HCA", "YES", "The nurse gives the visit to a named person with a time. VTX works out NEWS2 from the readings typed in"),
    s("2. Exit", "NEWS2 0 to 2 and no new concern: back to Dozee monitoring", "Reason code", "PART", "The nurse can close the alert, and has to write why. VTX does not check the score first"),
    s("3. RN and POCT", "Run POCT only if all three: NEWS2 ≥3 (or one parameter scoring 3) with acute change; ReSPECT supports active care; result will change the plan", "L1", "PART", "The nurse decides, and writes why when bloods are not needed. VTX does not check the three conditions"),
    s("3. POCT bands", "Red, amber or green, from the action matrix below", "L2", "PART", "The nurse at the bedside chooses the band. VTX does not work it out"),
    s("4. GP decision", "SBAR with 72 h Dozee trend, MouthLab vitals and ECG, POCT panel, ReSPECT. Decision: home, monitoring ward or 999, recorded", "Task to GP", "PART", "The SBAR and the GP's decision are required steps. The 72 h trend and the ECG do not reach VTX"),
    s("De-escalation", "Urgent to Review only with evidence newer than the trigger and a reason code. Co-sign by Verada GP or shift senior when a rule set Urgent or the latest NEWS2 is still 5 or more. Recheck within 1 h; still abnormal: back to Urgent", "Co-sign, audit", "PART", "A reason is required, and a doctor co-signs when the latest NEWS2 is 5 or more, or one part scores 3. The recheck is due in 1 h. There is no shift senior role yet"),
    s("Pharmacist check", "Any new medicine from an episode decision: clinical pharmacist checks dose against kidney function, interactions and allergy, and reconciles the medicines list before the first dose. Nurse acknowledges the plan after the check", "Within 2 h, before first dose", "YES", "When the GP starts a new medicine, the nurse cannot acknowledge the plan until the pharmacist has confirmed all three checks. Due in 2 h"),
    s("Audit", "Every exit has a reason code: device fault, NEWS2 low, POCT green, GP decision. Reported monthly to the CSO", "Reports", "PART", "Every exit is recorded and counted on the Reports page. No monthly report is sent"),
  ] },
  poct: { title: "Point-of-care testing", lead: GP, owner: "R. Ahmed RN, POCT Lead Nurse", version: "0.1, draft", review: "Yearly", applies: "Every POCT test under the early warning protocol", matrices: [PANEL], rows: [
    s("Who tests", "Only named, competency-assessed RNs. Register kept by the POCT lead, renewed yearly", "Competency register", "PART", "Only nurses in the team directory can be given the test. There is no competency register yet"),
    s("Quality", "Internal quality control weekly; results blocked if QC has failed. Cartridge lot and expiry checked before use", "IQC log", "NO", "There is no quality control log yet"),
    s("Sample", "Venous or approved capillary sample, aseptic technique, analysed within 3 minutes", "SOP", "NO", "Done by the nurse. VTX does not record it"),
    s("Record", "Indication, cartridge lot, every result, SBAR discussion and outcome, written to the record", "POCT result", "PART", "Results, SBAR and outcome are recorded. The cartridge lot is not"),
    s("Interpretation", "The RN never interprets alone: every result goes to the GP, UCR or 999 clinician", "L2", "YES", "After bloods the next step is always the SBAR to the GP, unless 999 is called"),
    s("Audit", "Quarterly: tests run, bands, avoided admissions, cartridges used per episode", "Reports", "NO", "Not counted yet"),
  ] },
  rehab: { title: "Neurorehabilitation", lead: "Dr L. Osei, Neurorehab lead", owner: "J. Patel RN, Neurorehab nurse", version: "0.3, draft", review: REVIEW, applies: "Neurorehabilitation pathway", matrices: [], rows: [
    s("Eligibility", "Device therapy only if able to sit 45 min and rhythm stable", "Session readiness", "PART", "The lead decides if device sessions go on after an alert, and a session on hold cannot be started. VTX does not check sitting time or rhythm"),
    s("Measures", "Fugl-Meyer, ARAT, Nine-hole peg, 10-metre walk, Berg: baseline, every 4 weeks, before each MDT", "Schedule", "NO", "Measures are shown from the record. VTX does not schedule them"),
    s("Device reports", "Read by the Lead within 2 working days", "Task to Lead", "PART", "The technician's session report becomes a task for the lead, due in 2 working days. No device sends reports to VTX yet"),
    s("Patient videos", "Reviewed by PT or OT within 3 working days", "Task to therapist", "NO", "No videos reach VTX yet"),
    s("No progress", "No MCID gain on the main measure at 8 weeks: list for MDT", "MDT list rule", "PART", "A clinician can put the patient on the agenda. VTX does not do it by itself"),
    s("Session safety", "Readiness check fails: modify or defer, never proceed", "E3, session", "PART", "A check is required before the session, and a worrying reading needs a written reason. VTX does not block the session, because the limits are not confirmed"),
  ] },
  medicines: { title: "Medicines", lead: GP, owner: "R. Shah, Clinical Pharmacist", version: "0.2, draft", review: REVIEW, applies: "All pathways", matrices: [], rows: [
    s("Scope", "Every VTX patient. High-risk first: anticoagulants, insulin, diuretics, opioids", "", "PART", "The Medicines service lists the patients who need a pharmacist. VTX does not sort them by risk"),
    s("Reconciliation", "Any medicine change reconciled within 7 days", "P1", "PART", "It is a task for the pharmacist with a due time. VTX does not notice a change by itself"),
    s("Anticoagulant bloods", "U&E every 3 months if eGFR <60, every 6 months otherwise", "P1", "PART", "It is a task added by hand"),
    s("Renal doses", "eGFR falls ≥25% or crosses a dosing threshold: dose check", "K1", "NO", "VTX does not watch eGFR"),
  ] },
  "mental-health": { title: "Mental Health", lead: GP, owner: "Dr A. Mensah, Mental Health Practitioner", version: "0.2, draft", review: REVIEW, applies: "All pathways", matrices: [], rows: [
    s("Screening", "PHQ-9 and GAD-7 every 2 weeks via Isla", "Schedule", "NO", "No check-ins reach VTX yet"),
    s("Low mood", "PHQ-9 ≥10 or a rise ≥5: review within 7 days", "M1", "PART", "It is a task for the mental health practitioner with a due time. VTX does not read the score"),
    s("Risk", "PHQ-9 item 9 above 0: same-day clinician call, GP informed", "M2", "NO", "VTX does not read item 9. Staff must act on it themselves"),
    s("Missed screen", "No PHQ-9 for 4 weeks: reminder, then call", "E5", "NO", "VTX does not send reminders"),
  ] },
};
export const CSO = "L. Grant, Clinical Safety Officer";

/** How one patient stands against a protocol, as written in the record. `settledBy`: the episode whose work in VTX settles it, or SESSION for the rehab decision after the newest alert. */
export const CHECK_STATES = { OK: { icon: "✓", label: "On track", tone: "ok" }, CHECK: { icon: "!", label: "Check", tone: "warn" }, DUE: { icon: "!", label: "Due", tone: "warn" }, LISTED: { icon: "!", label: "Listed for MDT", tone: "warn" }, DECIDE: { icon: "!", label: "Decide", tone: "warn" } } as const;
export interface ProtocolCheck { area: string; now: string; state: keyof typeof CHECK_STATES; settledBy?: string }
export type ProtocolChecks = Partial<Record<ProtocolId, ProtocolCheck[]>>;
export const PROTOCOL_OF: Partial<Record<RecordTab, ProtocolId>> = { rehab: "rehab", medicines: "medicines", "mental-health": "mental-health" };
