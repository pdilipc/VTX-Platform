/** Pathway MDT meetings: the steps an agenda item is made of, and what they add up to. No imports from the server side, so the portal can use it. */
import { ukDate } from "./readiness.js";
import { roleInfo, type PathwayKey, type TeamRole } from "./roles.js";

/** One MDT for each of these, as in the V3.1 prototype. The sleep MDT has its own readiness rules and its own page. */
export const MEETING_PATHWAYS = ["neurorehab", "respiratory", "cardiovascular"] as const satisfies readonly PathwayKey[];

export const MEETING_DECISIONS = {
  ENDORSE: "Endorse the GP plan", OVERRIDE: "Override the plan", AGREE: "Agree the current plan", CHANGE: "Change the plan", DEFER: "Defer to the next MDT",
} as const;
export type MeetingDecision = keyof typeof MEETING_DECISIONS;
export const MEETING_DECISION_IDS = Object.keys(MEETING_DECISIONS) as MeetingDecision[];
/** With a GP plan on the table the question is about that plan. Otherwise it is about the plan the patient already has. */
export const decisionsFor = (gpPlan: boolean): MeetingDecision[] => (gpPlan ? ["ENDORSE", "OVERRIDE", "DEFER"] : ["AGREE", "CHANGE", "DEFER"]);

/** Whose view the meeting needs beforehand. */
export const NEEDS = {
  CARDIOLOGY: { label: "Cardiovascular specialist", role: "PATHWAY_LEAD", pathway: "cardiovascular" },
  RESPIRATORY: { label: "Respiratory specialist", role: "PATHWAY_LEAD", pathway: "respiratory" },
  NEUROREHAB: { label: "Neurorehabilitation specialist", role: "PATHWAY_LEAD", pathway: "neurorehab" },
  PHARMACIST: { label: "Clinical pharmacist", role: "IP_PHARMACIST", pathway: null },
  MENTAL_HEALTH: { label: "Mental health", role: "MENTAL_HEALTH_PRACTITIONER", pathway: null },
  GP: { label: "Verada GP", role: "VIRTUAL_WARD_MD", pathway: null },
  NEURO_NURSE: { label: "Neurorehabilitation nurse", role: "SPECIALIST_NURSE", pathway: "neurorehab" },
  VIRTUAL_NURSE: { label: "Virtual nurse", role: "VIRTUAL_HUB_NURSE", pathway: null },
  OT: { label: "Occupational therapist", role: "OCCUPATIONAL_THERAPIST", pathway: null },
} as const satisfies Record<string, { label: string; role: TeamRole; pathway: PathwayKey | null }>;
export type Need = keyof typeof NEEDS;
export const NEED_IDS = Object.keys(NEEDS) as Need[];
export const fills = (m: { roles: readonly string[]; pathways: readonly string[] }, n: Need) => m.roles.includes(NEEDS[n].role) && (NEEDS[n].pathway === null || m.pathways.includes(NEEDS[n].pathway));

export interface Said { text: string; by: string; role: string; atUtc: string }
export interface Input extends Said { need: Need }
export interface Prep { text: string; ready: { by: string; atUtc: string } | null }
export interface MeetingAction { what: string; ownerId: string; dueOn: string }
/** Examples from the prototype for made-up patients. They fill a box, and the person still decides. */
export interface ItemExample { actions?: MeetingAction[]; inputs?: Partial<Record<Need, string[]>> }

export type ItemEvent =
  | { kind: "LISTED"; source: string; evidence: string; needs: Need[]; questions: Said[]; prep: Prep[]; inputs: Input[]; deferredFrom: { itemId: string; startsAtUtc: string } | null; example?: ItemExample }
  | { kind: "QUESTION"; text: string; role: string }
  | { kind: "INPUT"; need: Need; text: string; role: string }
  | { kind: "READY"; index: number }
  | { kind: "OUTCOME"; decision: MeetingDecision; why: string; actions: (MeetingAction & { taskId: string })[]; nextItemId: string | null };
export type Listing = Extract<ItemEvent, { kind: "LISTED" }>;
export interface StoredItemEvent { event: ItemEvent; by: { name: string; userId?: string }; atUtc: string }
export interface ItemState {
  questions: Said[]; inputs: Input[]; prep: Prep[]; needs: Need[];
  outcome: { decision: MeetingDecision; why: string; actions: (MeetingAction & { taskId: string })[]; nextItemId: string | null; by: string; atUtc: string } | null;
}

export function itemState(events: StoredItemEvent[]): ItemState {
  const first = events[0]!.event as Listing;
  const s: ItemState = { questions: [...first.questions], inputs: [...first.inputs], prep: first.prep.map((p) => ({ ...p })), needs: first.needs, outcome: null };
  for (const { event: e, by, atUtc } of events.slice(1)) {
    if (e.kind === "QUESTION") s.questions.push({ text: e.text, by: by.name, role: e.role, atUtc });
    else if (e.kind === "INPUT") s.inputs.push({ need: e.need, text: e.text, by: by.name, role: e.role, atUtc });
    else if (e.kind === "READY") s.prep[e.index]!.ready = { by: by.name, atUtc };
    else if (e.kind === "OUTCOME") s.outcome = { decision: e.decision, why: e.why, actions: e.actions, nextItemId: e.nextItemId, by: by.name, atUtc };
  }
  return s;
}
/** What is still missing before the meeting, in words. Empty when everything is there. */
export const missingFor = (s: Pick<ItemState, "needs" | "inputs" | "prep">): string[] =>
  [...s.needs.filter((n) => !s.inputs.some((i) => i.need === n)).map((n) => NEEDS[n].label), ...s.prep.filter((p) => !p.ready).map((p) => p.text)];

/** A person's job on a pathway MDT. Somebody who also works for the sleep MDT is not there as a sleep physician. */
const SLEEP_ONLY: readonly TeamRole[] = ["SLEEP_PHYSICIAN", "CBTI_THERAPIST", "ENT_SURGEON", "SLEEP_PHYSIOLOGIST", "PHLEBOTOMIST"];
export const meetingRole = (roles: TeamRole[]): TeamRole => roles.find((r) => !SLEEP_ONLY.includes(r)) ?? roles[0]!;
export const meetingRoleLabel = (roles: TeamRole[]) => roleInfo(meetingRole(roles)).label;

const clockOf = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const ukClock = (d: Date) => clockOf.format(d);
/** A UK date and clock time as an instant, in winter and in summer. */
export function ukInstant(date: string, clock: string): Date {
  const guess = new Date(`${date}T${clock}:00Z`);
  const ahead = ukDate(guess) !== date || ukClock(guess) !== clock;
  return ahead ? new Date(guess.getTime() - 3_600_000) : guess;
}
export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** The same clock time some days later, also when the clocks change in between. */
export const daysLater = (at: Date, days: number) => ukInstant(addDays(ukDate(at), days), ukClock(at));
