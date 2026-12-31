/** Development only. A made-up MDT and made-up work for Verada Clinics Ltd. Nobody here is real. */
import type { Db } from "@vtx/governance";
import { addMember, createTask, listMembers, recordCheck, setDuty, confirmationsFor, type MemberInput, type TeamRole } from "@vtx/mod-01-mdt";
import { DEV_STAFF } from "./auth.js";

const ORG = "verada-clinics-ltd";
type Reg = NonNullable<MemberInput["registration"]>["regulator"];
const TEAM: [name: string, role: TeamRole, reg: [Reg, string] | null, userId: string | null, pathways: MemberInput["pathways"], state: "duty" | "checked" | "unchecked"][] = [
  ["Demo MDT Coordinator", "MDT_COORDINATOR", null, "u-coord", ["sleep", "virtual-ward"], "duty"],
  ["Demo Sleep Physician A", "SLEEP_PHYSICIAN", ["GMC", "0000001"], "u-sleep-a", ["sleep"], "duty"],
  ["Demo Sleep Physician B", "SLEEP_PHYSICIAN", ["GMC", "0000002"], "u-sleep-b", ["sleep"], "duty"],
  ["Demo Prescribing Pharmacist", "IP_PHARMACIST", ["GPhC", "0000001"], "u-pharm", ["sleep", "virtual-ward"], "checked"],
  ["Demo Hub Nurse", "VIRTUAL_HUB_NURSE", ["NMC", "00A0001Z"], "u-hub", ["virtual-ward"], "duty"],
  ["Demo ENT Surgeon", "ENT_SURGEON", ["GMC", "0000003"], null, ["sleep"], "checked"],
  ["Demo CBT-I Therapist", "CBTI_THERAPIST", ["HCPC", "PYL000001"], null, ["sleep"], "unchecked"],
  ["Demo Physiotherapist", "PHYSIOTHERAPIST", ["HCPC", "PH000001"], null, ["virtual-ward"], "checked"],
  ["Demo Occupational Therapist", "OCCUPATIONAL_THERAPIST", ["HCPC", "OT000001"], null, ["virtual-ward"], "checked"],
  ["Demo Speech Therapist", "SPEECH_LANGUAGE_THERAPIST", ["HCPC", "SL000001"], null, ["virtual-ward"], "unchecked"],
  ["Demo Specialist Nurse", "SPECIALIST_NURSE", ["NMC", "00A0002Z"], null, ["sleep"], "checked"],
];

export async function loadMdtDemo(db: Db, now = new Date()): Promise<void> {
  const later = (hours: number) => new Date(now.getTime() + hours * 3_600_000).toISOString();
  const coord = DEV_STAFF.find((u) => u.userId === "u-coord")!;
  // The coordinator cannot check their own entry, so set-up is done by a separate, clearly named demo person.
  const setUp = { ...coord, userId: "demo-set-up", name: "Demo set-up", registration: "DEMO-SETUP" };
  await db.tx(async (q) => {
    if ((await listMembers(q, ORG)).length) return;
    for (const [name, role, reg, userId, pathways, state] of TEAM) {
      const m = await addMember(q, setUp, ORG, { name, roles: [role], pathways, userId, registration: reg && { regulator: reg[0], number: reg[1] } }, DEV_STAFF);
      if (reg && state !== "unchecked") await recordCheck(q, setUp, ORG, m.memberId, { outcome: "CLEAR", nextCheckDue: later(24 * 90), confirmed: confirmationsFor([role]) }, now);
      if (state === "duty") await setDuty(q, setUp, ORG, m.memberId, later(10), now);
    }
    const task = (n: number, title: string, role: TeamRole, pathway: "sleep" | "virtual-ward", priority: "URGENT" | "ROUTINE", hours: number) =>
      createTask(q, coord, ORG, { patientRef: `SYN-000${n}`, episodeRef: `EP-SYN-000${n}`, title, role, pathway, priority, dueAt: later(hours) }, now);
    await task(1, "Review sleep study result before the MDT", "SLEEP_PHYSICIAN", "sleep", "ROUTINE", 48);
    await task(2, "Same-day review: patient reported drowsy driving", "SLEEP_PHYSICIAN", "sleep", "URGENT", 4);
    await task(3, "Medicines review: sedating medicines with untreated sleep apnoea", "IP_PHARMACIST", "sleep", "ROUTINE", 72);
    await task(4, "Call patient: oximeter has stopped sending", "VIRTUAL_HUB_NURSE", "virtual-ward", "URGENT", 1);
    await task(5, "Nasal airway assessment", "ENT_SURGEON", "sleep", "ROUTINE", 120);
  });
}
