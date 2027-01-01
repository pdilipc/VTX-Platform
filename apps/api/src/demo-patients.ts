/** Development only. The people in the V3.1 prototype, and seven made-up sleep cases so that the sleep MDT has something to decide. Nobody is real. */
import type { Db, StaffUser } from "@vtx/governance";
import { listMembers, savePatient, type PathwayKey, type PatientCard } from "@vtx/mod-01-mdt";

type Extra = Partial<Pick<PatientCard, "access" | "communication" | "phone" | "address" | "nextOfKin" | "gp">>;
// NHS Numbers from 999 are for testing and belong to nobody. Phone numbers are from the range Ofcom keeps for drama.
// The prototype gives ages for nine people and a date of birth for Arthur only. The other dates of birth are made up.
const PATIENTS: [ref: string, name: string, bornOn: string, sex: PatientCard["sex"], nhsNumber: string, allergies: string, respect: string, pathways: [PathwayKey, string][], team: string[], extra?: Extra][] = [
  // The prototype shows 999 412 7783, which is not a valid NHS Number. This one differs by a digit.
  ["SYN-0017", "Arthur B.", "1952-03-12", "Male", "9994127713", "Penicillin (rash)", "Active treatment, avoid hospital if possible",
    [["neurorehab", "Stroke, 8 weeks"], ["cardiovascular", "Atrial fibrillation, hypertension"], ["metabolic-renal", "Type 2 diabetes, CKD 3a"]], ["u-jpatel", "u-rao", "u-osei"], {
      gp: "Riverside Surgery, Dr P. Lane", nextOfKin: "Jean B., wife, 07700 900456", phone: "07700 900123 (mobile, preferred), 01632 960456 (home)", address: "14 Elm Road, Riverside, RV4 7XQ",
      communication: "English. Mild dysarthria since the stroke. No interpreter needed.", access: "Key safe at the front door. Code held by the hub, and each use is logged." }],
  ["SYN-0008", "Priya S.", "1960-11-19", "Female", "9994127853", "None known", "", [["neurorehab", "After a stroke"], ["cardiovascular", "Hypertension after stroke"]], ["u-rao", "u-reid"]],
  ["SYN-0006", "Margaret S.", "1954-02-17", "Female", "9994127837", "None known", "", [["respiratory", "COPD"], ["virtual-ward", "COPD, SpO2 target 88 to 92%"]], ["u-hughes", "u-mensah", "u-rao"]],
  ["SYN-0018", "Ellen W.", "1949-05-06", "Female", "9994127969", "None known", "", [["cardiovascular", "Heart failure"], ["frailty-falls", "Clinical Frailty Scale 5"]], ["u-evans", "u-mehta"]],
  ["SYN-0004", "Maureen K.", "1945-06-11", "Female", "9994127810", "None known", "", [["frailty-falls", "Clinical Frailty Scale 6"], ["virtual-ward", "Overnight monitoring"]], ["u-reid", "u-okafor"]],
  ["SYN-0010", "David O.", "1968-07-14", "Male", "9994127888", "None known", "", [["respiratory", "Obstructive sleep apnoea"], ["sleep", "Obstructive sleep apnoea"]], ["u-hughes", "u-hussain"]],
  ["SYN-0019", "Graham F.", "1963-04-02", "Male", "9994127977", "None known", "", [["neurorehab", "Stroke, 14 weeks"]], ["u-jpatel", "u-osei"]],
  ["SYN-0009", "Tom H.", "1957-03-27", "Male", "9994127861", "None known", "", [["perioperative", "Day 6 after hip replacement"]], ["u-rao"]],
  ["SYN-0020", "Sian L.", "1955-08-20", "Female", "9994127985", "None known", "", [["metabolic-renal", "Type 2 diabetes, CKD 3a"]], ["u-hughes", "u-rao"]],
  ["SYN-0001", "Hassan R.", "1968-04-22", "Male", "9994127780", "None known", "", [["respiratory", "Obstructive sleep apnoea"], ["sleep", "Obstructive sleep apnoea"]], ["u-hughes", "u-hussain"]],
  ["SYN-0007", "Joan R.", "1947-08-05", "Female", "9994127845", "None known", "", [["neurorehab", "Stroke, 6 weeks"]], ["u-jpatel", "u-osei"]],
  ["SYN-0021", "Ruth P.", "1950-01-25", "Female", "9994127993", "None known", "", [["neurorehab", "Stroke, 10 weeks"], ["frailty-falls", "Clinical Frailty Scale 5"]], ["u-jpatel", "u-osei"]],
  ["SYN-0022", "Dennis W.", "1951-10-09", "Male", "9994128000", "None known", "", [["neurorehab", "Parkinson's, Hoehn and Yahr 2.5"]], ["u-jpatel", "u-osei"]],
  ["SYN-0023", "Aisha K.", "1982-06-30", "Female", "9994128019", "None known", "", [["neurorehab", "Multiple sclerosis"]], ["u-jpatel", "u-osei"]],
  ["SYN-0024", "Kevin M.", "1979-12-01", "Male", "9994128027", "None known", "", [["neurorehab", "Acquired brain injury"]], ["u-jpatel", "u-osei"]],
  ["SYN-0025", "Nadia K.", "1964-09-17", "Female", "9994128035", "None known", "", [["perioperative", "Before surgery"]], ["u-rao"]],
  ["SYN-0026", "Peter L.", "1958-03-03", "Male", "9994128043", "None known", "", [["perioperative", "Day 3 after bowel surgery"]], ["u-rao"]],
  ["SYN-0027", "Robert J.", "1956-02-11", "Male", "9994128051", "None known", "", [["cardiovascular", "Heart failure"]], ["u-evans", "u-mehta"]],
  ["SYN-0028", "Imran H.", "1985-07-08", "Male", "9994128078", "None known", "", [["metabolic-renal", "Type 1 diabetes"]], ["u-rao"]],
  ["SYN-0029", "George A.", "1944-11-22", "Male", "9994128086", "None known", "", [["frailty-falls", "Clinical Frailty Scale 4"]], ["u-reid"]],
  ["SYN-0030", "Lucy M.", "1961-04-14", "Female", "9994128094", "None known", "", [["msk", "Knee osteoarthritis"]], ["u-rao"]],
  ["SYN-0031", "Sam T.", "1976-08-29", "Male", "9994128108", "None known", "", [["msk", "Low back pain"]], ["u-rao", "u-mensah"]],
  ["SYN-0032", "Kwame A.", "1959-05-19", "Male", "9994128116", "None known", "", [["msk", "Pathway to be confirmed, has mental health check-ins"]], ["u-mensah"]],
  // The prototype names him only in the technician's week. The rest is made up.
  ["SYN-0033", "Daniel O.", "1966-09-08", "Male", "9994128124", "None known", "", [["neurorehab", "Stroke, starting recoveriX"]], ["u-jpatel", "u-osei"]],
  ...([["SYN-0002", "1971-09-03", "Female", "9994127799", "Drowsy driving"], ["SYN-0003", "1959-01-30", "Male", "9994127802", "Sleep apnoea, sedating medicines"], ["SYN-0005", "1980-12-08", "Male", "9994127829", "Insomnia with nasal blockage"],
    ["SYN-0011", "1970-05-02", "Female", "9994127896", "Sleep apnoea, BMI 36"], ["SYN-0012", "1972-10-25", "Female", "9994127918", "Sleep apnoea"], ["SYN-0013", "1974-03-09", "Female", "9994127926", "Mild sleep apnoea with insomnia"],
    ["SYN-0014", "1974-06-21", "Male", "9994127934", "Sleep apnoea, drives for work"], ["SYN-0015", "1974-09-12", "Male", "9994127942", "Moderate sleep apnoea"], ["SYN-0016", "1974-11-30", "Female", "9994127950", "Mild sleep apnoea"]] as const)
    .map(([ref, born, sex, nhs, condition], i): (typeof PATIENTS)[number] => [ref, `Sleep test case ${i + 1}`, born, sex, nhs, "None known", "", [["sleep", condition]], ["u-hussain"]]),
];

/** Adds the cards that are missing, and replaces the ones an earlier version of this file wrote. A card somebody has changed is left alone. */
export async function loadDemoPatients(db: Db, actor: StaffUser, orgId: string, now: Date): Promise<void> {
  const saved = new Map((await db.query<{ patient_ref: string; version: number; card: PatientCard; by: string }>(
    "SELECT DISTINCT ON (patient_ref) patient_ref, version, card, saved_by->>'userId' AS by FROM mdt_patients WHERE org_id=$1 ORDER BY patient_ref, version DESC", [orgId])).map((r) => [r.patient_ref, r]));
  const members = await listMembers(db, orgId);
  for (const [i, [patientRef, name, bornOn, sex, nhsNumber, allergies, respect, pathways, team, extra]] of PATIENTS.entries()) {
    const before = saved.get(patientRef);
    if (before && (before.by !== actor.userId || before.card.name === name && before.card.bornOn === bornOn)) continue;
    await savePatient(db, actor, orgId, {
      patientRef, basedOnVersion: before?.version ?? 0,
      card: {
        name, bornOn, sex, nhsNumber, allergies, respect, pathways: pathways.map(([pathway, condition]) => ({ pathway, condition })),
        careTeam: team.flatMap((id) => members.find((m) => m.userId === id)?.memberId ?? []),
        gp: "Riverside Surgery", nextOfKin: "", phone: `07700 900${100 + i}`, address: "",
        communication: "", access: "", ...extra, consentMonitoring: true, consentGpSharing: true,
      },
    }, now);
  }
}
