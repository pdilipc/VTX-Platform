/**
 * The rehab decision loop: may therapy go ahead while the patient is unwell, who decides, who tells the patient, and what came back.
 * Steps and wording are those of the V3.1 prototype. Pure functions and no imports with code, so the portal can use it.
 */
import type { TeamRole } from "./roles.js";

export const REHAB_STATIONS = {
  EPISODE: { label: "Episode", letter: "E", what: "The rehab team hears about the alert" }, LEAD: { label: "Lead", letter: "L", what: "The pathway lead decides: pause, modify or continue" },
  TECHNICIAN: { label: "Technician", letter: "T", what: "The technician confirms and tells the patient" }, READINESS: { label: "Readiness", letter: "C", what: "Check before the session" },
  REPORT: { label: "Report", letter: "R", what: "Session report back to the lead" },
} as const;
export type RehabStation = keyof typeof REHAB_STATIONS;
export const REHAB_STATION_IDS = Object.keys(REHAB_STATIONS) as RehabStation[];

const THERAPIST = ["OCCUPATIONAL_THERAPIST", "PHYSIOTHERAPIST"] as const;
export const REHAB_PHASES = {
  DECIDE: { station: "LEAD", now: "Lead decision", task: "Rehab: pause, modify or continue?", roles: ["PATHWAY_LEAD"] },
  CONFIRM: { station: "TECHNICIAN", now: "Technician confirms", task: "Confirm the rehab decision and tell the patient", roles: THERAPIST },
  READINESS: { station: "READINESS", now: "Readiness check", task: "Readiness check before the session", roles: THERAPIST },
  RESTART: { station: "READINESS", now: "Daily restart check", task: "Daily check: can rehab restart?", roles: THERAPIST },
  REPORT: { station: "REPORT", now: "Session report", task: "Send the session report to the lead", roles: THERAPIST },
} as const satisfies Record<string, { station: RehabStation; now: string; task: string; roles: readonly TeamRole[] }>;
export type RehabOpenPhase = keyof typeof REHAB_PHASES;
/** WAITING: the alert has no plan yet. SUSPENDED: the patient went to hospital. */
export type RehabPhase = RehabOpenPhase | "WAITING" | "SUSPENDED" | "CLOSED";

export const REHAB_DECISIONS = { PAUSE: "Pause and extend the course", MODIFY: "Continue, modified", GO: "Continue as planned" } as const;
export type RehabDecision = keyof typeof REHAB_DECISIONS;
export const SESSION_DECISIONS = { PROCEED: "Proceed", MODIFY: "Modify", DEFER: "Defer" } as const;
export type SessionDecision = keyof typeof SESSION_DECISIONS;
export const REHAB_CONFIRM = {
  CONFIRM: { PAUSE: ["Sessions cancelled", "Patient and carer told"], MODIFY: ["Sessions and kit set to the modified plan", "Patient and carer told"], GO: ["Patient and carer told"] },
  READINESS: ["No new stroke symptoms or confusion", "No falls since the last session"],
} as const;

export interface RehabSession { atUtc: string; what: string; who: string; kind: "DEVICE" | "THERAPY" }
/** What the lead and the technician work from. It comes with the patient's record, not from VTX. */
export interface RehabSetup {
  course: string; ends: string; /** If the course is paused. */ endsIfPaused: string; /** What each decision means for this patient. */ options: Record<RehabDecision, string>;
  sessions: RehabSession[]; /** Rehab may restart when the lead's criteria are all met. */ criteria: string[]; fatigue: string;
  example: { why: Record<RehabDecision, string>; readiness: { temperature: number; fatigue: number; systolic: number; diastolic: number }; minutes: number; accuracy: number; note: string } | null;
}

export type RehabAct =
  | { kind: "DECIDE"; decision: RehabDecision; note: string }
  | { kind: "CONFIRM"; confirmed: string[]; note: string }
  | { kind: "RESTART"; met: string[]; note: string }
  | { kind: "READINESS"; temperature: number; fatigue: number; systolic: number; diastolic: number; confirmed: string[]; decision: SessionDecision; note: string }
  | { kind: "REPORT"; minutes: number; accuracy: number | null; note: string };
export type RehabEvent = { kind: "OPENED"; setup: RehabSetup; pathway: string; why: string } | RehabAct | { kind: "STOPPED" };
export type RehabActKind = RehabAct["kind"];
export const READINESS_RANGES = { temperature: [25, 45], fatigue: [0, 10], systolic: [40, 300], diastolic: [20, 200] } as const;

/** What the prototype treats as too unwell. Shown as a caution: the clinical lead has not confirmed these, so VTX does not block on them. */
export function cautions(r: { temperature: number; fatigue: number; systolic: number; diastolic: number }): string[] {
  return [
    r.temperature >= 37.8 && "Temperature 37.8 °C or more. The prototype defers the session",
    r.systolic >= 200 || r.diastolic >= 110 ? "Blood pressure 200/110 or more. The prototype defers the session" : (r.systolic >= 180 || r.diastolic >= 100) && "Blood pressure 180/100 or more. The prototype allows only a modified session",
    r.fatigue > 6 && "Fatigue above 6 out of 10. The prototype allows only a modified session",
  ].filter((x): x is string => !!x);
}

export interface RehabState { phase: RehabPhase; decision: RehabDecision | null; met: string[]; done: Partial<Record<RehabStation, string>>; /** The session that was checked, and how it ended. */ session: { checkedAt: string; result: "DONE" | "DEFERRED" | null } | null }
export function rehabState(events: { event: RehabEvent; atUtc: string }[]): RehabState {
  const s: RehabState = { phase: "WAITING", decision: null, met: [], done: {}, session: null };
  for (const { event: e, atUtc } of events) switch (e.kind) {
    case "OPENED": s.done = { EPISODE: atUtc }; s.phase = "DECIDE"; break;
    case "DECIDE": s.done.LEAD = atUtc; s.decision = e.decision; s.phase = "CONFIRM"; break;
    case "CONFIRM": s.done.TECHNICIAN = atUtc; s.phase = s.decision === "PAUSE" ? "RESTART" : "READINESS"; break;
    case "RESTART": {
      s.met = e.met;
      const setup = events[0]!.event;
      // All met: round the ring again, starting with a new decision.
      if (setup.kind === "OPENED" && setup.setup.criteria.every((c) => e.met.includes(c))) { s.phase = "DECIDE"; s.done = { EPISODE: s.done.EPISODE! }; }
      break;
    }
    case "READINESS": s.done.READINESS = atUtc; s.session = { checkedAt: atUtc, result: e.decision === "DEFER" ? "DEFERRED" : null }; if (e.decision === "DEFER") { s.done.REPORT = atUtc; s.phase = "CLOSED"; } else s.phase = "REPORT"; break;
    case "REPORT": s.done.REPORT = atUtc; s.session!.result = "DONE"; s.phase = "CLOSED"; break;
    case "STOPPED": s.phase = "CLOSED"; break;
  }
  return s;
}
export const rehabStationState = (s: RehabState, x: RehabStation): "DONE" | "NOW" | "TODO" => s.done[x] ? "DONE" : s.phase in REHAB_PHASES && REHAB_PHASES[s.phase as RehabOpenPhase].station === x ? "NOW" : "TODO";

const DAY = 86_400_000;
/** What happens to one session of the course, in words. */
export function sessionState(x: RehabSession, s: RehabState, all: RehabSession[], now: Date): { text: string; tone: "ok" | "warn" | "bad" | "plain" } {
  // The readiness check is for the next session from when it was made.
  if (s.session?.result && all.find((y) => y.atUtc > s.session!.checkedAt) === x) return s.session.result === "DONE" ? { text: "Done", tone: "ok" } : { text: "Deferred", tone: "bad" };
  const soon = new Date(x.atUtc).getTime() - now.getTime() < 2.5 * DAY;
  if (s.phase === "SUSPENDED") return { text: "Suspended, in hospital", tone: "bad" };
  if (s.phase === "WAITING") return soon ? { text: "At risk, alert open", tone: "warn" } : { text: "Planned", tone: "plain" };
  if (s.phase === "DECIDE") return soon ? { text: "On hold until the lead decides", tone: "warn" } : { text: "Provisional", tone: "plain" };
  if (s.decision === "PAUSE") return soon ? { text: "Paused", tone: "bad" } : { text: "Resumes if the criteria are met", tone: "warn" };
  if (s.decision === "MODIFY") return { text: x.kind === "DEVICE" ? "Go ahead, modified" : "Go ahead, light", tone: "warn" };
  return { text: "Go ahead", tone: "ok" };
}

export function describeRehab(e: RehabEvent): { what: string; detail: string } {
  switch (e.kind) {
    case "OPENED": return { what: "Rehab on hold", detail: e.why };
    case "DECIDE": return { what: `Lead decided: ${REHAB_DECISIONS[e.decision].toLowerCase()}`, detail: e.note };
    case "CONFIRM": return { what: "Technician confirmed", detail: [...e.confirmed, e.note].filter(Boolean).join(". ") };
    case "RESTART": return { what: `Restart check: ${e.met.length} met`, detail: [...e.met, e.note].filter(Boolean).join(". ") };
    case "READINESS": return { what: `Readiness check: ${{ PROCEED: "session goes ahead", MODIFY: "modified session", DEFER: "session deferred" }[e.decision]}`, detail: [`Temperature ${e.temperature} °C, fatigue ${e.fatigue}/10, BP ${e.systolic}/${e.diastolic}`, e.note].filter(Boolean).join(". ") };
    case "REPORT": return { what: "Session report sent", detail: [`${e.minutes} min${e.accuracy === null ? "" : `, max accuracy ${e.accuracy}%`}`, e.note].filter(Boolean).join(". ") };
    case "STOPPED": return { what: "Stopped: the example was started again", detail: "" };
  }
}
