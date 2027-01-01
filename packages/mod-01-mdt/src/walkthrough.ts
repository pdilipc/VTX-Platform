/**
 * "Simulate workflow" from the V3.1 prototype, on the real care loop. Each step is done through the same rules as real work,
 * signed in as the person who holds it, with the made-up answers of the example. Pure functions, so the portal can use them.
 */
import type { WardEpisode } from "./wards.js";
import type { LoopView } from "./loop.js";
import { CONFIRM, news2, vitalLine, type ActKind, type Device, type OpenPhase } from "./loop-model.js";
import { REHAB_CONFIRM, type RehabActKind, type RehabDecision, type RehabOpenPhase } from "./rehab-model.js";
import { noAllergy, type PatientCard } from "./patient-card.js";

/** Named after how each one ends. The names and the order are the prototype's. */
export const WALKS = {
  PAUSED: { label: "Pathway, rehab paused", about: "The GP treats Arthur on his pathway. The rehab lead pauses recoveriX and therapy until he is well enough." },
  MODIFIED: { label: "Pathway, rehab modified", about: "The same plan, but rehab goes on with lighter sessions, a readiness check and a report to the lead." },
  WARD: { label: "Infection monitoring ward", about: "Arthur stays at home on the monitoring ward, and the rehab lead pauses his sessions." },
  HOSPITAL: { label: "Red flag: 999", about: "New confusion after the bloods. The nurse calls 999 straight from the escalation plan." },
  DISMISSED: { label: "False alarm", about: "The sensor had moved. The nurse dismisses the alert with a reason." },
} as const;
export type Walk = keyof typeof WALKS;
export const isWalk = (x: string | null): x is Walk => !!x && Object.hasOwn(WALKS, x);

const ALL: OpenPhase[] = ["DECIDE", "ASSIGN_CHECK", "CHECK", "DECIDE_BLOODS", "BLOODS", "SBAR", "GP", "PHARMACY", "ACK"];
const ORDER: Record<Walk, OpenPhase[]> = {
  PAUSED: ALL, MODIFIED: ALL, WARD: ALL,
  HOSPITAL: ["DECIDE", "ASSIGN_CHECK", "CHECK", "DECIDE_BLOODS", "BLOODS", "SBAR", "ACK"],
  DISMISSED: ["DECIDE"],
};
/** What follows once the alert has a plan. */
const PAUSE: RehabOpenPhase[] = ["DECIDE", "CONFIRM"];
const REHAB: Record<Walk, RehabOpenPhase[]> = { PAUSED: PAUSE, WARD: PAUSE, MODIFIED: ["DECIDE", "CONFIRM", "READINESS", "REPORT"], HOSPITAL: [], DISMISSED: [] };
/** The lead's answer in a walk-through. */
export const walkDecision = (w: Walk | null): RehabDecision | null => (w === "MODIFIED" ? "MODIFY" : w === "PAUSED" || w === "WARD" ? "PAUSE" : null);
/** In the prototype the same story with the pathway keeping the patient. */
export const HOME_TEXT = {
  recommendation: "Can the pathway team manage this with oral antibiotics? He has a penicillin allergy and eGFR 52. Or should he join the Infection monitoring ward?",
  gpNote: "Nitrofurantoin 100 mg twice daily for 5 days. Push fluids. Call me if NEWS2 rises or new confusion",
};
export const atHome = (w: Walk | null) => w === "PAUSED" || w === "MODIFIED";

/** The prototype's ward days after the first. A walk-through records them with today's time. */
export const WARD_DAYS = [
  { say: "Later: day 2, 11:00. The ward lead reviews Arthur and Jean by video. The culture is back and the antibiotic fits, so the plan goes on.", how: "VIDEO", score: "NEWS2 3", note: "Temperature 37.6, drinking well. Culture E. coli, sensitive to nitrofurantoin. Continue. Repeat POCT tomorrow", values: [["Day 2 of 5", false], ["Latest 3", false], ["Drinking well", true]] },
  { say: "Later: day 3, 11:00. Phone review. The repeat bloods are in range and metformin is restarted.", how: "PHONE", score: "NEWS2 1", note: "Temperature 37.0. POCT green, creatinine 1.08 times baseline. R. Shah: no side effects, metformin restarted", values: [["Day 3 of 5", false], ["3, 1", false], ["Back to usual", true]] },
  { say: "Later: day 5, 11:00. Video review. The course is complete and all three return criteria are met.", how: "VIDEO", score: "NEWS2 0", note: "Course complete, NEWS2 0 to 1 for 48 h. Return criteria met", values: [["Course complete", true], ["1, 0, 0", true], ["Back to usual", true]] },
] as const;
export const WARD_SUMMARY = "Infection treated, course complete, NEWS2 0 to 1 for 48 h. Temporary Dozee limit taken off. Rehab can restart when the lead agrees";

const ukClock = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }).format(new Date(iso));
/** What the record can already fill in on the SBAR. */
export function sbarDraft(v: LoopView, card: PatientCard | null) {
  const c = v.check, bloods = v.steps.find((s) => s.what.startsWith("Bloods: "));
  return {
    situation: `${v.signal.title} since ${ukClock(v.signal.sinceUtc)}.${c ? ` Home check: NEWS2 ${news2(c.vitals).total}. ${vitalLine(c.vitals)}.` : ""}`,
    background: [v.signal.background, card && (noAllergy(card) ? "No known allergies." : `Allergy: ${card.allergies}.`), card?.respect && `ReSPECT: ${card.respect}.`].filter(Boolean).join(" "),
    assessment: bloods ? `${bloods.what}. ${bloods.detail}.` : "", recommendation: "",
  };
}

export const RED_FLAG_NOTE = "New confusion, reported by Jean. NEWS2 repeated at the bedside: 7. 999 called under the escalation plan";
/** `on`: which of the two loops the step belongs to. */
export interface WalkStep { n: number; of: number; say: string; on: "loop" | "rehab" | "ward"; kind: ActKind | RehabActKind | "REVIEW" | "STEP_DOWN" | "ACCEPT_BACK"; body: Record<string, unknown> }

/** The next step of a walk-through, or null when the loop is closed or someone took another route by hand. */
export function walkStep(v: LoopView, walk: Walk, card: PatientCard | null, now: Date, stay: WardEpisode | null = null): WalkStep | null {
  const ex = v.signal.example, phase = v.phase;
  const of = ORDER[walk].length + REHAB[walk].length + (walk === "WARD" ? WARD_DAYS.length + 2 : 0);
  if (phase === "CLOSED") return rehabStep(v, walk, of) ?? (walk === "WARD" && stay && v.rehab && v.rehab.seen > REHAB.WARD.length ? wardStep(stay, of) : null);
  const i = ORDER[walk].indexOf(phase as OpenPhase);
  if (!ex || i < 0) return null;
  const at = (h: number) => new Date(now.getTime() + h * 3_600_000).toISOString();
  const pick = (name: string) => (v.people.find((p) => p.name.startsWith(name)) ?? v.people[0])?.memberId ?? "";
  const step = (say: string, kind: ActKind, body: Record<string, unknown>): WalkStep => ({ n: i + 1, of, say, on: "loop", kind, body });
  switch (phase) {
    case "DECIDE": return walk === "DISMISSED"
      ? step("The nurse checks the Dozee signal: the sensor had moved. The alert is dismissed with a reason and Arthur goes back to monitoring.", "DECIDE", { decision: "DISMISS", reason: "ARTEFACT", note: "" })
      : step("Breathing 24 and pulse 104 overnight, above Arthur's usual. The alert waits for a nurse to decide, and the nurse acts on it.", "DECIDE", { decision: "REVIEW", reason: null, note: "" });
    case "ASSIGN_CHECK": return step("The nurse picks who visits, when it is due and which devices to use, and adds a note for the visit.", "ASSIGN_CHECK", { memberId: pick("T. Brown"), dueAt: at(2), devices: ["MOUTHLAB", "ECG", "URINE", "GLUCOSE"] satisfies Device[], note: ex.checkNote });
    case "CHECK": return step(`The healthcare assistant takes the readings at home: NEWS2 ${news2(ex.vitals).total}, temperature ${ex.vitals.temperature} °C. They add a note for the nurse.`, "CHECK", { vitals: ex.vitals, deviceResults: ex.deviceResults, confirmed: [...CONFIRM.CHECK], note: ex.visitNote });
    case "DECIDE_BLOODS": return step("Back with the nurse. Bloods come before the GP, so the nurse sends the community nurse, with a note.", "ASSIGN_BLOODS", { memberId: pick("A. Reid"), dueAt: at(1), note: ex.bloodsNote });
    case "BLOODS": return step(`The community nurse runs the blood panel at home: lactate ${ex.bloods.lactate}, amber. A urine sample goes for culture.`, "BLOODS", { bloods: ex.bloods, band: ex.band, confirmed: [...CONFIRM.BLOODS], note: ex.bloodsResultNote });
    case "SBAR": {
      if (walk === "HOSPITAL") return step("Before the SBAR goes, Jean reports new confusion. That is a red flag in Arthur's plan. The nurse calls 999 by phone and records it. No GP decision is needed.", "RED_FLAG", { note: RED_FLAG_NOTE });
      const d = sbarDraft(v, card);
      if (atHome(walk)) return step("The nurse writes the SBAR and asks if the pathway team can manage this at home.", "SBAR", { ...d, assessment: `${ex.assessment} ${d.assessment}`.trim(), recommendation: HOME_TEXT.recommendation, respondBy: at(1), admit: false });
      return step("The nurse writes the SBAR, says what they would like to happen, and admits Arthur to the Infection monitoring ward. He stays at home.", "SBAR", { ...d, assessment: `${ex.assessment} ${d.assessment}`.trim(), recommendation: ex.recommendation, respondBy: at(1), admit: true });
    }
    case "GP": return atHome(walk) ? step("The GP reads the SBAR and decides: manage on the pathway with an oral antibiotic, with a note for the nurse.", "GP", { outcome: "HOME", newMedicine: true, note: HOME_TEXT.gpNote }) : step("The GP reads the SBAR as ward lead and decides: an oral antibiotic for 5 days, with a review at 11:00 each day.", "GP", { outcome: "WARD", newMedicine: true, note: ex.gpNote });
    case "PHARMACY": return step("The pharmacist checks the medicines before the first dose: kidney function, interactions, allergy and sick-day rules.", "PHARMACY", { confirmed: [...CONFIRM.PHARMACY], note: ex.pharmacyNote });
    case "ACK": return step(walk === "HOSPITAL" ? "The nurse acknowledges once Arthur has been handed over. Rehab is suspended and the loop closes." : "The nurse reviews the checks this plan will start, then accepts it. The loop closes and each check goes to a named person.", "ACK", { note: "" });
  }
}

function rehabStep(v: LoopView, walk: Walk, of: number): WalkStep | null {
  const r = v.rehab, ex = r?.setup.example, i = (r?.seen ?? 0) - 1, phase = REHAB[walk][i], decision = walkDecision(walk);
  if (!r || !ex || !decision || !phase || r.phase !== phase) return null;
  const step = (say: string, kind: RehabActKind, body: Record<string, unknown>): WalkStep => ({ n: ORDER[walk].length + i + 1, of, say, on: "rehab", kind, body });
  const paused = decision === "PAUSE";
  switch (phase) {
    case "DECIDE": return step(paused ? "The rehab lead decides: pause recoveriX, PT and OT, and extend the course." : "The rehab lead decides: continue, modified. recoveriX runs for 30 minutes with FES off.", "DECIDE", { decision, note: ex.why[decision] });
    case "CONFIRM": return step(paused ? "The technician cancels the sessions, tells Arthur and Jean, and confirms. A daily restart check follows." : "The technician confirms the modified session and tells Arthur and Jean. The readiness check comes next.", "CONFIRM", { confirmed: [...REHAB_CONFIRM.CONFIRM[decision]], note: "" });
    case "READINESS": { const x = ex.readiness; return step(`Before the session the technician checks temperature ${x.temperature} °C, fatigue ${x.fatigue}/10 and BP ${x.systolic}/${x.diastolic}. The lead asked for a modified session, so that is what goes ahead.`, "READINESS", { ...x, confirmed: [...REHAB_CONFIRM.READINESS], decision: "MODIFY", note: "" }); }
    case "REPORT": return step("The session report goes back to the lead, and the rehab decision is complete.", "REPORT", { minutes: ex.minutes, accuracy: ex.accuracy, note: ex.note });
    case "RESTART": return null;
  }
}

function wardStep(s: WardEpisode, of: number): WalkStep | null {
  const day = WARD_DAYS[s.reviews], step = (left: number, say: string, kind: WalkStep["kind"], body: Record<string, unknown>): WalkStep => ({ n: of - left, of, say, on: "ward", kind, body });
  if (s.steppedDown) return step(0, "The neurorehab nurse accepts Arthur back to the pathway. Until then he still belongs to the ward.", "ACCEPT_BACK", {});
  if (!day) return step(1, "The ward lead steps Arthur down, with a summary for the pathway team.", "STEP_DOWN", { note: WARD_SUMMARY });
  return s.plan?.criteria.length === day.values.length ? step(1 + WARD_DAYS.length - s.reviews, day.say, "REVIEW", { how: day.how, score: day.score, note: day.note, criteria: day.values.map(([value, met]) => ({ value, met })) }) : null;
}

/** For the last card: how many people took part and how often the work changed hands. */
export function walkTotals(v: LoopView) {
  const who = [...v.steps, ...(v.rehab?.steps.slice(1) ?? [])].map((s) => s.by);
  return { people: new Set(who).size, handovers: who.filter((w, i) => i > 0 && w !== who[i - 1]).length, steps: who.length };
}

/**
 * The prototype's numbered workflows. Each one is a part of a walk-through. What has to happen before it is done for the
 * person first, through the same rules, so that every workflow can start on its own.
 */
export const FLOWS = {
  ALERT: { label: "Patient alert management", about: "From the overnight signal to the plan accepted and the loop closed.", after: null, scenarios: { WARD: "Infection monitoring ward", PAUSED: "Manage on pathway", HOSPITAL: "Red flag: 999", DISMISSED: "False alarm" } },
  REHAB: { label: "Neurorehab lead decision", about: "Dr L. Osei decides on rehab during the infection, and the technician confirms.", after: "ALERT", scenarios: { WARD: "Pause rehab", MODIFIED: "Continue, modified" } },
  WARD: { label: "Infection ward admission and discharge", about: "From the admission note through daily reviews to discharge back to the pathway.", after: "ALERT", scenarios: { WARD: "Infection monitoring ward" } },
} as const satisfies Record<string, { label: string; about: string; after: string | null; scenarios: Partial<Record<Walk, string>> }>;
export type Flow = keyof typeof FLOWS;
export const isFlow = (x: string | null): x is Flow => !!x && Object.hasOwn(FLOWS, x);

const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
/** Which steps of the walk-through a workflow shows. The others up to its last step are done for the person. */
export function flowSteps(flow: Flow, walk: Walk): number[] {
  const alert = ORDER[walk].length, rehab = alert + REHAB[walk].length, all = rehab + (walk === "WARD" ? WARD_DAYS.length + 2 : 0);
  return flow === "ALERT" ? range(1, alert) : flow === "REHAB" ? range(alert + 1, rehab) : [...range(ORDER[walk].indexOf("SBAR") + 1, alert), ...range(rehab + 1, all)];
}
/** What the prototype offers at the end of a workflow. It carries on with the same example. */
export const nextFlow = (flow: Flow, walk: Walk): Flow | null => (walk === "WARD" && flow !== "WARD" ? "WARD" : flow === "ALERT" && REHAB[walk].length ? "REHAB" : null);

/** The time in the prototype's story. The record keeps the real time. */
const STORY = ["07:42", "07:45", "09:50", "10:01", "11:00", "11:08", "11:20", "11:38", "11:45", "11:50", "12:05"];
const LATER: Partial<Record<Walk, string[]>> = { MODIFIED: ["13:55", "14:50"], WARD: ["Tue 11:00", "Wed 11:00", "Fri 11:00", "Fri 11:15", "Fri 14:02"] };
export const storyTime = (walk: Walk, n: number): string => (walk === "HOSPITAL" && n === 7 ? "11:10" : STORY[n - 1] ?? LATER[walk]?.[n - 1 - STORY.length] ?? "");
/** From the signal at 02:10 to the end of the alert. */
export function storyLength(walk: Walk): string {
  const [h, m] = storyTime(walk, ORDER[walk].length).split(":").map(Number), min = h! * 60 + m! - 130;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}
