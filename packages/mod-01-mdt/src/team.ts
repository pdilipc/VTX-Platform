/** Team directory: who is in the MDT, what they may do, and whether they can be given work now. */
import { randomUUID } from "node:crypto";
import { appendAudit, GovernanceError, normaliseRegistration, permissionsOf, requirePermission, type Queryable, type StaffUser } from "@vtx/governance";
import { cleanNumber, confirmationsFor, needsRegistration, registrationProblem, VISITING_ROLES, type PathwayKey, type Registration, type TeamRole } from "./roles.js";
import type { CheckOutcome, RegistrationCheck, TeamMember } from "./routing.js";

export const refuse = (status: number, code: string, message: string) => new GovernanceError(status, code, message);
export const iso = (v: unknown): string | null => (v == null ? null : new Date(v as string).toISOString());
const DAY = 86_400_000;

interface MemberRow {
  member_id: string; org_id: string; user_id: string | null; name: string; roles: TeamRole[]; pathways: PathwayKey[];
  regulator: Registration["regulator"] | null; reg_number: string | null; reg_check: RegistrationCheck | null; active: boolean; on_duty_until: unknown;
}
const toMember = (r: MemberRow): TeamMember => ({
  memberId: r.member_id, orgId: r.org_id, userId: r.user_id, name: r.name, roles: r.roles, pathways: r.pathways,
  registration: r.regulator ? { regulator: r.regulator, number: r.reg_number! } : null,
  check: r.reg_check, active: r.active, onDutyUntilUtc: iso(r.on_duty_until),
});

export const listMembers = async (q: Queryable, orgId: string) =>
  (await q.query<MemberRow>("SELECT * FROM mdt_members WHERE org_id = $1 ORDER BY name, member_id", [orgId])).map(toMember);

export async function getMember(q: Queryable, orgId: string, memberId: string): Promise<TeamMember> {
  const [r] = await q.query<MemberRow>("SELECT * FROM mdt_members WHERE org_id = $1 AND member_id = $2", [orgId, memberId]);
  if (!r) throw refuse(404, "NOT_FOUND", "That person is not in this team directory.");
  return toMember(r);
}
export async function memberOf(q: Queryable, orgId: string, userId: string): Promise<TeamMember | null> {
  const [r] = await q.query<MemberRow>("SELECT * FROM mdt_members WHERE org_id = $1 AND user_id = $2", [orgId, userId]);
  return r ? toMember(r) : null;
}

export interface MemberInput { name: string; roles: TeamRole[]; pathways: PathwayKey[]; registration: Registration | null; userId: string | null }

/** `staff` are the people who can sign in. A linked sign-in must carry the same registration. */
function validated(input: MemberInput, orgId: string, staff: StaffUser[]): MemberInput {
  const name = input.name.trim();
  if (!name) throw refuse(400, "NAME_NEEDED", "Enter the person's name.");
  if (!input.roles.length || !input.pathways.length) throw refuse(400, "ROLE_NEEDED", "Choose at least one role and one pathway.");
  const registration = input.registration ? { ...input.registration, number: cleanNumber(input.registration.number) } : null;
  const problem = registrationProblem(input.roles, registration);
  if (problem) throw refuse(400, "REGISTRATION_INVALID", problem);
  if (input.userId) {
    const user = staff.find((s) => s.userId === input.userId && s.orgIds.includes(orgId));
    if (!user) throw refuse(400, "UNKNOWN_SIGN_IN", "That sign-in does not belong to this organisation.");
    const can = permissionsOf(user);
    if (can.includes("task:own") && !can.includes("task:work") && !input.roles.every((r) => VISITING_ROLES.includes(r))) {
      throw refuse(400, "VISITING_ONLY", "That sign-in is for home visits only. Choose community nurse or healthcare assistant.");
    }
    if (!can.includes("task:own")) throw refuse(400, "SIGN_IN_CANNOT_WORK", "That sign-in has no MDT access, so it could not accept work.");
    if (registration && normaliseRegistration(user.registration) !== normaliseRegistration(registration.regulator + registration.number)) {
      throw refuse(400, "REGISTRATION_MISMATCH", "The registration on that sign-in is different. Check it is the same person.");
    }
  }
  return { name, roles: [...new Set(input.roles)], pathways: [...new Set(input.pathways)], registration, userId: input.userId };
}

/** Turns a clash with another member into a plain refusal. */
async function noClash<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (e) {
    if (/mdt_one_(registration|sign_in)/.test(String((e as Error).message))) throw refuse(409, "ALREADY_IN_DIRECTORY", "Someone in the directory already has that registration number or sign-in.");
    throw e;
  }
}

export async function addMember(q: Queryable, actor: StaffUser, orgId: string, input: MemberInput, staff: StaffUser[]): Promise<TeamMember> {
  requirePermission(actor, "directory:manage");
  const m = validated(input, orgId, staff);
  const id = `mbr-${randomUUID()}`;
  await noClash(() => q.query(
    "INSERT INTO mdt_members (member_id, org_id, user_id, name, roles, pathways, regulator, reg_number) VALUES ($1,$2,$3,$4,$5::text::jsonb,$6::text::jsonb,$7,$8)",
    [id, orgId, m.userId, m.name, JSON.stringify(m.roles), JSON.stringify(m.pathways), m.registration?.regulator ?? null, m.registration?.number ?? null]));
  await appendAudit(q, { type: "MDT_MEMBER_ADDED", orgId, actor, subject: { memberId: id }, detail: { ...m } });
  return getMember(q, orgId, id);
}

/** A changed role or registration clears the register check: it was made for the old one. */
export async function updateMember(q: Queryable, actor: StaffUser, orgId: string, memberId: string, input: MemberInput & { active: boolean }, staff: StaffUser[]): Promise<TeamMember> {
  requirePermission(actor, "directory:manage");
  const before = await getMember(q, orgId, memberId);
  if (before.userId === actor.userId) throw refuse(403, "OWN_RECORD", "Someone else has to change your own directory entry.");
  const m = validated(input, orgId, staff);
  const key = (x: Pick<TeamMember, "roles" | "registration">) => JSON.stringify([[...x.roles].sort(), x.registration?.regulator, x.registration?.number]);
  const check = key(before) === key(m) ? before.check : null;
  await noClash(() => q.query(
    `UPDATE mdt_members SET user_id=$3, name=$4, roles=$5::text::jsonb, pathways=$6::text::jsonb, regulator=$7, reg_number=$8,
       reg_check=$9::text::jsonb, active=$10, on_duty_until = CASE WHEN $10 THEN on_duty_until END WHERE org_id=$1 AND member_id=$2`,
    [orgId, memberId, m.userId, m.name, JSON.stringify(m.roles), JSON.stringify(m.pathways), m.registration?.regulator ?? null, m.registration?.number ?? null, check && JSON.stringify(check), input.active]));
  await appendAudit(q, { type: "MDT_MEMBER_CHANGED", orgId, actor, subject: { memberId }, detail: { before: { ...before, check: undefined }, after: { ...m, active: input.active }, registerCheckCleared: !!before.check && !check } });
  return getMember(q, orgId, memberId);
}

export async function recordCheck(q: Queryable, actor: StaffUser, orgId: string, memberId: string,
  input: { outcome: CheckOutcome; nextCheckDue: string; confirmed: string[] }, now: Date): Promise<TeamMember> {
  requirePermission(actor, "directory:manage");
  const m = await getMember(q, orgId, memberId);
  if (!m.registration || !needsRegistration(m.roles)) throw refuse(400, "NO_REGISTRATION", "This role has no professional register to check.");
  if (m.userId === actor.userId || normaliseRegistration(actor.registration) === normaliseRegistration(m.registration.regulator + m.registration.number)) {
    throw refuse(403, "OWN_RECORD", "Someone else has to check your registration.");
  }
  const due = new Date(input.nextCheckDue);
  if (!(due.getTime() > now.getTime()) || due.getTime() > now.getTime() + 366 * DAY) throw refuse(400, "BAD_DATE", "The next check must be within the next 12 months.");
  const missing = confirmationsFor(m.roles).filter((c) => !input.confirmed.includes(c));
  if (input.outcome === "CLEAR" && missing.length) throw refuse(400, "CONFIRMATION_NEEDED", `Confirm first: ${missing.join("; ")}.`);
  const check: RegistrationCheck = {
    outcome: input.outcome, checkedAtUtc: now.toISOString(), checkedBy: { name: actor.name, registration: actor.registration },
    nextCheckDueUtc: due.toISOString(), confirmed: confirmationsFor(m.roles).filter((c) => input.confirmed.includes(c)),
  };
  await q.query("UPDATE mdt_members SET reg_check=$3::text::jsonb WHERE org_id=$1 AND member_id=$2", [orgId, memberId, JSON.stringify(check)]);
  await appendAudit(q, { type: "MDT_REGISTRATION_CHECKED", priority: check.outcome === "CLEAR" ? "NORMAL" : "HIGH", orgId, actor, subject: { memberId }, detail: { registration: m.registration, ...check } });
  return getMember(q, orgId, memberId);
}

/** People set their own duty; a coordinator can set anyone's. It always has an end, so a forgotten switch cannot leave someone on duty. */
export async function setDuty(q: Queryable, actor: StaffUser, orgId: string, memberId: string, until: string | null, now: Date): Promise<TeamMember> {
  const m = await getMember(q, orgId, memberId);
  requirePermission(actor, m.userId === actor.userId ? "task:own" : "directory:manage");
  if (until) {
    const t = new Date(until).getTime();
    if (!(t > now.getTime()) || t > now.getTime() + DAY) throw refuse(400, "BAD_DATE", "Duty must end within the next 24 hours.");
    if (!m.active) throw refuse(409, "LEFT_TEAM", `${m.name} is no longer in the team.`);
  }
  await q.query("UPDATE mdt_members SET on_duty_until=$3 WHERE org_id=$1 AND member_id=$2", [orgId, memberId, until]);
  await appendAudit(q, { type: until ? "MDT_ON_DUTY" : "MDT_OFF_DUTY", orgId, actor, subject: { memberId }, detail: until ? { until } : {} });
  return getMember(q, orgId, memberId);
}
