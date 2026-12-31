import { describe, expect, it } from "vitest";
import type { EscalationContact } from "@vtx/contracts";
import { chooseMember, registrationProblem, whyNot, type TeamMember, type TeamRole } from "../src/index.js";

const now = new Date("2027-01-05T09:00:00Z");
const need = { role: "SLEEP_PHYSICIAN", pathway: "sleep" } as const;
const member = (id: string, over: Partial<TeamMember> = {}): TeamMember => ({
  memberId: id, orgId: "o", userId: `u-${id}`, name: id, roles: ["SLEEP_PHYSICIAN"], pathways: ["sleep"], registration: { regulator: "GMC", number: "0000001" },
  check: { outcome: "CLEAR", checkedAtUtc: "2027-01-01T00:00:00Z", checkedBy: { name: "x", registration: "y" }, nextCheckDueUtc: "2027-03-01T00:00:00Z", confirmed: [] },
  active: true, onDutyUntilUtc: "2027-01-05T17:00:00Z", ...over,
});

describe("registration (MDT-FR-01)", () => {
  it.each<[TeamRole, "GMC" | "NMC" | "HCPC" | "GPhC", string, boolean]>([
    ["SLEEP_PHYSICIAN", "GMC", "0000001", true], ["SLEEP_PHYSICIAN", "GMC", "000001", false], ["SLEEP_PHYSICIAN", "NMC", "00A0001Z", false],
    ["SPECIALIST_NURSE", "NMC", "00A0001Z", true], ["PHYSIOTHERAPIST", "HCPC", "PH000001", true], ["PHYSIOTHERAPIST", "HCPC", "OT000001", false],
    ["SPEECH_LANGUAGE_THERAPIST", "HCPC", "SL1", true], ["IP_PHARMACIST", "GPhC", "0000001", true], ["IP_PHARMACIST", "GMC", "0000001", false],
    ["CBTI_THERAPIST", "HCPC", "PYL000001", true],
  ])("%s with %s %s: %s", (role, regulator, number, ok) => expect(registrationProblem([role], { regulator, number }) === null).toBe(ok));
  it("needs a number for a registered role, and none for a coordinator", () => {
    expect(registrationProblem(["SLEEP_PHYSICIAN"], null)).toMatch(/GMC/);
    expect(registrationProblem(["MDT_COORDINATOR"], null)).toBeNull();
    expect(registrationProblem(["MDT_COORDINATOR", "SPECIALIST_NURSE"], null)).toMatch(/NMC/);
  });
});

describe("who can be given work", () => {
  it.each<[string, Partial<TeamMember>, string | null]>([
    ["everything in place", {}, null], ["left", { active: false }, "LEFT_TEAM"], ["no sign-in", { userId: null }, "NO_SIGN_IN"],
    ["never checked", { check: null }, "NOT_CHECKED"], ["restricted", { check: { ...member("a").check!, outcome: "RESTRICTED" } }, "REGISTRATION_NOT_CLEAR"],
    ["check due this instant", { check: { ...member("a").check!, nextCheckDueUtc: now.toISOString() } }, "CHECK_OUT_OF_DATE"],
    ["other pathway", { pathways: ["virtual-ward"] }, "WRONG_PATHWAY"], ["other role", { roles: ["ENT_SURGEON"] }, "WRONG_ROLE"],
    ["off duty", { onDutyUntilUtc: null }, "OFF_DUTY"], ["duty ends this instant", { onDutyUntilUtc: now.toISOString() }, "OFF_DUTY"],
  ])("%s", (_n, over, expected) => expect(whyNot(member("a", over), need, now)).toBe(expected));
});

describe("choosing a person", () => {
  const load = new Map([["a", { open: 2, lastAssignedUtc: "2027-01-01T00:00:00.000Z" }], ["b", { open: 1, lastAssignedUtc: "2027-01-03T00:00:00.000Z" }], ["c", { open: 1, lastAssignedUtc: "2027-01-02T00:00:00.000Z" }]]);
  const team = ["a", "b", "c"].map((x) => member(x));
  it("picks the lightest load, then whoever waited longest, whatever the list order", () => {
    expect(chooseMember(team, need, load, [], now).memberId).toBe("c");
    expect(chooseMember([...team].reverse(), need, load, [], now).memberId).toBe("c");
    expect(chooseMember(team, need, load, ["c"], now).memberId).toBe("b");
  });
  it("says why when there is nobody, and never picks someone unsuitable", () => {
    expect(chooseMember([], need, load, [], now)).toEqual({ memberId: null, reason: "Nobody in the team directory has this role on this pathway." });
    expect(chooseMember([member("a", { onDutyUntilUtc: null })], need, load, [], now).reason).toMatch(/on duty/);
    expect(chooseMember(team, need, load, ["a", "b", "c"], now).reason).toMatch(/handed this back/);
  });
});

it("uses the escalation contract's role names (ON_CALL is not a directory role yet)", () => {
  const same: Exclude<EscalationContact["role"], "ON_CALL">[] = ["VIRTUAL_HUB_NURSE", "VIRTUAL_WARD_MD", "MDT_COORDINATOR"];
  const roles: TeamRole[] = same; // fails to compile if the names drift apart
  expect(roles).toHaveLength(3);
});
