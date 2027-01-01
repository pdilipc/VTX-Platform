/** What the patient's record holds outside VTX: readings, medicines, therapy. Stands in for openEHR. No imports with code, so the portal can use it. */
import type { PatientLevel } from "./patient-card.js";
import type { ProtocolChecks } from "./protocols-model.js";
import type { TeamRole } from "./roles.js";

export interface RecordTable { title: string; note?: string; columns: string[]; rows: string[][] }
export const RECORD_TABS = { readings: "Readings", session: "Session", care: "Care plans", medicines: "Medicines", "mental-health": "Mental health", rehab: "Rehab record" } as const;
export type RecordTab = keyof typeof RECORD_TABS;

/** `holder` is who is responsible after the step. Null: nobody yet. */
export interface RecordedStep { atUtc: string; what: string; by: string; holder: string | null }
export interface PlannedStep { title: string; role: TeamRole }
export interface RecordedEpisode { episodeRef: string; title: string; steps: RecordedStep[]; planned: PlannedStep[]; /** Set when the episode was over before VTX held it. */ outcome: string | null }

/** Written down for clinicians to read. VTX never compares a reading with it. */
export interface ExamplePlan { heading: string; rules: { id: string; level: "Urgent" | "Review" | "No data"; when: string; action: string; source: string }[]; merge: string }

export interface PatientRecord {
  flag: { level: PatientLevel; why: string; episodeRef: string } | null;
  facts: { label: string; text: string }[];
  trend: { title: string; unit: string; usual: [number, number]; exampleLimit: number; points: { day: string; value: number }[] } | null;
  tabs: Partial<Record<RecordTab, RecordTable[]>>;
  examplePlan: ExamplePlan | null;
  /** Lines for the worklists of pathways and services, when they are not already among the readings. */
  worklist?: RecordTable[];
  /** Against the draft protocols. */
  checks?: ProtocolChecks;
  episodes: RecordedEpisode[];
}
