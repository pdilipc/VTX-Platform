/**
 * Finished example pathways for test systems, so a new author can see what a complete one looks like.
 * The patients are made up. Sleep is Verada's own Stage 3 spreadsheet, unchanged. The numbers in the other two are
 * starting points for a clinician to replace: heart rate, blood pressure, temperature and SpO2 follow the NEWS2 bands.
 */
import { detailFrom, DETAILS, newPathway, useGraph, type AuthoredPathway, type AuthoredTest, type Detail, type FollowUp, type FollowUpAsk, type TestValue } from "./authored.js";
import type { CheckIn, CheckInStep } from "./check-in.js";
import { tableOf } from "./spreadsheet.js";

type Step = CheckInStep extends infer S ? (S extends unknown ? Omit<S, "id"> : never) : never;
const message = (name: string, text: string): Step => ({ type: "message", name, text });
const measure = (name: string, field: string, text: string): Step => ({ type: "measure", name, field, text, form: "device", branch: false, comment: false });
const yesNo = (name: string, text: string): Step => ({ type: "choice", name, text, branch: false, options: [{ id: "no", label: "No", teamLabel: "No" }, { id: "yes", label: "Yes", teamLabel: "Yes" }] });

/** One step after another. */
function inOrder(list: Step[]): CheckIn {
  const steps = list.map((s, i) => ({ ...s, id: `step-${i + 1}` }) as CheckInStep);
  const next = (i: number) => steps[i]?.id ?? "end";
  return {
    steps,
    links: [{ from: "start", port: "next", to: next(0) }, ...steps.flatMap((s, i) => (s.type === "measure" ? ["skip", "next"] : ["next"]).map((port) => ({ from: s.id, port, to: next(i + 1) })))],
    positions: { start: { x: 147, y: 0 }, ...Object.fromEntries(steps.map((s, i) => [s.id, { x: 80, y: 90 + i * 130 }])), end: { x: 147, y: 90 + steps.length * 130 } },
  };
}
const followUp = (name: string, after: number, unit: FollowUp["unit"], asks: FollowUpAsk[], text: string): FollowUp => ({ id: `follow-${after}-${unit}`, name, after, unit, asks, text });
const own = (path: string, label: string): Detail => ({ path, label, unit: "", kind: "boolean" });

/** `cells` in the order of `fields`. Null is a missing value. */
const testsFrom = (fields: string[], rows: [name: string, cells: TestValue[], expected: string][]): AuthoredTest[] =>
  rows.map(([name, cells, expected], i) => ({ id: `test-${i + 1}`, name, expected, values: Object.fromEntries(fields.map((f, j) => [f, cells[j]!])) }));

/** Fills the starting table. A row is [what it checks, alert, what the team does, how soon]. */
function withRules(p: AuthoredPathway, rows: [checks: Record<string, string>, tier: string, action: string, sla: string][]): AuthoredPathway {
  return { ...p, graph: { ...p.graph, nodes: p.graph.nodes.map((n) => {
    const t = tableOf(n);
    if (!t) return n;
    const rules = rows.map(([checks, tier, action, sla], i) => ({
      _id: `row-${i + 1}`, ...Object.fromEntries(t.inputs.map((c) => [c.id, checks[c.field] ?? ""])),
      "out-tier": JSON.stringify(tier), "out-action": JSON.stringify(action), "out-sla": JSON.stringify(sla),
    }));
    return { ...n, content: { ...t, rules } } as unknown as typeof n;
  }) } };
}
const addDetails = (p: AuthoredPathway, details: Detail[]): AuthoredPathway => ({ ...p, details, graph: { ...p.graph, nodes: p.graph.nodes.map((n) => {
  const t = tableOf(n);
  return t ? { ...n, content: { ...t, inputs: [...t.inputs, ...details.map((d) => ({ id: `in-${d.path}`, name: d.unit ? `${d.label} (${d.unit})` : d.label, field: d.path }))] } } as unknown as typeof n : n;
}) } });

const [SPO2, HR, SYS, TEMP] = ["telemetry.spo2", "telemetry.hr", "telemetry.systolic", "telemetry.temperature"] as const;
const [RED, AMBER, GREEN] = ["RED_ALERT", "AMBER_ALERT", "GREEN_STABLE"] as const;
const NOW = "Virtual ward doctor calls the patient. Call 999 if they are very unwell", TODAY = "Nurse calls the patient today";

function heartFailure(): AuthoredPathway {
  const GAIN = "data.weightGain3Days";
  const p = addDetails(newPathway("Heart failure at home (example)", "Adults sent home after a heart failure admission. Spot fluid building up early, before they need to go back to hospital.", [SPO2, HR, SYS]),
    [{ path: GAIN, label: "Weight gain in 3 days", unit: "kg", kind: "number", min: -30, max: 30 }]);
  return {
    ...withRules(p, [
      [{ [SPO2]: "< 92" }, RED, NOW, "30 minutes"],
      [{ [HR]: ">= 131" }, RED, NOW, "30 minutes"],
      [{ [HR]: "<= 40" }, RED, NOW, "30 minutes"],
      [{ [SYS]: "<= 90" }, RED, NOW, "30 minutes"],
      [{ [SYS]: ">= 220" }, RED, NOW, "30 minutes"],
      [{ [GAIN]: "> 2" }, AMBER, "Heart failure nurse calls today and reviews water tablets", "4 hours"],
      [{ [SPO2]: "< 94" }, AMBER, TODAY, "4 hours"],
      [{ [HR]: "> 110" }, AMBER, TODAY, "4 hours"],
      [{ [HR]: "<= 50" }, AMBER, TODAY, "4 hours"],
      [{ [SYS]: "<= 100" }, AMBER, TODAY, "4 hours"],
      [{ [SPO2]: ">= 94", [HR]: "[51..110]", [SYS]: "(100..220)", [GAIN]: "<= 2" }, GREEN, "Carry on. Next check-in tomorrow", "Next day"],
    ]),
    checkIn: inOrder([
      message("Welcome", "Good morning. This is your daily heart check. It takes about four minutes."),
      measure("Weight", "teamOnly.weight", "Please weigh yourself. Do this after going to the toilet and before breakfast, in similar clothes each day."),
      measure("Blood pressure", SYS, "Sit quietly for five minutes. Then put the cuff on your upper arm and press start."),
      measure("Heart rate", HR, "Your blood pressure monitor also shows your heart rate. Keep still while it finishes."),
      measure("Oxygen level", SPO2, "Put the clip on your finger. Keep your hand warm and still until the number settles."),
      yesNo("Ankle swelling", "Are your ankles or legs more swollen than yesterday?"),
      yesNo("Breathless lying down", "Did you need extra pillows last night because of your breathing?"),
      message("Thank you", "Thank you. Your care team can now see your answers. If you have chest pain or cannot catch your breath, call 999."),
    ]),
    followUps: [
      followUp("Two week check", 14, "days", ["checkIn", "questionnaire", "photo"], "It is two weeks since you came home. Please answer a few questions and send a photo of both ankles."),
      followUp("Six week check", 6, "weeks", ["questionnaire", "video"], "Please tell us how you are managing, and send a short video of you walking across the room."),
    ],
    tests: testsFrom([SPO2, HR, SYS, GAIN], [
      ["Steady at home", [97, 72, 124, 0.3], GREEN], ["Losing fluid as planned", [96, 80, 118, -1.5], GREEN], ["Exactly 2 kg gained", [96, 78, 122, 2], GREEN], ["Lowest normal oxygen", [94, 76, 120, 0], GREEN],
      ["Gained 2.1 kg in 3 days", [96, 82, 126, 2.1], AMBER], ["Gained 4 kg in 3 days", [95, 92, 132, 4], AMBER], ["Oxygen 93", [93, 84, 124, 0.5], AMBER], ["Heart rate 115", [96, 115, 122, 0.4], AMBER],
      ["Heart rate 48", [97, 48, 118, 0], AMBER], ["Blood pressure 96", [97, 74, 96, 0], AMBER],
      ["Oxygen 90", [90, 96, 118, 1], RED], ["Heart rate 140", [95, 140, 112, 1], RED], ["Heart rate 38", [96, 38, 108, 0], RED], ["Blood pressure 86", [96, 88, 86, 0], RED], ["Blood pressure 225", [96, 88, 225, 0], RED],
      ["Low oxygen and weight up", [89, 104, 110, 3.5], RED], ["Weight not known", [97, 72, 124, null], "HOLD"], ["Oxygen could not be read", [null, 74, 122, 0.2], "HOLD"],
    ]),
  };
}

function afterSurgery(): AuthoredPathway {
  const REDNESS = "data.rednessSpreading", PUS = "data.woundLeaking";
  const p = addDetails(newPathway("Wound check after surgery (example)", "Adults at home after planned surgery. Find a wound infection early and avoid a trip to hospital when healing is normal.", [HR, TEMP]),
    [own(REDNESS, "Redness is spreading"), own(PUS, "Wound is leaking pus")]);
  return {
    ...withRules(p, [
      [{ [TEMP]: ">= 39.1" }, RED, NOW, "30 minutes"],
      [{ [TEMP]: "<= 35" }, RED, NOW, "30 minutes"],
      [{ [HR]: ">= 131" }, RED, NOW, "30 minutes"],
      [{ [HR]: "<= 40" }, RED, NOW, "30 minutes"],
      [{ [TEMP]: ">= 38.1", [REDNESS]: "true" }, RED, "Surgical team reviews the patient now", "1 hour"],
      [{ [REDNESS]: "true" }, AMBER, "Nurse reviews the wound photo and calls today", "4 hours"],
      [{ [PUS]: "true" }, AMBER, "Nurse reviews the wound photo and calls today", "4 hours"],
      [{ [TEMP]: ">= 38.1" }, AMBER, TODAY, "4 hours"],
      [{ [HR]: "> 110" }, AMBER, TODAY, "4 hours"],
      [{ [HR]: "<= 50" }, AMBER, TODAY, "4 hours"],
      [{ [TEMP]: "(35..38.1)", [HR]: "[51..110]", [REDNESS]: "false", [PUS]: "false" }, GREEN, "Healing as expected. Next check-in tomorrow", "Next day"],
    ]),
    checkIn: inOrder([
      message("Welcome", "Hello. This is your wound check. It takes about three minutes."),
      measure("Temperature", TEMP, "Please take your temperature. Wait 15 minutes if you have just had a hot or cold drink."),
      measure("Heart rate", HR, "Put the clip on your finger and keep still until the number settles."),
      yesNo("Redness", "Is the redness around your wound bigger than yesterday?"),
      yesNo("Leaking", "Is anything yellow, green or bad-smelling coming from your wound?"),
      { type: "score", name: "Pain", text: "How sore is your wound today?", max: 10, minLabel: "No pain", maxLabel: "Worst pain" },
      message("Thank you", "Thank you. Your care team can now see your answers. If you feel very unwell, call 999."),
    ]),
    followUps: [
      followUp("Day 5 photo", 5, "days", ["photo", "questionnaire"], "Please send a clear photo of your wound in good light, without the dressing."),
      followUp("Two week check", 14, "days", ["photo", "checkIn"], "Please send a new photo of your wound and complete your check-in."),
      followUp("Six week check", 6, "weeks", ["questionnaire"], "Please tell us how you are healing and whether you are back to your usual activities."),
    ],
    tests: testsFrom([HR, TEMP, REDNESS, PUS], [
      ["Healing well", [76, 36.8, false, false], GREEN], ["Slightly warm", [84, 37.6, false, false], GREEN], ["Highest normal temperature", [88, 38, false, false], GREEN],
      ["Redness spreading, no fever", [82, 37.1, true, false], AMBER], ["Leaking, no fever", [80, 37, false, true], AMBER], ["Leaking and redness", [86, 37.4, true, true], AMBER], ["Fever 38.3 only", [96, 38.3, false, false], AMBER], ["Heart rate 118", [118, 37.2, false, false], AMBER], ["Heart rate 47", [47, 36.6, false, false], AMBER],
      ["Fever 38.4 with spreading redness", [104, 38.4, true, false], RED], ["Fever 39.5", [112, 39.5, false, false], RED], ["Temperature 34.8", [92, 34.8, false, false], RED], ["Heart rate 135", [135, 37.9, false, false], RED], ["Heart rate 39", [39, 36.5, false, false], RED], ["Fever, redness and leaking", [122, 38.8, true, true], RED],
      ["Temperature not taken", [78, null, false, false], "HOLD"], ["Redness not answered", [80, 36.9, null, false], "HOLD"], ["Nothing about the wound", [80, 36.9, null, null], "HOLD"],
    ]),
  };
}

function fourTrackSleep(): AuthoredPathway {
  const cols = [["flag", "Same-Day Red Flag", "data.sameDayRedFlag"], ["ahi", "AHI (events/hr)", "diagnostics.ahi"], ["isi", "ISI Score", "scores.isi"], ["phq4", "PHQ-4 Score", "scores.phq4"], ["rbd", "RBD1Q / IH Flag", "data.rbd1qIhFlag"], ["ferritin", "Ferritin (µg/L)", "labs.ferritin"]] as const;
  const [T1, T2, T3, T4] = ["Track 1: Urgent", "Track 2: COMISA (Stabilise 1st)", "Track 3: Airway", "Track 4: Non-OSA"];
  const rows = [
    ["true", "", "", "", "", "", T1, "Rapid CPAP Setup & AirView Telemetry", "48h Gate Priority"],
    ["", ">= 30", "", "", "", "", T1, "Rapid CPAP Setup & Mask Titration", "30-90d Adherence Check"],
    ["false", ">= 5", ">= 15", "< 9", "", "", T2, "6-Wk MDR Class IIa CBT-I + Med Reset", "Wk 6 MDT Re-Review -> CPAP/MAD/ENT"],
    ["false", "[5..29.9]", "< 15", "", "false", "", T3, "CPAP / ENT Nasendoscopy / BSDSM MAD", "On-Demand ENT or Dental Consult"],
    ["false", "< 5", "", "", "true", "", T4, "Secondary Neuro / Sleep Lab Direct Exit", "VPSG / MSLT for Narcolepsy / RBD"],
    ["false", "< 5", "", "", "false", "< 75", T4, "IP Pharmacist Oral/IV Iron Plan + CBT-I", "Audit Sedatives / Nocturia"],
  ];
  const blank = newPathway("Four-track sleep (example from your Stage 3 Excel)", "Adults with a finished sleep study. Send each one to the right track at the weekly sleep MDT.", []);
  const type = { type: "string" };
  const table = {
    hitPolicy: "first", passThrough: true, inputs: cols.map(([id, name, field]) => ({ id, name, field })),
    outputs: [["track", "Assigned Track", "result.assignedTrack"], ["plan", "Primary Intervention", "result.primaryIntervention"], ["next", "Specialist / Layer 1 Plan", "result.specialistLayer1Plan"]].map(([id, name, field]) => ({ id, name, field, outputFieldType: type })),
    rules: rows.map((r, i) => ({ _id: `row-${i + 1}`, ...Object.fromEntries(cols.map(([id], j) => [id, r[j]])), track: JSON.stringify(r[6]), plan: JSON.stringify(r[7]), next: JSON.stringify(r[8]) })),
  };
  const graph = { ...blank.graph, nodes: blank.graph.nodes.map((n) => (tableOf(n) ? { ...n, name: "Stage 3: Virtual MDT (4-Track Split)", content: table } as unknown as typeof n : n)) };
  const listed = (path: string) => detailFrom(DETAILS.find((d) => d.path === path)!);
  const details = [own("data.sameDayRedFlag", "Same-Day Red Flag"), listed("diagnostics.ahi"), listed("scores.isi"), listed("scores.phq4"), own("data.rbd1qIhFlag", "RBD1Q / IH Flag"), listed("labs.ferritin")];
  return {
    ...useGraph({ ...blank, details }, graph),
    checkIn: inOrder([
      message("Welcome", "Hello. These questions help your sleep team plan your care. They take about three minutes."),
      yesNo("Sleepy driving", "In the last two weeks, have you nodded off or nearly nodded off while driving?"),
      { type: "score", name: "Sleep quality", text: "How well did you sleep last night?", max: 10, minLabel: "Very badly", maxLabel: "Very well" },
      yesNo("Acting out dreams", "Has anyone told you that you shout, kick or act out your dreams?"),
      { type: "question", name: "Anything else", text: "Is there anything else you want your sleep team to know?" },
      message("Thank you", "Thank you. Do not drive if you feel sleepy. Your sleep team will be in touch."),
    ]),
    followUps: [
      followUp("Two week check", 14, "days", ["questionnaire", "photo"], "How are you getting on with your treatment? If you use a mask, please send a photo of you wearing it."),
      followUp("Six week check", 6, "weeks", ["questionnaire"], "Please answer the sleep questions again, so your team can see what has changed."),
    ],
    tests: testsFrom(cols.map((c) => c[2]), [
      ["Red flag, mild study", [true, 8, 6, 2, false, 120], T1], ["Red flag, normal study", [true, 2, 4, 1, false, 90], T1], ["Severe study", [false, 42, 8, 2, false, 110], T1], ["AHI exactly 30", [false, 30, 10, 3, false, 100], T1], ["Severe with insomnia", [false, 35, 20, 4, false, 100], T1],
      ["Insomnia and mild apnoea", [false, 9, 19, 3, false, 88], T2], ["Insomnia and moderate apnoea", [false, 22, 15, 8, false, 90], T2], ["AHI exactly 5 with insomnia", [false, 5, 17, 2, false, 95], T2],
      ["Moderate apnoea", [false, 18, 8, 2, false, 95], T3], ["Mild apnoea", [false, 6, 5, 1, false, 100], T3], ["AHI 29.9", [false, 29.9, 14, 2, false, 100], T3],
      ["Acts out dreams, no apnoea", [false, 3, 6, 2, true, 130], T4], ["Low iron, no apnoea", [false, 2, 9, 2, false, 28], T4], ["Iron 74, no apnoea", [false, 4.9, 12, 3, false, 74], T4],
      ["Insomnia with low mood: no row covers this", [false, 14, 20, 10, false, 100], "HOLD"], ["No apnoea and normal iron: no row covers this", [false, 2, 6, 1, false, 110], "HOLD"],
      ["Sleep study missing", [false, null, 8, 2, false, 100], "HOLD"], ["Ferritin missing", [false, 18, 8, 2, false, null], "HOLD"],
    ]),
  };
}

export const examplePathways = (): { id: string; content: AuthoredPathway }[] => [
  { id: "EXAMPLE-HEART-FAILURE", content: heartFailure() },
  { id: "EXAMPLE-FOUR-TRACK-SLEEP", content: fourTrackSleep() },
  { id: "EXAMPLE-WOUND-CHECK", content: afterSurgery() },
];
