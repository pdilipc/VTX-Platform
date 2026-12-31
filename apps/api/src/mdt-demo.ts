/** Development only. A made-up MDT and made-up work for Verada Clinics Ltd. Nobody here is real. */
import type { EhrAdapter } from "@vtx/contracts";
import type { Db } from "@vtx/governance";
import { addCase, recordAssessment, type Answers, recordResult, ukDate, type CheckCode, addMember, createTask, listMembers, recordCheck, setDuty, confirmationsFor, FALLBACK, setPlan, type MemberInput, type TeamRole } from "@vtx/mod-01-mdt";
import { DEV_STAFF } from "./auth.js";

const ORG = "verada-clinics-ltd";
type Reg = NonNullable<MemberInput["registration"]>["regulator"];
const TEAM: [name: string, role: TeamRole, reg: [Reg, string] | null, userId: string | null, pathways: MemberInput["pathways"], state: "duty" | "checked" | "unchecked"][] = [
  ["Demo MDT Coordinator", "MDT_COORDINATOR", null, "u-coord", ["sleep", "virtual-ward"], "duty"],
  ["Demo Sleep Physician A", "SLEEP_PHYSICIAN", ["GMC", "0000001"], "u-sleep-a", ["sleep"], "duty"],
  ["Demo Sleep Physician B", "SLEEP_PHYSICIAN", ["GMC", "0000002"], "u-sleep-b", ["sleep"], "duty"],
  ["Demo Virtual Ward Doctor", "VIRTUAL_WARD_MD", ["GMC", "0000004"], "u-ward-md", ["virtual-ward"], "duty"],
  ["Demo Prescribing Pharmacist", "IP_PHARMACIST", ["GPhC", "0000001"], "u-pharm", ["sleep", "virtual-ward"], "checked"],
  ["Demo Hub Nurse", "VIRTUAL_HUB_NURSE", ["NMC", "00A0001Z"], "u-hub", ["virtual-ward"], "duty"],
  ["Demo Sleep Physiologist", "SLEEP_PHYSIOLOGIST", null, "u-physio", ["sleep"], "duty"],
  ["Demo Phlebotomist", "PHLEBOTOMIST", null, "u-phleb", ["sleep"], "duty"],
  ["Demo ENT Surgeon", "ENT_SURGEON", ["GMC", "0000003"], null, ["sleep"], "checked"],
  ["Demo CBT-I Therapist", "CBTI_THERAPIST", ["HCPC", "PYL000001"], null, ["sleep"], "unchecked"],
  ["Demo Physiotherapist", "PHYSIOTHERAPIST", ["HCPC", "PH000001"], null, ["virtual-ward"], "checked"],
  ["Demo Occupational Therapist", "OCCUPATIONAL_THERAPIST", ["HCPC", "OT000001"], null, ["virtual-ward"], "checked"],
  ["Demo Speech Therapist", "SPEECH_LANGUAGE_THERAPIST", ["HCPC", "SL000001"], null, ["virtual-ward"], "unchecked"],
  ["Demo Specialist Nurse", "SPECIALIST_NURSE", ["NMC", "00A0002Z"], null, ["sleep"], "checked"],
];

/** An uncomplicated patient. Demo cases change what matters. */
const PLAIN: Answers = {
  "patient.age": 52, "patient.isGroup2Driver": false, "symptoms.drowsyDriving": false, "history.copd": false, "flags.cataplexyOrIh": false,
  "scores.ess": 10, "scores.stopBang": 4, "scores.phq4": 2, "scores.rbd1q": 0, "scores.isi": 8, "scores.nose": 10, "intake.channel": "Ch 2: sleep.verada.clinic", "episode.isStable": false,
};

export async function loadMdtDemo(db: Db, ehr: EhrAdapter, now = new Date()): Promise<void> {
  const later = (hours: number) => new Date(now.getTime() + hours * 3_600_000).toISOString();
  const coord = DEV_STAFF.find((u) => u.userId === "u-coord")!;
  // The coordinator cannot check their own entry, so set-up is done by a separate, clearly named demo person.
  const setUp = { ...coord, userId: "demo-set-up", name: "Demo set-up", registration: "DEMO-SETUP" };
  if ((await listMembers(db, ORG)).length) return;
  await db.tx(async (q) => {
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
    const mdtCase = async (when: Date, n: number, question: string, results: Partial<Record<CheckCode, number | null>>, answers?: Answers) => {
      const c = await addCase(q, coord, ORG, { patientRef: `SYN-00${n}`, episodeRef: `EP-SYN-00${n}`, question }, when);
      for (const [code, value] of Object.entries(results) as [CheckCode, number | null][]) {
        await recordResult(q, ehr, coord, ORG, c.caseId, { code, value, quality: value === null ? "LOW_PERFUSION_INDEX" : "USABLE", takenOn: ukDate(when), correction: false }, when);
      }
      if (answers) await recordAssessment(q, ehr, coord, ORG, c.caseId, { ...PLAIN, ...answers }, when);
    };
    // A week old, so there is one locked list to look at: four cases listed, one held for an unusable SpO2.
    const lastWeek = new Date(now.getTime() - 7 * 24 * 3_600_000);
    await mdtCase(lastWeek, 13, "Mild sleep apnoea with insomnia: which first?", { bmi: 24.9, ahi: 9, odi: 7, awakeSpo2: 98, ferritin: 88 }, { "scores.isi": 19 });
    await mdtCase(lastWeek, 14, "Drives for work and dozed at the wheel: what comes first?", { bmi: 29.2, ahi: 38, odi: 35, awakeSpo2: 96, ferritin: 120 }, { "scores.ess": 18, "symptoms.drowsyDriving": true });
    await mdtCase(lastWeek, 15, "Oral device, CPAP or nose first?", { bmi: 27.8, ahi: 18, odi: 14, awakeSpo2: 97, ferritin: 95 }, {});
    await mdtCase(lastWeek, 16, "Next step after a mild sleep study?", { bmi: 26.3, ahi: 11, odi: 9, awakeSpo2: 97, ferritin: 102 }, { "scores.phq4": null });
    await mdtCase(lastWeek, 12, "Is surgery an option?", { bmi: 28.1, ahi: 22, odi: 20, awakeSpo2: null, ferritin: 64 });
    await mdtCase(now, 10, "Oral device or CPAP?", { bmi: 27.4, ahi: 18, odi: 16, awakeSpo2: 97, ferritin: 110 });
    await mdtCase(now, 11, "Suitable for home CPAP set-up?", { bmi: 36.2, ahi: 41, odi: 38, awakeSpo2: 95 });
  });
  await setPlan(db, ehr, DEV_STAFF.find((u) => u.userId === "u-ward-md")!, ORG, {
    patientRef: "SYN-0006", episodeRef: "EP-SYN-0006", customThresholds: { spo2Red: 88, rrAmber: 24 }, basedOnVersion: 0, reviewDue: later(24 * 28),
    contacts: { ...FALLBACK, RED_ALERT: [{ role: "VIRTUAL_WARD_MD", userId: "u-ward-md", responseSlaMinutes: 30 }, { role: "VIRTUAL_HUB_NURSE", responseSlaMinutes: 30 }] },
    rationale: "Demo: COPD with a usual SpO2 of 88 to 92%.",
  }, now);
}
