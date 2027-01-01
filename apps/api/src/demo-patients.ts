/** Development only. The cards of the made-up patients. Names follow the V3.1 prototype where it has them. */
import type { Db, StaffUser } from "@vtx/governance";
import { listMembers, patientNames, savePatient, type PathwayKey, type PatientCard } from "@vtx/mod-01-mdt";

type Extra = Partial<Pick<PatientCard, "access" | "communication">>;
// NHS Numbers from 999 are for testing and belong to nobody. Phone numbers are from the range Ofcom keeps for drama.
const PATIENTS: [ref: string, name: string, bornOn: string, sex: PatientCard["sex"], nhsNumber: string, allergies: string, respect: string, pathways: [PathwayKey, string][], team: string[], nextOfKin: string, extra?: Extra][] = [
  ["SYN-0001", "Hassan R.", "1968-04-22", "Male", "9994127780", "None known", "", [["sleep", "Obstructive sleep apnoea"]], ["u-hussain", "u-hughes"], "Nadia R., wife"],
  ["SYN-0002", "Derek T.", "1971-09-03", "Male", "9994127799", "None known", "", [["sleep", "Suspected sleep apnoea, drowsy driving"]], ["u-hussain"], "Carol T., wife"],
  ["SYN-0003", "Colin M.", "1959-01-30", "Male", "9994127802", "Codeine", "", [["sleep", "Obstructive sleep apnoea, sedating medicines"]], ["u-hussain", "u-shah"], "Jane M., daughter"],
  ["SYN-0004", "Maureen K.", "1943-06-11", "Female", "9994127810", "None known", "", [["virtual-ward", "Frailty, oxygen monitoring"]], ["u-rao", "u-okafor"], "Liam K., son", { access: "Key safe by the front door. The hub holds the code.", communication: "Hard of hearing. Speak slowly on the phone." }],
  ["SYN-0005", "Ian C.", "1980-12-08", "Male", "9994127829", "None known", "", [["sleep", "Insomnia with nasal blockage"]], ["u-hussain", "u-mensah"], ""],
  ["SYN-0006", "Margaret S.", "1950-02-17", "Female", "9994127837", "Penicillin", "Active treatment, avoid hospital if possible", [["virtual-ward", "COPD, usual SpO2 88 to 92%"]], ["u-rao", "u-okafor"], "Alan S., husband"],
  ["SYN-0007", "Joan R.", "1948-08-05", "Female", "9994127845", "None known", "", [["virtual-ward", "Stroke 6 weeks ago, high blood pressure"]], ["u-rao", "u-reid"], "Peter R., son", { access: "Son opens the door. Ring first.", communication: "Mild speech difficulty since the stroke." }],
  ["SYN-0008", "Priya S.", "1966-11-19", "Female", "9994127853", "Ramipril (cough)", "", [["virtual-ward", "High blood pressure, medicines changed"]], ["u-rao", "u-reid"], "Anil S., husband"],
  ["SYN-0009", "Tom H.", "1954-03-27", "Male", "9994127861", "Latex", "", [["virtual-ward", "Leg wound infection, improving"]], ["u-rao", "u-reid"], "Sue H., wife"],
  ["SYN-0010", "David O.", "1963-07-14", "Male", "9994127888", "None known", "", [["sleep", "Obstructive sleep apnoea"]], ["u-hussain", "u-hughes"], ""],
  ["SYN-0011", "Angela W.", "1970-05-02", "Female", "9994127896", "None known", "", [["sleep", "Obstructive sleep apnoea, BMI 36"]], ["u-hussain"], "Rob W., husband"],
  ["SYN-0012", "Susan P.", "1972-10-25", "Female", "9994127918", "Penicillin", "", [["sleep", "Obstructive sleep apnoea"]], ["u-hussain"], ""],
  ["SYN-0013", "Nadia F.", "1974-03-09", "Female", "9994127926", "None known", "", [["sleep", "Mild sleep apnoea with insomnia"]], ["u-hussain", "u-mensah"], "Omar F., husband"],
  ["SYN-0014", "Mark L.", "1974-06-21", "Male", "9994127934", "None known", "", [["sleep", "Sleep apnoea, drives for work"]], ["u-hussain"], "Gill L., wife"],
  ["SYN-0015", "Peter G.", "1974-09-12", "Male", "9994127942", "None known", "", [["sleep", "Moderate sleep apnoea"]], ["u-hussain"], ""],
  ["SYN-0016", "Helen D.", "1974-11-30", "Female", "9994127950", "None known", "", [["sleep", "Mild sleep apnoea"]], ["u-hussain"], "Ruth D., sister"],
];

/** Adds the cards that are missing. A card somebody has changed is left alone. */
export async function loadDemoPatients(db: Db, actor: StaffUser, orgId: string, now: Date): Promise<void> {
  const there = await patientNames(db, orgId);
  const members = await listMembers(db, orgId);
  for (const [i, [patientRef, name, bornOn, sex, nhsNumber, allergies, respect, pathways, team, nextOfKin, extra]] of PATIENTS.entries()) {
    if (there[patientRef]) continue;
    const phone = (n: number) => `07700 900${String(n).padStart(3, "0")}`;
    await savePatient(db, actor, orgId, {
      patientRef, basedOnVersion: 0,
      card: {
        name, bornOn, sex, nhsNumber, allergies, respect, pathways: pathways.map(([pathway, condition]) => ({ pathway, condition })),
        careTeam: team.flatMap((id) => members.find((m) => m.userId === id)?.memberId ?? []),
        gp: "Riverside Surgery", nextOfKin: nextOfKin && `${nextOfKin}, ${phone(400 + i)}`, phone: phone(100 + i), address: `${i + 2} Elm Road, Riverside`,
        communication: "", access: "", ...extra, consentMonitoring: true, consentGpSharing: true,
      },
    }, now);
  }
}
