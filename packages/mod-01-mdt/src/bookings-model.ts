/** One booking holds the person, the place and the equipment together, so none of them can be given away twice. No imports with code, so the portal can use it. */
import type { TeamRole } from "./roles.js";

/** Places with `one` can hold one booking at a time. */
export const PLACES = { HOME: { label: "At the patient's home", one: false }, ROOM: { label: "Clinic room", one: true }, VIDEO: { label: "By video", one: false }, PHONE: { label: "By phone", one: false } } as const;
export type Place = keyof typeof PLACES;
/** How many there are is made up for the demo. */
export const KIT = { RECOVERIX: { label: "recoveriX kit", units: 1 }, MOUTHLAB: { label: "MouthLab", units: 2 }, ANALYSER: { label: "Blood analyser", units: 1 }, ECG: { label: "12-lead ECG", units: 1 } } as const;
export type Kit = keyof typeof KIT;
export const BOOKING_KINDS = {
  VISIT: { label: "Visit or appointment", roles: ["HEALTHCARE_ASSISTANT", "COMMUNITY_NURSE", "SPECIALIST_NURSE", "OCCUPATIONAL_THERAPIST", "PHYSIOTHERAPIST"], minutes: 30 },
  RECOVERIX: { label: "recoveriX session", roles: ["OCCUPATIONAL_THERAPIST", "PHYSIOTHERAPIST"], minutes: 60 },
} as const satisfies Record<string, { label: string; roles: readonly TeamRole[]; minutes: number }>;
export type BookingKind = keyof typeof BOOKING_KINDS;
export const MINUTES = { min: 10, max: 240 } as const;
export const SESSION_CONFIRM = ["Skin under the FES electrodes checked", "EEG cap fitted, signal check passed"] as const;
export const SESSION_OPTIONS = { PROCEED: { title: "Proceed", sub: "Full session, 45 min, FES on" }, MODIFY: { title: "Modify", sub: "30 min, FES off" }, DEFER: { title: "Defer", sub: "Do not start. The report goes to the pathway lead" } } as const;
export type SessionChoice = keyof typeof SESSION_OPTIONS;

export interface Slot { memberId: string; startsAt: string; minutes: number }
export interface SessionReport { temperature: number; fatigue: number; systolic: number; diastolic: number; confirmed: string[]; decision: SessionChoice; minutes: number | null; accuracy: number | null; note: string }
export type BookingAct = ({ kind: "MOVE"; why: string } & Slot) | { kind: "CANCEL"; why: string } | { kind: "DONE"; note: string } | ({ kind: "SESSION" } & SessionReport);
export interface Booked extends Slot { kind: "BOOKED"; type: BookingKind; patientRef: string; pathway: string; what: string; place: Place; kit: Kit[]; /** The task this is the time for. Its owner then does the visit. */ taskId: string | null }
export type BookingEvent = Booked | BookingAct;
export type BookingStatus = "PLANNED" | "DONE" | "DEFERRED" | "CANCELLED";

export interface BookingState extends Omit<Booked, "kind"> { status: BookingStatus; /** What came of it, or why it was moved or cancelled. */ note: string; moved: number }
export function bookingState(events: BookingEvent[]): BookingState {
  const { kind: _, ...first } = events[0] as Booked;
  const s: BookingState = { ...first, status: "PLANNED", note: "", moved: 0 };
  for (const e of events.slice(1)) switch (e.kind) {
    case "MOVE": Object.assign(s, { memberId: e.memberId, startsAt: e.startsAt, minutes: e.minutes, note: `Moved: ${e.why}`, moved: s.moved + 1 }); break;
    case "CANCEL": s.status = "CANCELLED"; s.note = e.why; break;
    case "DONE": s.status = "DONE"; s.note = e.note; break;
    case "SESSION": s.status = e.decision === "DEFER" ? "DEFERRED" : "DONE"; s.note = describeSession(e); break;
  }
  return s;
}
export const describeSession = (r: SessionReport) => [r.decision === "DEFER" ? "Session deferred" : `${r.decision === "MODIFY" ? "Modified" : "Full"} session, ${r.minutes} min${r.accuracy === null ? "" : `, max accuracy ${r.accuracy}%`}`,
  `Before: temperature ${r.temperature} °C, fatigue ${r.fatigue}/10, blood pressure ${r.systolic}/${r.diastolic}`, r.note].filter(Boolean).join(". ");

/** One line of the week. `source`: a booking, a session of a rehab decision on the patient's page, or an MDT meeting. */
export interface WeekItem {
  id: string; source: "BOOKING" | "REHAB" | "MEETING"; type: BookingKind | null; seen: number; taskId: string | null; /** Recorded on the patient's page, not in the week. */ onPage: boolean;
  memberId: string | null; person: string; patientRef: string | null; name: string; what: string; startsAtUtc: string; endsAtUtc: string;
  place: string; address: string; kit: string[]; status: { text: string; tone: "ok" | "warn" | "bad" | "plain" }; note: string;
  /** Still to happen, or still to be recorded. */ open: boolean; mine: boolean; /** Why the session cannot start now. */ hold: string | null; /** Overlaps with something else this person has. */ clash: string | null;
}
export interface Week {
  from: string; days: string[]; today: string; canBook: boolean; myMemberId: string | null;
  people: { memberId: string; name: string; kinds: BookingKind[]; pathways: string[] }[]; items: WeekItem[];
  /** Work for visiting staff and therapists that has no time yet. */ unbooked: { taskId: string; title: string; patientRef: string; name: string; ownerId: string; owner: string; dueAtUtc: string }[];
}
