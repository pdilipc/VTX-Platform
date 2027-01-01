/**
 * Queue routing. Pure functions: the same facts always give the same answer.
 * Routing only chooses who is asked to do a piece of work. It makes no clinical
 * decision, and the person still has to accept.
 */
import { needsRegistration, type PathwayKey, type Registration, type TeamRole } from "./roles.js";

export type CheckOutcome = "CLEAR" | "RESTRICTED" | "NOT_FOUND";
export interface RegistrationCheck {
  outcome: CheckOutcome;
  checkedAtUtc: string;
  checkedBy: { name: string; registration: string };
  /** The check stops counting after this moment. */
  nextCheckDueUtc: string;
  confirmed: string[];
}
export interface TeamMember {
  memberId: string;
  orgId: string;
  /** Portal sign-in. Null: in the directory, but cannot accept work. */
  userId: string | null;
  name: string;
  roles: TeamRole[];
  pathways: PathwayKey[];
  registration: Registration | null;
  check: RegistrationCheck | null;
  active: boolean;
  onDutyUntilUtc: string | null;
}

export type Unavailable = "LEFT_TEAM" | "NO_SIGN_IN" | "NOT_CHECKED" | "CHECK_OUT_OF_DATE" | "REGISTRATION_NOT_CLEAR" | "WRONG_ROLE" | "WRONG_PATHWAY" | "OFF_DUTY";

export function registrationState(m: TeamMember, now: Date): "NOT_NEEDED" | "CLEAR" | "NOT_CHECKED" | "CHECK_OUT_OF_DATE" | "REGISTRATION_NOT_CLEAR" {
  if (!needsRegistration(m.roles)) return "NOT_NEEDED";
  if (!m.check) return "NOT_CHECKED";
  if (m.check.outcome !== "CLEAR") return "REGISTRATION_NOT_CLEAR";
  return new Date(m.check.nextCheckDueUtc) > now ? "CLEAR" : "CHECK_OUT_OF_DATE";
}

/** Why this person cannot be given this work now, or null when they can. */
export function whyNot(m: TeamMember, need: { role: TeamRole; pathway: PathwayKey }, now: Date): Unavailable | null {
  if (!m.active) return "LEFT_TEAM";
  if (!m.roles.includes(need.role)) return "WRONG_ROLE";
  if (!m.pathways.includes(need.pathway)) return "WRONG_PATHWAY";
  if (!m.userId) return "NO_SIGN_IN";
  const reg = registrationState(m, now);
  if (reg !== "CLEAR" && reg !== "NOT_NEEDED") return reg;
  if (!m.onDutyUntilUtc || new Date(m.onDutyUntilUtc) <= now) return "OFF_DUTY";
  return null;
}

export interface Load { open: number; lastAssignedUtc: string | null }
export interface RoutingResult { memberId: string | null; reason: string }

/** The available person with the least open work; ties go to whoever was given work longest ago. */
export function chooseMember(
  members: TeamMember[], need: { role: TeamRole; pathway: PathwayKey }, load: Map<string, Load>, handedBackBy: string[], now: Date,
  /** The person named in the escalation plan. Asked first if they can do it now. */
  preferredId: string | null = null, preferredWhy = "Named in the patient's escalation plan.",
): RoutingResult {
  const holders = members.filter((m) => m.active && m.roles.includes(need.role) && m.pathways.includes(need.pathway));
  if (!holders.length) return { memberId: null, reason: "Nobody in the team directory has this role on this pathway." };
  const free = holders.filter((m) => !whyNot(m, need, now));
  if (!free.length) return { memberId: null, reason: "Nobody with this role is on duty with a clear registration check." };
  const willing = free.filter((m) => !handedBackBy.includes(m.memberId));
  if (!willing.length) return { memberId: null, reason: "Everyone available has handed this back." };
  if (preferredId && willing.some((m) => m.memberId === preferredId)) return { memberId: preferredId, reason: preferredWhy };
  const at = (m: TeamMember) => load.get(m.memberId) ?? { open: 0, lastAssignedUtc: null };
  const [pick] = [...willing].sort((a, b) =>
    at(a).open - at(b).open
    || (at(a).lastAssignedUtc ?? "").localeCompare(at(b).lastAssignedUtc ?? "")
    || a.memberId.localeCompare(b.memberId));
  return { memberId: pick!.memberId, reason: `${preferredId ? "The person asked first is not available. " : ""}Fewest open tasks (${at(pick!).open}) of ${willing.length} available.` };
}
