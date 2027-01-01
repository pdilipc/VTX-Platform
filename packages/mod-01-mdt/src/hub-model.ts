/** Alerts hub: the filters and the shift handover, counted from the rows. No imports from the server side, so the portal can use it. */
import { addDays, ukClock, ukInstant } from "./meeting-model.js";
import type { PatientLevel } from "./patient-card.js";
import { ukDate } from "./readiness.js";

export interface HubFacts { level: PatientLevel; mine: boolean; overdue: boolean; accepted: boolean; last: { atUtc: string; inVtx: boolean } | null }
/** In the order of the prototype. "No open alert" stands for its "Stable", because VTX never calls a patient stable. */
export const HUB_FILTERS = {
  action: { label: "Needs action", has: (r) => r.level !== "NONE" },
  mine: { label: "Mine", has: (r) => r.mine },
  overdue: { label: "Overdue", has: (r) => r.overdue },
  urgent: { label: "Urgent", has: (r) => r.level === "URGENT" },
  review: { label: "Review", has: (r) => r.level === "REVIEW" },
  "no-data": { label: "No data", has: (r) => r.level === "NO_DATA" },
  none: { label: "No open alert", has: (r) => r.level === "NONE" },
  all: { label: "All", has: () => true },
} satisfies Record<string, { label: string; has: (r: HubFacts) => boolean }>;
export type HubFilter = keyof typeof HUB_FILTERS;

/** Shifts change at 08:00 and 20:00 UK time, as in the prototype. */
export function shiftAt(now: Date): { from: Date; until: Date } {
  const today = ukDate(now), clock = ukClock(now);
  if (clock < "08:00") return { from: ukInstant(addDays(today, -1), "20:00"), until: ukInstant(today, "08:00") };
  if (clock < "20:00") return { from: ukInstant(today, "08:00"), until: ukInstant(today, "20:00") };
  return { from: ukInstant(today, "20:00"), until: ukInstant(addDays(today, 1), "08:00") };
}
/** What the next shift needs to know. The prototype's "notes outstanding" is "overdue" here: VTX accepts no finished step without its note. */
export function handoverOf<R extends HubFacts>(rows: R[], from: Date): { waiting: R[]; acted: R[]; overdue: R[] } {
  return {
    waiting: rows.filter((r) => r.level !== "NONE" && !r.accepted),
    acted: rows.filter((r) => r.last?.inVtx && new Date(r.last.atUtc) >= from),
    overdue: rows.filter((r) => r.overdue),
  };
}
