/**
 * Finished example pathways for test systems, so a new author can see what a complete one looks like.
 * The patients are made up. Sleep follows Verada's own narrative and BPMN. The numbers in the other two are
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

/** One decision table. A row lists its checks by field, then its answers in the order of `outputs`. */
type Column = [field: string, name: string];
function decisionTable(id: string, name: string, position: { x: number; y: number }, outputs: Column[], labels: Record<string, string>, rows: [checks: Record<string, string>, ...answers: (string | boolean | null)[]][]) {
  const inputs = [...new Set(rows.flatMap(([c]) => Object.keys(c)))];
  return {
    id, type: "decisionTableNode", name, position,
    content: {
      hitPolicy: "first", passThrough: true,
      inputs: inputs.map((f) => ({ id: `in-${f}`, name: labels[f]!, field: f })),
      outputs: outputs.map(([field, label]) => ({ id: `out-${field}`, name: label, field })),
      rules: rows.map(([checks, ...answers], r) => ({
        _id: `${id}-${r + 1}`, ...Object.fromEntries(inputs.map((f) => [`in-${f}`, checks[f] ?? ""])),
        ...Object.fromEntries(outputs.map(([field], k) => [`out-${field}`, answers[k] == null ? "" : JSON.stringify(answers[k])])),
      })),
    },
  };
}

/**
 * The whole sleep pathway, from VCL-CLIN-002A v2.9 (narrative and BPMN). Every route a patient can take is one answer.
 * Oxygen of 92% or less and the 21 day ENT limit come from the signed v2.9.1. Not in either document, so for the author
 * to confirm: IRLS 11 or more, a sleep lab when the home test is not suitable, and treating two problems side by side.
 */
function wholeSleepPathway(): AuthoredPathway {
  const [FIRST, WEEK6, TREATED] = ["First assessment", "Week 6 review", "On treatment"];
  const [NO_CPAP, GOOD, POOR] = ["Not on CPAP", "Used enough", "Not used enough"];
  const CHANNELS = ["Ch 1: gp.verada.clinic", "Ch 2: sleep.verada.clinic", "Ch 3: NHS e-RS / Insourcing"];
  const listed = (path: string) => detailFrom(DETAILS.find((d) => d.path === path)!);
  const pick = (path: string, label: string, options: string[]): Detail => ({ path, label, unit: "", kind: "choice", options });
  const [POINT, FIT, CPAP, BIPOLAR, DREAMS, IRLS] = ["data.point", "data.homeTestSuitable", "data.cpapUse", "data.bipolar", "data.rbd1qPositive", "scores.irls"] as const;
  const [AGE, GROUP2, DROWSY, COPD, CATAPLEXY, ESS, PHQ4, ISI, NOSE, BMI, OXYGEN, AHI, HCO3, FERRITIN, CHANNEL, STABLE] = ["patient.age", "patient.isGroup2Driver", "symptoms.drowsyDriving", "history.copd", "flags.cataplexyOrIh", "scores.ess", "scores.phq4", "scores.isi", "scores.nose", "vitals.bmi", "vitals.awakeSpo2", "diagnostics.ahi", "labs.venousHco3", "labs.ferritin", "intake.channel", "episode.isStable"] as const;
  const details: Detail[] = [
    pick(POINT, "Where the patient is now", [FIRST!, WEEK6!, TREATED!]), listed(CHANNEL), listed(AGE), listed(GROUP2), listed(DROWSY), listed(ESS), listed(PHQ4), own(BIPOLAR, "Bipolar or mania"),
    own(DREAMS, "RBD1Q positive"), listed(CATAPLEXY), listed(BMI), listed(OXYGEN), listed(COPD), listed(HCO3), listed(FERRITIN),
    own(FIT, "Home sleep test is suitable"), listed(AHI), listed(ISI), listed(NOSE), { path: IRLS, label: "IRLS", unit: "/40", kind: "number", min: 0, max: 40 },
    pick(CPAP, "CPAP use", [NO_CPAP!, GOOD!, POOR!]), listed(STABLE),
  ];
  const [RED, LOW_O2, MOOD, NEURO, UNDER16] = ["triage.redFlag", "safety.lowOxygen", "safety.moodHold", "safety.neuroFlag", "triage.tooYoung"];
  const labels = { ...Object.fromEntries(details.map((d) => [d.path, d.unit ? `${d.label} (${d.unit})` : d.label])), [RED!]: "Same-day red flag", [LOW_O2!]: "Low oxygen or suspected OHS", [MOOD!]: "Mood support first", [NEURO!]: "Neurology flag", [UNDER16!]: "Under 16" };
  const q = (s: string) => JSON.stringify(s);
  const calm = { [RED!]: "false", [LOW_O2!]: "false" };
  const first = { [POINT]: q(FIRST!), ...calm };
  const treated = { [POINT]: q(TREATED!), ...calm };
  const leaving = { ...treated, [CPAP]: `${q(NO_CPAP!)}, ${q(GOOD!)}`, [STABLE]: "true" };
  const SOME = "[5..30)";
  const ANSWER: Column[] = [["route.name", "Route"], ["route.action", "What happens"], ["route.sla", "How soon"], ["canBeMissing.route", "Can be missing"]];
  const stopDriving = (why: string) => `${why}. Call the patient, and tell them to stop driving (DVLA)`;

  const R = {
    young: "Not eligible: under 16", lab: "Home sleep test not suitable", red: "Track 1: Same-day red flag", oxygen: "Track 1: Low oxygen or suspected OHS", severe: "Track 1: Severe sleep apnoea",
    comisa: "Track 2: Sleep apnoea with insomnia", comisaMood: "Track 2: Mood support first", week6: "Week 6 re-review: CPAP, MAD or ENT", airway: "Track 3: Mild to moderate sleep apnoea", nose: "Track 3: Snoring with a blocked nose",
    insomnia: "Track 4: Insomnia", insomniaMood: "Track 4: Mood support first", iron: "Track 4: Restless legs or low iron", neuro: "Track 4: Neurology or sleep lab",
    unused: "CPAP not used enough: escalate", ch1: "Exit to the Verada GP", ch2: "Exit to the NHS or external GP", ch3: "Exit through NHS e-RS", stay: "Not stable yet: stays in care",
  };
  const MOOD_FIRST = "GP or psychiatry supports mood first. CBT-I sleep restriction and medicine tapering wait", CBT = "6 weeks of CBT-I with a sleep window. Pharmacist tapers sleeping tablets";
  const tables = [
    decisionTable("triage", "Stage 1: Safety triage", { x: 380, y: 0 }, [[UNDER16!, "Under 16"], [RED!, "Same-day red flag"], ["triage.note", "Triage"]], labels, [
      [{ [AGE]: "< 16" }, true, false, "Under 16. Refer to a children's sleep service"],
      [{ [DROWSY]: "true" }, false, true, stopDriving("Drowsy driving or a near miss")],
      [{ [ESS]: ">= 16" }, false, true, stopDriving("ESS of 16 or more")],
      [{ [GROUP2]: "true", [POINT]: q(FIRST!) }, false, true, stopDriving("Drives an HGV or bus")],
      [{ [AGE]: ">= 16", [DROWSY]: "false", [ESS]: "< 16" }, false, false, null],
    ]),
    decisionTable("oxygen", "Stage 2: Oxygen and bicarbonate", { x: 380, y: 150 }, [[LOW_O2!, "Low oxygen or suspected OHS"], ["safety.bloods", "Oxygen and bicarbonate"], ["canBeMissing.bloods", "Can be missing"]], labels, [
      [{ [OXYGEN]: "<= 92" }, true, "Awake oxygen is 92% or less", null],
      [{ [HCO3]: "> 27", [POINT]: q(FIRST!) }, true, "Venous bicarbonate is above 27", null],
      [{ [POINT]: `${q(WEEK6!)}, ${q(TREATED!)}`, [OXYGEN]: "> 92" }, false, null, "Venous bicarbonate"],
      [{ [BMI]: "< 30", [COPD]: "false", [OXYGEN]: "> 94" }, false, "Bicarbonate not needed", "Venous bicarbonate"],
      [{ [HCO3]: "<= 27", [OXYGEN]: "> 92" }, false, "Bicarbonate is normal", null],
    ]),
    decisionTable("mood", "Stage 2: Mood check", { x: 380, y: 300 }, [[MOOD!, "Mood support first"]], labels, [
      [{ [PHQ4]: ">= 9" }, true], [{ [BIPOLAR]: "true" }, true], [{ [PHQ4]: "< 9", [BIPOLAR]: "false" }, false],
    ]),
    decisionTable("neuro", "Stage 2: Neurology check", { x: 380, y: 450 }, [[NEURO!, "Neurology flag"]], labels, [
      [{ [DREAMS]: "true" }, true], [{ [CATAPLEXY]: "true" }, true], [{ [DREAMS]: "false", [CATAPLEXY]: "false" }, false],
    ]),
    decisionTable("iron", "Stage 2: Iron check", { x: 380, y: 600 }, [["layer1.iron", "Iron"]], labels, [
      [{ [FERRITIN]: "< 75" }, "Ferritin is below 75. Pharmacist starts an iron plan"],
    ]),
    decisionTable("mdt", "Stage 3: Weekly MDT, 4 tracks", { x: 760, y: 300 }, ANSWER, labels, [
      [{ [UNDER16!]: "true" }, R.young, "Refer to a children's sleep service", null, "Everything"],
      [{ [LOW_O2!]: "true" }, R.oxygen, "Sleep doctor reviews with a blood gas. Do not start CPAP without supervision", "Within 2 hours", "Everything"],
      [{ [RED!]: "true", [LOW_O2!]: "false" }, R.red, "Safety call and DVLA stop-driving advice, then rapid CPAP setup", "Call within 4 hours. CPAP within 7 to 14 days", "Everything"],
      [{ [RED!]: "true" }, R.red, "Safety call and DVLA stop-driving advice. CPAP waits until oxygen and bicarbonate are known", "Call within 4 hours", "Everything"],
      [{ ...first, [AHI]: ">= 30" }, R.severe, "Rapid CPAP setup, mask fit and remote monitoring", "CPAP within 7 to 14 days. Check at 30 to 90 days", null],
      [{ ...first, [NEURO!]: "true" }, R.neuro, "Refer to neurology or a sleep lab for vPSG or MSLT. If AHI is 5 or more, the MDT treats the sleep apnoea too", "Refer within 48 hours", "AHI"],
      [{ ...first, [FIT]: "false" }, R.lab, "Sleep physiologist books an attended sleep study instead", null, "AHI"],
      [{ ...first, [AHI]: SOME, [ISI]: ">= 15", [MOOD!]: "true" }, R.comisaMood, MOOD_FIRST, "Mood safety review the same day", null],
      [{ ...first, [AHI]: SOME, [ISI]: ">= 15", [MOOD!]: "false" }, R.comisa, CBT, "Back to the MDT in week 6, before CPAP, MAD or ENT", null],
      [{ ...first, [AHI]: SOME, [ISI]: "< 15" }, R.airway, "CPAP, a custom MAD from a BSDSM dentist, or ENT", "Within 21 days", null],
      [{ ...first, [AHI]: "< 5", [ISI]: ">= 15", [MOOD!]: "true" }, R.insomniaMood, MOOD_FIRST, "Mood safety review the same day", null],
      [{ ...first, [AHI]: "< 5", [NOSE]: ">= 30", [ISI]: ">= 15" }, R.nose, `ENT looks inside the nose. Alongside: ${CBT}`, "Within 21 days", null],
      [{ ...first, [AHI]: "< 5", [NOSE]: ">= 30" }, R.nose, "ENT looks inside the nose (nasendoscopy)", "Within 21 days", null],
      [{ ...first, [AHI]: "< 5", [ISI]: ">= 15" }, R.insomnia, CBT, "Start within 7 days", null],
      [{ ...first, [AHI]: "< 5", [FERRITIN]: "< 75" }, R.iron, "Pharmacist plans iron and reviews medicines", "Start within 7 days", null],
      [{ ...first, [AHI]: "< 5", [IRLS]: ">= 11" }, R.iron, "Pharmacist treats restless legs and reviews medicines", "Start within 7 days", null],
    ]),
    decisionTable("care", "Stage 4: Targeted care", { x: 1140, y: 300 }, ANSWER, labels, [
      [{ [POINT]: q(WEEK6!), ...calm, [AHI]: ">= 5" }, R.week6, "The MDT reviews the CBT-I result and chooses CPAP, a MAD or ENT", "At the next weekly MDT", null],
      [{ ...treated, [CPAP]: q(POOR!) }, R.unused, "Sleep physiologist checks the mask and pressure, then asks a specialist", null, null],
      [{ ...treated, [STABLE]: "false" }, R.stay, "Carry on with treatment and review again", null, null],
    ]),
    decisionTable("exit", "Stage 5: Exit to where they came from", { x: 1520, y: 300 }, ANSWER, labels, [
      [{ ...leaving, [CHANNEL]: q(CHANNELS[0]!) }, R.ch1, "Return to gp.verada.clinic, with 1 or 2 rapid PIFU slots for 6 to 12 months", null, null],
      [{ ...leaving, [CHANNEL]: q(CHANNELS[1]!) }, R.ch2, "Send the NICE NG202 diagnosis and CPAP pack to their GP. PIFU is optional", null, null],
      [{ ...leaving, [CHANNEL]: q(CHANNELS[2]!) }, R.ch3, "Send the NHS e-RS discharge report and transfer CPAP to the NHS clinic", null, null],
    ]),
  ];
  const checks = tables.slice(0, 5).map((t) => t.id);
  const edge = (sourceId: string, targetId: string) => ({ id: `${sourceId}-${targetId}`, type: "edge", sourceId, targetId });
  const graph = {
    contentType: "application/vnd.gorules.decision",
    nodes: [{ id: "start", type: "inputNode", name: "Patient", position: { x: 0, y: 300 } }, ...tables, { id: "end", type: "outputNode", name: "Route", position: { x: 1900, y: 300 } }],
    edges: [...checks.map((c) => edge("start", c)), ...checks.map((c) => edge(c, "mdt")), edge("mdt", "care"), edge("care", "exit"), edge("exit", "end")],
  } as unknown as AuthoredPathway["graph"];

  const usual: Record<string, TestValue> = {
    [POINT]: FIRST!, [CHANNEL]: CHANNELS[0]!, [AGE]: 52, [GROUP2]: false, [DROWSY]: false, [ESS]: 10, [PHQ4]: 2, [BIPOLAR]: false, [DREAMS]: false, [CATAPLEXY]: false, [BMI]: 28, [OXYGEN]: 97, [COPD]: false,
    [HCO3]: 24, [FERRITIN]: 110, [FIT]: true, [AHI]: 18, [ISI]: 8, [NOSE]: 10, [IRLS]: 2, [CPAP]: NO_CPAP!, [STABLE]: false,
  };
  const on = { [POINT]: TREATED!, [CPAP]: GOOD!, [STABLE]: true };
  const patients: [string, Record<string, TestValue>, string][] = [
    ["Route 9: AHI 18, no insomnia", {}, R.airway],
    ["Route 1: 15 years old", { [AGE]: 15 }, R.young],
    ["Route 2: cannot use the home test", { [FIT]: false, [AHI]: null }, R.lab],
    ["Route 3: nodded off while driving", { [DROWSY]: true }, R.red],
    ["Route 3: ESS 18", { [ESS]: 18 }, R.red],
    ["Route 3: HGV driver with low scores", { [GROUP2]: true, [ESS]: 6 }, R.red],
    ["Route 3: drowsy driver on day 0, no results yet", { [DROWSY]: true, [BMI]: null, [OXYGEN]: null, [HCO3]: null, [FERRITIN]: null, [AHI]: null }, R.red],
    ["Route 4: awake oxygen 91%", { [OXYGEN]: 91 }, R.oxygen],
    ["Route 4: BMI 41, bicarbonate 29.5", { [BMI]: 41, [HCO3]: 29.5 }, R.oxygen],
    ["Route 4 before 3: drowsy driver with bicarbonate 29", { [DROWSY]: true, [HCO3]: 29 }, R.oxygen],
    ["Route 5: AHI 42", { [AHI]: 42 }, R.severe],
    ["Route 6: AHI 14, ISI 19", { [AHI]: 14, [ISI]: 19 }, R.comisa],
    ["Route 7: AHI 14, ISI 19, PHQ-4 10", { [AHI]: 14, [ISI]: 19, [PHQ4]: 10 }, R.comisaMood],
    ["Route 7: AHI 14, ISI 19, bipolar", { [AHI]: 14, [ISI]: 19, [BIPOLAR]: true }, R.comisaMood],
    ["Route 8: finished 6 weeks of CBT-I", { [POINT]: WEEK6!, [AHI]: 14, [ISI]: 9 }, R.week6],
    ["Route 9: AHI 29.95", { [AHI]: 29.95 }, R.airway],
    ["Route 9: COPD with oxygen 97%", { [COPD]: true }, R.airway],
    ["Route 9: oxygen 94%, no COPD", { [OXYGEN]: 94 }, R.airway],
    ["Route 9: bicarbonate not needed, so not taken", { [HCO3]: null }, R.airway],
    ["Route 10: AHI 2, NOSE 45", { [AHI]: 2, [NOSE]: 45 }, R.nose],
    ["Route 10: AHI 2, NOSE 45, ISI 18", { [AHI]: 2, [NOSE]: 45, [ISI]: 18 }, R.nose],
    ["Route 11: AHI 2, ISI 18", { [AHI]: 2, [ISI]: 18 }, R.insomnia],
    ["Route 11: AHI 2, ISI 18, PHQ-4 10", { [AHI]: 2, [ISI]: 18, [PHQ4]: 10 }, R.insomniaMood],
    ["Route 12: AHI 2, ferritin 40", { [AHI]: 2, [FERRITIN]: 40 }, R.iron],
    ["Route 12: AHI 2, IRLS 22", { [AHI]: 2, [IRLS]: 22 }, R.iron],
    ["Route 13: acts out dreams, AHI 3", { [DREAMS]: true, [AHI]: 3 }, R.neuro],
    ["Route 13: acts out dreams, AHI 15, ISI 18", { [DREAMS]: true, [AHI]: 15, [ISI]: 18 }, R.neuro],
    ["Route 13: cataplexy, before the sleep test", { [CATAPLEXY]: true, [AHI]: null }, R.neuro],
    ["Route 14: not using CPAP enough", { ...on, [CPAP]: POOR! }, R.unused],
    ["Route 15: stable, came from Verada GP", { ...on }, R.ch1],
    ["Route 15: stable HGV driver, bicarbonate was 29", { ...on, [GROUP2]: true, [HCO3]: 29 }, R.ch1],
    ["Route 16: stable, came direct", { ...on, [CHANNEL]: CHANNELS[1]! }, R.ch2],
    ["Route 17: stable, came through NHS e-RS", { ...on, [CHANNEL]: CHANNELS[2]! }, R.ch3],
    ["Route 18: on treatment, not stable", { ...on, [STABLE]: false }, R.stay],
    ["On treatment, but nodded off while driving", { ...on, [DROWSY]: true }, R.red],
    ["BMI 36, bicarbonate not back", { [BMI]: 36, [HCO3]: null }, "HOLD"],
    ["Sleep test not back", { [AHI]: null }, "HOLD"],
    ["Everything normal: the documents do not say", { [AHI]: 2 }, "HOLD"],
  ];
  const blank = newPathway("Sleep and airway, all 18 routes (example)", "Adults and young people of 16 or over with a possible sleep problem. Takes each one from first contact to the right exit. Written from VCL-CLIN-002A v2.9 (narrative and BPMN).", []);
  return {
    ...blank, details, graph, resultField: "route.name",
    checkIn: inOrder([
      message("Welcome", "Hello. These questions help your sleep team plan your care. They take about four minutes."),
      yesNo("Sleepy driving", "In the last two weeks, have you nodded off or nearly nodded off while driving?"),
      yesNo("Drives for work", "Do you drive a lorry or a bus for work?"),
      { type: "score", name: "Sleep quality", text: "How well did you sleep last night?", max: 10, minLabel: "Very badly", maxLabel: "Very well" },
      yesNo("Legs", "Do your legs feel restless in the evening, so that you have to move them?"),
      yesNo("Acting out dreams", "Has anyone told you that you shout, kick or act out your dreams?"),
      yesNo("Blocked nose", "Is your nose blocked most nights?"),
      { type: "question", name: "Anything else", text: "Is there anything else you want your sleep team to know?" },
      message("Thank you", "Thank you. Do not drive if you feel sleepy. Your sleep team will be in touch."),
    ]),
    followUps: [
      followUp("Two week check", 14, "days", ["questionnaire", "photo"], "How are you getting on with your treatment? If you use a mask, please send a photo of you wearing it."),
      followUp("30 day CPAP check", 30, "days", ["questionnaire"], "Please tell us how often you use your CPAP, and about any problems with the mask."),
      followUp("Six week check", 6, "weeks", ["questionnaire"], "Please answer the sleep questions again, so the weekly team meeting can see what has changed."),
      followUp("90 day check", 90, "days", ["questionnaire", "checkIn"], "Please tell us how you are sleeping now, and whether you still feel sleepy in the day."),
    ],
    tests: patients.map(([name, changes, expected], n) => ({ id: `test-${n + 1}`, name, expected, values: { ...usual, ...changes } })),
  };
}

/** Replaced by a fuller example. Hidden from the list unless somebody has edited it. */
export const RETIRED_EXAMPLES = ["EXAMPLE-FOUR-TRACK-SLEEP"];
export const examplePathways = (): { id: string; content: AuthoredPathway }[] => [
  { id: "EXAMPLE-HEART-FAILURE", content: heartFailure() },
  { id: "EXAMPLE-SLEEP", content: wholeSleepPathway() },
  { id: "EXAMPLE-WOUND-CHECK", content: afterSurgery() },
];
