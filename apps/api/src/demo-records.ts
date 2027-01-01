/**
 * Development only. The cases in the V3.1 prototype, as patient records, episodes and work. Text and numbers are the prototype's.
 * Dates are written as in the prototype, where today is 6 December 2026, and move so that its "today" is the day the data is loaded.
 */
import type { Db, StaffUser } from "@vtx/governance";
import { admitToWard, cancelTask, createTask, PATHWAY_IDS, PATHWAYS, recordsOf, recordStage, recordStepDown, saveRecord, WARDS, type Stage, type Ward, type PathwayKey, type PatientRecord, type RecordTable, type TeamRole } from "@vtx/mod-01-mdt";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const DAY = 86_400_000;
export const PROTOTYPE_TODAY = Date.UTC(2026, 11, 6);
export const ukClock = (d: Date) => Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(d).map((p) => [p.type, Number(p.value)])) as Record<"year" | "month" | "day" | "hour" | "minute", number>;

/** Moves every "6 Dec" in a text by `days`. "Mar 2019" has no day and stays. */
export function shiftDates(text: string, days: number): string {
  return text.replace(/\b(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) )?(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b(?: (\d{4}))?/g, (all, d: string, m: string, y: string | undefined) => {
    const month = MONTHS.indexOf(m);
    const to = new Date(Date.UTC(y ? Number(y) : month < 5 ? 2027 : 2026, month, Number(d)) + days * DAY);
    const weekday = /^[A-Z]/.test(all) ? `${new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(to)} ` : "";
    return `${weekday}${to.getUTCDate()} ${MONTHS[to.getUTCMonth()]}${y ? ` ${to.getUTCFullYear()}` : ""}`;
  });
}

export const shiftAll = <T>(x: T, days: number): T => JSON.parse(JSON.stringify(x), (_k, v) => (typeof v === "string" ? shiftDates(v, days) : v)) as T;

/** "6 Dec 06:58" (UK time, winter) as an instant on the moved calendar. The offset is read from the day itself, so it holds in summer. */
export function instant(text: string, days: number): string {
  const [, d, m, h, min] = /^(\d+) (\w+) (\d\d):(\d\d)$/.exec(text)!;
  const t = Date.UTC(2026, MONTHS.indexOf(m!), Number(d), Number(h), Number(min)) + days * DAY;
  const uk = ukClock(new Date(t));
  return new Date(t - (Date.UTC(uk.year, uk.month - 1, uk.day, uk.hour, uk.minute) - t)).toISOString();
}

const table = (title: string, columns: string[], rows: string[][], note?: string): RecordTable => ({ title, columns, rows, ...(note ? { note } : {}) });
const E3 = "EP-SYN-0017-E3";

const ARTHUR: PatientRecord = {
  flag: { level: "REVIEW", episodeRef: E3, why: "Overnight breathing rate 24 for 3 h 20 min (usual 16 to 18), heart rate 104 (usual 72 to 80). Second time in 7 nights." },
  facts: [
    { label: "Last contact", text: "4 Dec, phone, J. Patel RN. Well. Mild ankle swelling since amlodipine." },
    { label: "Devices at home", text: "Dozee under the mattress, FreeStyle Libre, home blood pressure cuff." },
    { label: "Mood", text: "PHQ-9 12, up from 6. GAD-7 8, up from 5." },
    { label: "Medicines", text: "5 active. Amlodipine not reconciled yet. eGFR due 10 Dec." },
  ],
  trend: { title: "Overnight breathing rate, 14 nights", unit: "a minute", usual: [16, 18], exampleLimit: 22,
    points: [17, 16, 17, 18, 17, 16, 17, 19, 21, 23, 19, 18, 20, 24].map((value, i) => ({ day: i < 8 ? `${23 + i} Nov` : `${i - 7} Dec`, value })) },
  worklist: [
    table("Neurorehabilitation", ["Minutes this week", "GAS goals", "Key measure", "Session"], [["95 of 135", "2 of 3 on track", "10-metre walk 0.42 to 0.61 m/s", "recoveriX 14:00, PT 15:30"]]),
    table("Cardiovascular", ["Key measure", "Next"], [["Heart rate 104 overnight. No blood pressure for 3 days. On apixaban", "Bloods 10 Dec"]]),
    table("Metabolic and Renal", ["Key measure", "Next"], [["Time in range 64%. eGFR 52, was 58", "eGFR 10 Dec"]]),
    table("Medicines", ["Item", "Detail", "Due"], [["Reconciliation", "Amlodipine 5 mg (GP, 29 Nov) not in the EPR. eGFR 52", "Today"]]),
    table("Mental Health", ["PHQ-9", "GAD-7", "Item 9", "Next"], [["12, was 6", "8", "0", "Review within 7 days"]]),
  ],
  tabs: {
    readings: [
      table("Readings", ["Measure", "Latest", "Usual or target", "Source"], [
        ["Breathing rate, overnight", "24 a minute for 3 h 20 min", "16 to 18", "Dozee, 6 Dec 06:58"],
        ["Heart rate, overnight", "104", "72 to 80", "Dozee, 6 Dec 06:58"],
        ["Glucose in range, 7 days", "64%", "Target 70% or more", "FreeStyle Libre, 6 Dec 07:05"],
        ["Low glucose, 7 days", "None", "Below 4 mmol/L", "FreeStyle Libre, 6 Dec 07:05"],
        ["Blood pressure", "No reading for 3 days. Last 134/82 on 3 Dec", "Target below 130/80", "Home cuff, taken by Arthur"],
        ["Combined score", "4", "Against his own usual readings. Heart rate counts double on bisoprolol", "Worked out in the prototype"],
      ]),
      table("Alerts, 30 days", ["When", "Alert", "Who acted", "Outcome"], [
        ["6 Dec 06:58", "Breathing rate 24 for 3 h 20 min, heart rate 104", "See the care loop", "Open"],
        ["2 Dec 06:40", "Breathing rate 23 for 2 h 10 min, heart rate 101", "J. Patel RN called at 08:50", "No signs of infection, pulse regular, watch for a repeat"],
        ["27 Nov 09:00", "Blood pressure cuff, no reading for 48 h", "A. Reid RN made a reminder call", "Reading at 11:20, 128/76"],
      ]),
      table("Not referred yet", ["Finding", "Result", "Where it could go"], [["Home sleep test (Sunrise), 28 Nov", "AHI 17.9, moderate sleep apnoea. STOP-Bang 5. Fatigue since the stroke", "Respiratory, Dr F. Hussain"]]),
    ],
    session: [
      table("Ready for therapy today?", ["Check", "Now"], [
        ["Overnight, Dozee", "! Breathing 24, heart rate 104. Above his usual"], ["Morning check-in", "No stroke symptoms, fatigue 4/10"], ["Temperature", "? Due at the 08:00 check"],
        ["Blood pressure", "? No reading for 3 days, last 134/82"], ["Pulse", "! 104, Dozee 06:58"], ["Glucose", "7.8 mmol/L at 07:30"], ["Sleep, Dozee", "5 h 10 min"], ["Pain", "2/10 at 07:30"], ["Falls since last session", "None reported"],
      ]),
      table("Sessions", ["When", "What", "Who"], [
        ["6 Dec 14:00", "recoveriX, session 14 of 25", "M. Clarke, OT"], ["6 Dec 15:30", "Physiotherapy", "K. Lewis, PT, at home"], ["Tue 8 Dec 14:00", "Occupational therapy, upper limb", "M. Clarke, OT, at home"],
        ["Wed 9 Dec 10:00", "recoveriX, session 15 of 25", "M. Clarke, OT"], ["Thu 10 Dec 11:00", "Physiotherapy", "K. Lewis, PT, at home"], ["Fri 11 Dec 10:00", "recoveriX, session 16 of 25", "M. Clarke, OT"],
      ], "recoveriX PRO, 13 of 25 done, Mon, Wed, Fri. PT and OT twice a week. Ends Wed 30 Dec. Therapy this week: 95 of 135 minutes."),
    ],
    care: [
      table("What matters to Arthur", ["Goal", "Now", "Progress"], [["Walk 400 m to the paper shop with a stick", "120 m with a frame", "On track"], ["Manage diabetes himself", "Scans his Libre, Jean doses metformin", "Some way to go"], ["Back to the allotment", "Seated potting from January", "Not started"]], "J. Patel RN, named nurse. Agreed with Arthur and Jean 18 Oct, review 18 Dec. Walk to the paper shop with a stick by February. Manage his diabetes himself again. Keep his allotment."),
      table("Neurorehabilitation", ["Goal", "Now", "Progress"], [["10-metre walk speed", "0.42 to 0.61 m/s", "On track"], ["Berg Balance", "31 to 38", "On track"], ["Fugl-Meyer lower limb", "Due week 6, not done", "! Overdue"]], "Dr L. Osei. Week 8 review 2 Dec, review 16 Dec. PT and OT 3 sessions a week, 135 minutes. Home exercise on other days."),
      table("Cardiovascular", ["Goal", "Now", "Progress"], [["Blood pressure below 130/80", "Last 134/82 on 3 Dec, none for 3 days", "! Gap"], ["Resting heart rate below 90", "72 to 80 by day", "On track"]], "Dr P. Mehta. Clinic 24 Nov, review at the MDT on 11 Dec. AF: apixaban 5 mg twice daily, bisoprolol 2.5 mg."),
      table("Metabolic and Renal", ["Goal", "Now", "Progress"], [["Time in range 70% or more", "64% over 7 days", "! Below target"], ["No glucose below 4 mmol/L", "None in 7 days", "On track"], ["eGFR stable", "52, was 58", "! Watch"]], "Dr K. Rao. GP review 20 Nov, review 18 Dec. Type 2 diabetes and CKD 3a. Metformin 500 mg twice daily, dose checked against eGFR."),
    ],
    medicines: [
      table("Current medicines", ["Medicine", "Dose", "Started", "GP / EPR / Arthur", "Flag", "Monitoring"], [
        ["Apixaban", "5 mg twice daily", "24 Oct 2026, stroke unit", "✓ / ✓ / ✓", "High risk, anticoagulant (AF)", "U&E, eGFR 10 Dec. Review 24 Apr"],
        ["Metformin", "500 mg twice daily", "Mar 2019, GP", "✓ / ✓ / ✓", "Renal dose check, eGFR 52. Stop if eGFR below 30", "eGFR 10 Dec, HbA1c Feb"],
        ["Atorvastatin", "80 mg at night", "11 Oct 2026, stroke unit", "✓ / ✓ / ✓", "Gene result SLCO1B1, muscle damage risk", "Muscle symptoms, lipids 12 Jan"],
        ["Amlodipine", "5 mg daily", "29 Nov 2026, GP", "✓ / – / not asked", "! New, not in the EPR", "Blood pressure, ankle swelling. Review 29 Dec"],
        ["Paracetamol", "1 g up to 4 times daily, as needed", "Reported by Arthur", "– / – / ✓", "Reported by Arthur", ""],
      ], "Bisoprolol 2.5 mg is in his cardiovascular plan but not in this list. That gap is in the prototype, and the pharmacist should settle it."),
      table("Stopped medicines", ["Medicine", "Dose", "From", "To", "Why", "By"], [
        ["Aspirin", "300 mg daily", "10 Oct 2026", "24 Oct 2026", "Planned: 14 days after the stroke, then apixaban", "Stroke unit"],
        ["Codeine", "30 mg as needed", "28 Oct 2026", "2 Nov 2026", "No effect, CYP2D6 poor metaboliser", "GP, on pharmacist advice"],
        ["Ramipril", "5 mg daily", "Jun 2018", "20 Nov 2026", "Dry cough, replaced by amlodipine 29 Nov", "GP"],
        ["Gliclazide", "80 mg twice daily", "Feb 2020", "12 Oct 2026", "Risk of low glucose after the stroke", "Stroke unit"],
      ]),
      table("Gene results, 18 Oct 2026", ["Gene", "Result", "Meaning", "Now"], [
        ["CYP2D6", "Poor metaboliser", "Codeine and tramadol do not work, avoid", "Codeine stopped 2 Nov"], ["CYP2C19", "Intermediate metaboliser", "Affects clopidogrel and some SSRIs (sertraline, citalopram)", "Note for any antidepressant"],
        ["SLCO1B1", "Decreased function", "Higher statin muscle damage risk at high dose", "Atorvastatin 80 mg, pharmacist review"], ["CYP2C9, VKORC1", "Normal", "Warfarin dosing standard", "Not on warfarin"],
      ]),
      table("Taking them, and what is due", ["Item", "Detail"], [["Missed doses, 7 days", "Apixaban: 1 missed (3 Dec). Others: none"], ["Bloods", "U&E, eGFR 10 Dec. Lipids 12 Jan"], ["Medicines call", "Next 9 Dec, R. Shah. Last 25 Nov"]]),
    ],
    "mental-health": [
      table("Scores", ["Measure", "8 Nov", "22 Nov", "6 Dec", "Band"], [["PHQ-9, depression", "6", "9", "12", "Moderate (10 to 14)"], ["PHQ-9 item 9, thoughts of self-harm", "0", "0", "0", "Not at all"], ["GAD-7, anxiety", "5", "7", "8", "Mild (5 to 9)"]], "Check-in every 2 weeks. Next 20 Dec."),
      table("Background", ["Item", "Detail"], [["Context", "Stroke 8 weeks ago. AF, diabetes, CKD. No previous mental health history"], ["Before any SSRI", "Check CYP2C19, intermediate metaboliser"], ["Communication", "No aphasia. PHQ-9 and GAD-7 suitable"], ["Support in place", "None yet. Own GP not informed"]]),
    ],
    rehab: [
      table("12-week cycle 1, week 8", ["Step", "When", "What happened", "Who"], [
        ["✓ Triage and safety gate", "14 Oct", "No red flags. FRAT 2, medium. Isla and home kit ready. Jean agreed to the carer role", "J. Patel RN"],
        ["✓ Baseline assessment", "16 Oct", "Modified Barthel 65/100, NEADL 24/66, attention and praxis impaired, FSS 4.8, MAL 1.6, COPM performance 3.2 and satisfaction 2.8", "M. Clarke, 70 min video"],
        ["✓ Goals and care plan", "23 Oct", "4 goals with GAS. Programme of 135 therapy minutes a week with fatigue pacing. Plan shared with Arthur, Jean and Dr P. Lane", "Dr L. Osei with Arthur and Jean"],
        ["✓ Mid-point review", "25 Nov", "82% of planned minutes. 2 of 4 goals on track. Carer burden 14, mild. FES added to recoveriX", "Dr L. Osei, MDT"],
        ["Now: active delivery", "Weeks 2 to 12", "95 of 135 minutes this week. Exercises 6 of 7 days. Weekly video OT", "M. Clarke weekly"],
        ["Next: outcome and step-down", "Wed 6 Jan", "Measure again. Goals met: summary to GP and family. Ongoing need: next cycle or specialist MDT", "Dr L. Osei, M. Clarke"],
      ]),
      table("Outcome measures", ["Measure", "Baseline", "Latest", "Change", "Meaning", "Next"], [
        ["Fugl-Meyer upper limb (0 to 66)", "24", "31", "+7", "Below the smallest change that matters (9 to 10)", "8 Dec"], ["ARAT (0 to 57)", "12", "27", "+15", "Meaningful (12 to 17)", "8 Dec"],
        ["Nine-hole peg, right hand", "Unable", "96 s", "Now able", "Improving. Left hand 22 s", "8 Dec"], ["10-metre walk", "0.42 m/s", "0.61 m/s", "+0.19", "Meaningful (0.16)", "15 Dec"], ["Berg Balance (0 to 56)", "38", "44", "+6", "Above measurement error (5)", "15 Dec"],
      ], "Baseline 13 Oct. The care plan gives Berg as 31 to 38. That difference is in the prototype."),
      table("Device reports", ["Report", "Date", "Course", "Therapist's line", "Read"], [
        ["recoveriX PRO, training", "1 Dec", "Session 12 of 25", "Max accuracy 88%, right and left imagery separable", "Dr L. Osei"], ["SynPhNe, progress", "29 Nov", "Sessions 1 to 12", "Less right-hand tightness, trunk compensation remains", "Dr L. Osei"], ["SynPhNe, baseline", "14 Oct", "Baseline", "Flexor co-contraction, right-hand compensation", "Dr L. Osei"],
      ]),
      table("From Arthur", ["Item", "Received", "Result", "Review"], [
        ["Video: reach, grasp, cup to mouth", "3 Dec", "1 min 12 s", "OT: trunk lean, use for goal 2"], ["Video: sit to stand, 5 times", "5 Dec", "48 s. Arthur asked about knee pain", "! Waiting for PT review by 9 Dec"], ["Stroke Impact Scale (SIS-16)", "1 Dec", "52 to 61 of 100", "Scored"],
        ["EQ-5D-5L", "1 Dec", "EQ VAS 55 to 65", "Scored"], ["Experience of care", "4 Dec", "4 of 5. \"Calls come at different times\"", "J. Patel RN fixed the call slot at 09:00"],
      ]),
    ],
  },
  // As in the prototype. The standards themselves are in protocols-model.ts.
  checks: {
    rehab: [
      { area: "Eligibility", now: "AF, heart rate 104 overnight. Rhythm check before the next recoveriX session", state: "CHECK" },
      { area: "Measures", now: "Next set due 8 Dec, before the MDT on 10 Dec", state: "OK" },
      { area: "Device reports", now: "All read", state: "OK" },
      { area: "Patient videos", now: "Sit to stand, 5 Dec. Review due 9 Dec", state: "DUE" },
      { area: "No progress", now: "Fugl-Meyer up 7, below the MCID at 8 weeks. Listed for 10 Dec", state: "LISTED" },
      { area: "Session safety", now: "Overnight alert today. The physiotherapy session at 10:30 needs a decision", state: "DECIDE", settledBy: "SESSION" },
    ],
    medicines: [
      { area: "Scope", now: "5 active medicines. Apixaban is high risk, bisoprolol is in his cardiovascular plan", state: "OK" },
      { area: "Reconciliation", now: "Amlodipine started 29 Nov, not reconciled", state: "DUE", settledBy: "EP-SYN-0017-P1" },
      { area: "Anticoagulant bloods", now: "eGFR 52. U&E due 10 Dec", state: "DUE", settledBy: "EP-SYN-0017-BLOODS" },
      { area: "Renal doses", now: "eGFR 58 to 52. Apixaban criteria checked", state: "OK" },
    ],
    "mental-health": [
      { area: "Screening", now: "Last 6 Dec, next 20 Dec", state: "OK" },
      { area: "Low mood", now: "PHQ-9 12, up 6. Review by 13 Dec", state: "DUE", settledBy: "EP-SYN-0017-M1" },
      { area: "Risk", now: "Item 9 scored 0", state: "OK" },
      { area: "Missed screen", now: "Not missed", state: "OK" },
    ],
  },
  examplePlan: {
    heading: "Version 2. In the prototype, signed by Dr K. Rao on 28 Nov, review 28 Dec.",
    rules: [
      { id: "E1", level: "Urgent", when: "Systolic blood pressure 170 or more, or 95 or less", action: "Virtual Nurse calls within 30 min. Verada GP the same hour", source: "Neurorehabilitation, Cardiovascular" },
      { id: "E2", level: "Urgent", when: "New weakness, speech or facial change", action: "999. Virtual Nurse informs the Verada GP", source: "Neurorehabilitation" },
      { id: "E3", level: "Review", when: "Overnight breathing rate 22 or more for over 2 h, and heart rate 100 or more", action: "Pathway nurse calls by 09:00. Verada GP if temperature 38°C or more, or breathless", source: "All" },
      { id: "E4", level: "Review", when: "Glucose below 4 mmol/L twice in 7 days", action: "Diabetes nurse calls within 1 working day", source: "Metabolic and Renal" },
      { id: "E5", level: "No data", when: "A reading the plan needs is missing beyond its window", action: "Virtual Nurse contacts the patient. Cannot be called stable", source: "All" },
      { id: "E6", level: "Review", when: "Combined score 3 or more against his own usual readings (heart rate counts double on a beta-blocker)", action: "Pathway nurse calls the same day. Verada GP sets the weights", source: "All" },
      { id: "K1", level: "Review", when: "eGFR falls 25% or more from baseline", action: "Verada GP review. Pharmacist checks renal doses", source: "Metabolic and Renal" },
      { id: "F1", level: "Review", when: "Any fall without injury", action: "Falls review the same day. Therapy on hold until reviewed", source: "Frailty and Falls" },
      { id: "L1", level: "Review", when: "Spot-check NEWS2 3 or more (or one reading scoring 3) with acute change, and ReSPECT supports active care", action: "Trained RN runs the blood panel. Never delays 999", source: "Early warning" },
      { id: "L2", level: "Urgent", when: "Blood panel red: lactate 4 or more, potassium above 6.0 or below 2.8, sodium above 155 or below 125, pH below 7.30", action: "999. Amber goes to the GP or urgent community response within 1 h", source: "Early warning" },
      { id: "M1", level: "Review", when: "PHQ-9 10 or more, or a rise of 5 or more", action: "Mental health review within 7 days", source: "Mental Health" },
      { id: "M2", level: "Urgent", when: "PHQ-9 item 9 above 0", action: "Clinician calls the same day. Verada GP informed", source: "Mental Health" },
      { id: "M3", level: "Review", when: "GAD-7 10 or more", action: "Mental health review within 7 days", source: "Mental Health" },
      { id: "P1", level: "Review", when: "Medicine change not reconciled in 7 days, or anticoagulant bloods overdue", action: "Pharmacist review within 2 working days", source: "Medicines" },
      { id: "P2", level: "Review", when: "A medicine conflicts with a gene result", action: "Pharmacist review before the next dose", source: "Medicines" },
    ],
    merge: "Merged on 28 Nov: overnight breathing limit, Neurorehabilitation 24 and Cardiovascular 22, became 22.",
  },
  episodes: [
    { episodeRef: E3, title: "Overnight breathing and heart rate above his usual", outcome: null, steps: [
      { atUtc: "6 Dec 02:10", what: "Breathing rate rose above his usual 16 to 18", by: "Dozee, under the mattress", holder: null },
      { atUtc: "6 Dec 05:30", what: "Breathing rate had been 24 for 3 h 20 min, heart rate 104", by: "Dozee, under the mattress", holder: null },
      { atUtc: "6 Dec 06:58", what: "Night's readings received and flagged for a nurse. Second time in 7 nights", by: "VTX, as in the prototype", holder: "Virtual Nurse hub" },
    ], planned: [
      { title: "Check the overnight alert and decide: confirm, escalate or dismiss", role: "VIRTUAL_HUB_NURSE" },
      { title: "Call Arthur: cough, fever, breathlessness, palpitations", role: "SPECIALIST_NURSE" },
      { title: "Home spot check with MouthLab: full NEWS2, ECG, temperature", role: "HEALTHCARE_ASSISTANT" },
      { title: "Point-of-care bloods at home, then SBAR to the GP", role: "COMMUNITY_NURSE" },
      { title: "Decide the plan from the SBAR: home, monitoring ward or hospital", role: "VIRTUAL_WARD_MD" },
      { title: "Check any new medicine before the first dose", role: "IP_PHARMACIST" },
      { title: "recoveriX and PT: pause, change or continue?", role: "PATHWAY_LEAD" },
      { title: "Acknowledge the plan and tell Arthur and Jean", role: "VIRTUAL_HUB_NURSE" },
    ] },
    { episodeRef: "EP-SYN-0017-E5", title: "No blood pressure reading for 3 days", outcome: null, steps: [
      { atUtc: "3 Dec 08:05", what: "Last reading received, 134/82", by: "Arthur, home cuff", holder: null },
      { atUtc: "6 Dec 08:05", what: "No reading for 3 days", by: "VTX, as in the prototype", holder: "Virtual Nurse hub" },
    ], planned: [{ title: "Get a blood pressure reading from Arthur", role: "VIRTUAL_HUB_NURSE" }, { title: "Home visit: take a blood pressure reading", role: "HEALTHCARE_ASSISTANT" }] },
    { episodeRef: "EP-SYN-0017-P1", title: "Amlodipine not reconciled", outcome: null, steps: [
      { atUtc: "29 Nov 10:00", what: "Started amlodipine 5 mg daily", by: "Dr P. Lane, own GP", holder: null }, { atUtc: "6 Dec 06:00", what: "In the GP record but not in the EPR", by: "GP Connect", holder: "Clinical pharmacist" },
    ], planned: [{ title: "Reconcile amlodipine (GP 29 Nov, not in the EPR) and check bisoprolol", role: "IP_PHARMACIST" }] },
    { episodeRef: "EP-SYN-0017-M1", title: "Mood score rising", outcome: null, steps: [{ atUtc: "6 Dec 07:10", what: "PHQ-9 12 (was 6), GAD-7 8, item 9 scored 0", by: "Arthur, check-in", holder: "Mental health practitioner" }],
      planned: [{ title: "Book a mood review: PHQ-9 12, up from 6", role: "MENTAL_HEALTH_PRACTITIONER" }] },
    { episodeRef: "EP-SYN-0017-E3-1", title: "Overnight breathing and heart rate, first time", outcome: "No signs of infection, pulse regular. Watch for a repeat.", planned: [], steps: [
      { atUtc: "2 Dec 06:40", what: "Breathing rate 23 for 2 h 10 min, heart rate 101", by: "Dozee, under the mattress", holder: "Virtual Nurse hub" },
      { atUtc: "2 Dec 07:05", what: "Confirmed and passed to the named nurse", by: "Virtual Nurse hub", holder: "J. Patel RN" },
      { atUtc: "2 Dec 08:50", what: "Called Arthur. No signs of infection, pulse regular", by: "J. Patel RN", holder: null },
    ] },
    { episodeRef: "EP-SYN-0017-E5-1", title: "Blood pressure cuff, no reading for 48 h", outcome: "Reading received, 128/76.", planned: [], steps: [
      { atUtc: "27 Nov 09:00", what: "No reading for 48 h", by: "VTX, as in the prototype", holder: "Virtual Nurse hub" },
      { atUtc: "27 Nov 09:30", what: "Reminder call", by: "A. Reid RN", holder: "A. Reid RN" },
      { atUtc: "27 Nov 11:20", what: "Reading received, 128/76", by: "Arthur, home cuff", holder: null },
    ] },
  ],
};

interface Work { title: string; role: TeamRole; pathway: PathwayKey; hours: number; urgent?: true }
interface Case {
  ref: string;
  /** The prototype's caseload row: columns and values. */
  rows: [pathway: string, columns: string[], values: string[]][];
  flag?: { level: "URGENT" | "REVIEW" | "NO_DATA"; why: string; at: string; by: string; holder: string };
  ward?: string[]; work?: Work[];
}
const w = (title: string, role: TeamRole, pathway: PathwayKey, hours: number, urgent?: true): Work => ({ title, role, pathway, hours, ...(urgent ? { urgent } : {}) });
const NEURO = ["Minutes this week", "GAS goals", "Key measure", "Session"], KEY = ["Key measure", "Next"], MOOD = ["PHQ-9", "GAD-7", "Item 9", "Next"], MEDS = ["Item", "Detail", "Due"];

const OTHERS: Case[] = [
  { ref: "SYN-0008", rows: [["Cardiovascular", KEY, ["Blood pressure 172/98, target below 130/80", "Verada GP today"]], ["Medicines", MEDS, ["Medicines review", "172/98 on 3 antihypertensives", "Today, with own GP"]]],
    flag: { level: "URGENT", why: "Blood pressure 172/98 at 06:00, usually 130s/80s.", at: "6 Dec 06:00", by: "Priya, home cuff", holder: "S. Okafor RN" },
    work: [w("Repeat the blood pressure", "COMMUNITY_NURSE", "cardiovascular", 1, true), w("Medicines review with her own GP", "IP_PHARMACIST", "cardiovascular", 6)] },
  { ref: "SYN-0006", rows: [["Respiratory", KEY, ["SpO2 87%, target 88 to 92. CAT 24, was 18", "Call today"]], ["Mental Health", MOOD, ["16, was 11", "9", "1", "Same-day call by 12:00"]]],
    flag: { level: "URGENT", why: "PHQ-9 item 9 (thoughts of self-harm) scored 1 at the 07:10 check-in.", at: "6 Dec 07:10", by: "Margaret, check-in", holder: "Dr A. Mensah" },
    ward: ["Mood and Fatigue, day 1 of 14", "PHQ-9 item 9 scored 1", "Same-day call and safety plan, Dr A. Mensah"],
    work: [w("Call Margaret today: item 9 scored 1. Agree a safety plan", "MENTAL_HEALTH_PRACTITIONER", "respiratory", 4, true)] },
  { ref: "SYN-0018", rows: [["Cardiovascular", KEY, ["Weight +2.1 kg in 3 days", "Reweigh 10:00"]], ["Frailty and Falls", KEY, ["2 falls in 30 days, 4 bed exits a night", "Falls review Thursday"]], ["Medicines", MEDS, ["Titration", "Bisoprolol step 3 of 4, weight rising", "Friday"]]],
    flag: { level: "REVIEW", why: "Weight up 2.1 kg in 3 days from dry weight.", at: "6 Dec 05:50", by: "Ellen, home scales", holder: "M. Evans RN" },
    ward: ["Heart Failure and Fluid, day 1 of 10", "+2.1 kg in 3 days, diuretic increased", "Morning weight and call, Virtual Nurse"],
    work: [w("Weight recheck and fluid call", "SPECIALIST_NURSE", "cardiovascular", 2), w("Bisoprolol titration review", "IP_PHARMACIST", "cardiovascular", 96), w("Sign escalation plan version 4", "PATHWAY_LEAD", "cardiovascular", 98)] },
  { ref: "SYN-0004", rows: [["Frailty and Falls", KEY, ["Bed sensor offline since 05:10", "Device check 08:00"]]], flag: { level: "NO_DATA", why: "Bed sensor offline. No reading for 2 h 30 min.", at: "6 Dec 05:10", by: "Dozee, under the mattress", holder: "A. Reid RN" },
    work: [w("Device check and call note", "VIRTUAL_HUB_NURSE", "frailty-falls", 1), w("Replace the bed sensor", "HEALTHCARE_ASSISTANT", "frailty-falls", 5)] },
  { ref: "SYN-0010", rows: [["Respiratory", KEY, ["CPAP 4 h or more on 7 of 7 nights, Epworth 6", "Review January"]]], work: [w("MDT preparation: spirometry and oximetry", "SPECIALIST_NURSE", "respiratory", 72)] },
  { ref: "SYN-0019", rows: [["Neurorehabilitation", NEURO, ["120 of 135", "3 of 3 on track", "10-metre walk 0.80 to 0.92 m/s", "OT 09:30"]]] },
  { ref: "SYN-0009", rows: [["Perioperative", KEY, ["Pain 3/10, steps 2,400 (target 2,000)", "Wound photo Tuesday"]]], ward: ["Infection, day 2 of 7", "Surgical site: redness, temperature 37.9", "Wound photo and temperature, Virtual Nurse"] },
  { ref: "SYN-0020", rows: [["Metabolic and Renal", KEY, ["Time in range 71%, no lows", "eGFR 15 Dec"]]] },
  { ref: "SYN-0001", rows: [["Respiratory", KEY, ["CPAP 4 h or more on 2 of 7 nights, large leak", "Mask refit 9 Dec"]]], flag: { level: "REVIEW", why: "CPAP 4 hours or more on only 2 of 7 nights. Large mask leak.", at: "6 Dec 07:05", by: "CPAP machine", holder: "L. Hughes RN" },
    work: [w("Mask refit: large leak, CPAP on 2 of 7 nights", "SPECIALIST_NURSE", "respiratory", 72)] },
  { ref: "SYN-0007", rows: [["Neurorehabilitation", NEURO, ["90 of 90", "1 of 2 on track", "10-metre walk 0.55 to 0.58 m/s", "PT 11:30, blood pressure first"]], ["Medicines", MEDS, ["Medicines call", "9 medicines, fortnightly", "11 Dec"]]],
    flag: { level: "NO_DATA", why: "No blood pressure reading for 3 days. One is needed before therapy.", at: "6 Dec 07:00", by: "VTX, as in the prototype", holder: "Virtual Nurse hub" },
    ward: ["Infection, day 5 of 7", "UTI treated, antibiotics complete", "Stepped down, back to the pathway"],
    work: [w("Remind Joan to take her blood pressure before PT", "VIRTUAL_HUB_NURSE", "neurorehab", 3), w("Welfare check and blood pressure reading, directed by A. Reid RN", "HEALTHCARE_ASSISTANT", "neurorehab", 3), w("Medicines call", "IP_PHARMACIST", "neurorehab", 120)] },
  { ref: "SYN-0021", rows: [["Neurorehabilitation", NEURO, ["60 of 135", "0 of 2 on track", "Fall last night", "PT on hold until the falls review"]], ["Frailty and Falls", KEY, ["Fall 21:30 last night, no injury", "Falls review today 14:00"]]],
    flag: { level: "REVIEW", why: "Fell at 21:30 last night, no injury. Physiotherapy is on hold.", at: "5 Dec 21:30", by: "Ruth's family", holder: "J. Patel RN" }, work: [w("Review the fall with Ruth and family before PT restarts", "SPECIALIST_NURSE", "neurorehab", 6)] },
  { ref: "SYN-0022", rows: [["Neurorehabilitation", NEURO, ["90 of 90", "2 of 2 on track", "Timed Up and Go 14 s, OFF 3 h a day", "PT 13:00"]]] },
  { ref: "SYN-0023", rows: [["Neurorehabilitation", NEURO, ["45 of 90", "1 of 2 on track", "MFIS 52, up from 38", "OT call 14:30"]]], flag: { level: "REVIEW", why: "Fatigue score (MFIS) 52, up from 38.", at: "6 Dec 07:20", by: "Aisha, check-in", holder: "M. Clarke" }, ward: ["Mood and Fatigue, day 3 of 14", "MS fatigue, MFIS 52, was 38", "Fatigue diary review, Dr A. Mensah"],
    work: [w("OT call about fatigue: MFIS 52, up from 38", "OCCUPATIONAL_THERAPIST", "neurorehab", 7)] },
  { ref: "SYN-0024", rows: [["Neurorehabilitation", NEURO, ["120 of 120", "2 of 3 on track", "Mayo-Portland 41", "OT 15:00"]]] },
  { ref: "SYN-0025", rows: [["Perioperative", KEY, ["Hb 104 g/L, anaemia pathway. Surgery 18 Dec", "Iron infusion Wednesday"]]] },
  { ref: "SYN-0026", rows: [["Perioperative", KEY, ["Temperature 37.1, eating and drinking", "Discharge review Thursday"]]] },
  { ref: "SYN-0027", rows: [["Cardiovascular", KEY, ["Titration step 3 of 4, blood pressure 118/70", "Bloods Friday"]]], ward: ["Heart Failure and Fluid, day 6 of 10", "Weight back to dry for 72 h", "Step down to the Cardiovascular pathway, Dr P. Mehta"] },
  { ref: "SYN-0028", rows: [["Metabolic and Renal", KEY, ["Glucose sensor: no data for 9 h", "Call today"]]], flag: { level: "NO_DATA", why: "Glucose sensor has sent nothing for 9 hours.", at: "5 Dec 22:30", by: "Glucose sensor", holder: "Virtual Nurse hub" }, work: [w("Call Imran: glucose sensor has sent nothing for 9 h", "VIRTUAL_HUB_NURSE", "metabolic-renal", 2)] },
  { ref: "SYN-0033", rows: [["Neurorehabilitation", KEY, ["Starting recoveriX", "Set-up and calibration, then session 1"]]] },
  { ref: "SYN-0029", rows: [["Frailty and Falls", KEY, ["No falls, Timed Up and Go 13 s", "Visit 14 Dec"]]] },
  { ref: "SYN-0030", rows: [["Musculoskeletal", KEY, ["Oxford Knee 24 to 31, exercises 5 of 7 days", "PT review Tuesday"]]] },
  { ref: "SYN-0031", rows: [["Musculoskeletal", KEY, ["Pain 8/10, was 5. MSK-HQ down 6", "Call today"]], ["Mental Health", MOOD, ["7", "15, was 9", "0", "Review within 7 days"]]], flag: { level: "REVIEW", why: "Anxiety score (GAD-7) 15, up from 9. Pain 8/10, up from 5.", at: "6 Dec 07:15", by: "Sam, check-in", holder: "Dr A. Mensah" },
    work: [w("Anxiety review: GAD-7 15, up from 9", "MENTAL_HEALTH_PRACTITIONER", "msk", 150)] },
  { ref: "SYN-0032", rows: [["Mental Health", MOOD, ["4", "3", "0", "Check-in 15 Dec"]]] },
];

const recordFor = (c: Case): PatientRecord => ({
  flag: c.flag ? { level: c.flag.level, why: c.flag.why, episodeRef: `EP-${c.ref}` } : null,
  facts: [], trend: null, examplePlan: null,
  tabs: { readings: [
    ...c.rows.map(([pathway, columns, values]) => table(pathway, columns, [values])),
    ...(c.ward ? [table("Monitoring ward", ["Ward", "Why", "Next"], [c.ward])] : []),
  ] },
  episodes: c.flag ? [{ episodeRef: `EP-${c.ref}`, title: c.flag.why, outcome: null, steps: [{ atUtc: c.flag.at, what: c.flag.why, by: c.flag.by, holder: c.flag.holder }], planned: (c.work ?? []).map(({ title, role }) => ({ title, role })) }] : [],
});

/** Work that versions S13 to S16 made up for the prototype's patients. It is cancelled, so their real work in the prototype is not buried. */
const OLD_WORK = ["Home visit: blood pressure cuff set-up and first reading", "Home visit: check the oximeter, no readings since 02:00", "Home visit: blood pressure recheck after medicines change", "Home visit: wound review with photo",
  "Daily review by video", "Agree the escalation plan", "Missed check-in yesterday: call patient", "Call patient: oximeter has stopped sending", "Call patient: mask leak and less than 4 hours of CPAP a night"];

/** Runs once. Anything done on these patients afterwards is kept. */
export async function loadDemoRecords(db: Db, setUp: StaffUser, coord: StaffUser, orgId: string, now: Date): Promise<void> {
  if ((await recordsOf(db, orgId)).size) return;
  const uk = ukClock(now);
  // Before 08:05 the prototype's morning has not happened yet, so its "today" is yesterday.
  const today = Date.UTC(uk.year, uk.month - 1, uk.day) - (uk.hour * 60 + uk.minute < 8 * 60 + 5 ? DAY : 0);
  const days = Math.round((today - PROTOTYPE_TODAY) / DAY);
  const moved = (r: PatientRecord): PatientRecord => {
    const steps = r.episodes.map((e) => e.steps.map((s) => instant(s.atUtc, days)));
    const out = shiftAll(r, days);
    return { ...out, episodes: out.episodes.map((e, i) => ({ ...e, steps: e.steps.map((s, j) => ({ ...s, atUtc: steps[i]![j]! })) })) };
  };
  const later = (hours: number) => new Date(now.getTime() + hours * 3_600_000).toISOString();
  await db.tx(async (q) => {
    const old = await q.query<{ task_id: string }>("SELECT task_id FROM mdt_tasks WHERE org_id=$1 AND title = ANY($2::text[]) AND created_by->>'userId'=$3 AND status NOT IN ('DONE','CANCELLED') AND alert_id IS NULL", [orgId, OLD_WORK, coord.userId]);
    for (const t of old) await cancelTask(q, coord, orgId, t.task_id, "Replaced by this patient's own work from the prototype.", now);
    await saveRecord(q, setUp, orgId, "SYN-0017", moved(ARTHUR), now);
    for (const c of OTHERS) await saveRecord(q, setUp, orgId, c.ref, moved(recordFor(c)), now);
    const add = (patientRef: string, episodeRef: string, x: Work) => createTask(q, coord, orgId, { patientRef, episodeRef, title: shiftDates(x.title, days), role: x.role, pathway: x.pathway, priority: x.urgent ? "URGENT" : "ROUTINE", dueAt: later(x.hours) }, now);
    const first = (episodeRef: string) => ARTHUR.episodes.find((e) => e.episodeRef === episodeRef)!.planned[0]!;
    const arthur = (ep: string, pathway: PathwayKey, hours: number) => add("SYN-0017", ep, { ...first(ep), pathway, hours });
    // E3 itself is the care loop: see demo-loop.ts.
    await arthur("EP-SYN-0017-E5", "cardiovascular", 4);
    await arthur("EP-SYN-0017-P1", "cardiovascular", 8);
    await arthur("EP-SYN-0017-M1", "neurorehab", 150);
    await add("SYN-0017", "EP-SYN-0017-BLOODS", w("Blood sample: U&E, eGFR, directed by J. Patel RN", "HEALTHCARE_ASSISTANT", "cardiovascular", 97));
    for (const c of OTHERS) for (const x of c.work ?? []) await add(c.ref, `EP-${c.ref}`, x);
  });
}

/** Leads and stages. The prototype names the ward leads. It gives a stage only for Arthur and counts for the rest, so the others' stages are made up. */
const WARD_LEADS: Record<Ward, string> = { infection: "Dr K. Rao", "heart-failure": "Dr P. Mehta", arrhythmia: "Dr P. Mehta", mood: "Dr A. Mensah" };
const STAGE: [ref: string, stage: Stage, note: string][] = [
  ["SYN-0017", "ACTIVE", "Week 8 of 12. Mid-point review done on 25 Nov."], ["SYN-0007", "MID_POINT", "Mid-point review due."], ["SYN-0019", "STEP_DOWN", "Goals on track, outcome measures next."],
  ["SYN-0021", "ACTIVE", "Therapy under way."], ["SYN-0022", "ACTIVE", "Therapy under way."], ["SYN-0023", "ACTIVE", "Therapy under way."], ["SYN-0024", "ACTIVE", "Therapy under way."],
];

/** Runs once, also over a demo saved by an earlier version: the worklist lines, ward stays and cycle stages. */
export async function loadDemoCaseload(db: Db, setUp: StaffUser, orgId: string, now: Date): Promise<void> {
  if ((await db.query("SELECT 1 FROM mdt_cycle_stages WHERE org_id=$1 LIMIT 1", [orgId])).length) return;
  await db.tx(async (q) => {
    const arthur = (await recordsOf(q, orgId, "SYN-0017")).get("SYN-0017")!;
    const began = arthur.episodes.find((e) => e.episodeRef === E3)!.steps[0]!.atUtc;
    const days = Math.round((Date.parse(began) - Date.parse(instant("6 Dec 02:10", 0))) / DAY);
    if (!arthur.worklist) await saveRecord(q, setUp, orgId, "SYN-0017", { ...arthur, worklist: shiftAll(ARTHUR.worklist!, days) }, now);
    for (const [patientRef, stage, note] of STAGE) await recordStage(q, setUp, orgId, { patientRef, pathway: "neurorehab", stage, note: shiftDates(note, days), startedOn: patientRef === "SYN-0017" ? new Date(Date.UTC(2026, 9, 14) + days * DAY) : null }, now);
    for (const c of OTHERS) {
      const [, name, day] = /^(.*), day (\d+) of \d+$/.exec(c.ward?.[0] ?? "") ?? [];
      if (!name) continue;
      const ward = (Object.keys(WARDS) as Ward[]).find((k) => WARDS[k].label === name)!, from = PATHWAY_IDS.find((k) => PATHWAYS[k] === c.rows[0]![0])!, stayRef = `EP-${c.ref}-WARD`;
      await admitToWard(q, { system: "Prototype record" }, orgId, c.ref, stayRef, { ward, from, lead: WARD_LEADS[ward], why: c.ward![1]! }, now, new Date(now.getTime() - (Number(day) - 1) * DAY - 3_600_000));
      if (c.ward![2]!.startsWith("Stepped down")) await recordStepDown(q, { system: WARD_LEADS[ward] }, orgId, { patientRef: c.ref, stayRef, from }, "NEWS2 0. Back to usual cognition, family agree.", now);
    }
  });
}

/** Runs once over a demo saved by an earlier version: the checks against the draft protocols. */
export async function loadDemoChecks(db: Db, setUp: StaffUser, orgId: string, now: Date): Promise<void> {
  const arthur = (await recordsOf(db, orgId, "SYN-0017")).get("SYN-0017");
  const began = arthur?.episodes.find((e) => e.episodeRef === E3)?.steps[0]?.atUtc;
  if (!arthur || !began || arthur.checks) return;
  const days = Math.round((Date.parse(began) - Date.parse(instant("6 Dec 02:10", 0))) / DAY);
  await db.tx((q) => saveRecord(q, setUp, orgId, "SYN-0017", { ...arthur, checks: shiftAll(ARTHUR.checks!, days) }, now));
}

/** A patient who joined the demo after the store was made. His card needs a reference that is in use. */
export async function loadDemoNewcomer(db: Db, setUp: StaffUser, orgId: string, now: Date): Promise<void> {
  const c = OTHERS.find((x) => x.ref === "SYN-0033")!;
  if (!(await recordsOf(db, orgId, c.ref)).size) await db.tx((q) => saveRecord(q, setUp, orgId, c.ref, recordFor(c), now));
}
