/**
 * The role directory on the sign-in screen, taken from the V3.1 MDT prototype. It only describes roles.
 * What a person may do comes from their account on the server (packages/governance/src/rbac.ts), never from here.
 */
export const GROUPS = {
  core: "Core MDT",
  specialist: "Pathway specialists",
  governance: "Governance",
} as const;
export type Group = keyof typeof GROUPS;

/** READY roles have an account and screens. The others are listed so that nobody mistakes a gap for a fault. */
export type RoleState = "READY" | "NOT_BUILT" | "PLANNED";

export interface DemoRole { role: string; about: string; group: Group; state: RoleState; name?: string; email?: string; userId?: string }

export const DEMO_ROLES: DemoRole[] = [
  { group: "core", state: "READY", role: "Virtual Nurse", name: "S. Okafor RN", email: "s.okafor@verada.example", userId: "u-okafor", about: "Assigned pathways, 24/7. Runs episode plans." },
  { group: "core", state: "READY", role: "Virtual Nurse, nights", name: "Demo Night Nurse", email: "night@verada.example", userId: "u-night", about: "Takes over at 20:00. Goes on duty first, then the day nurse hands over." },
  { group: "core", state: "READY", role: "Verada GP", name: "Dr K. Rao", email: "k.rao@verada.example", userId: "u-rao", about: "Medical oversight. Leads the monitoring ward and signs plans." },
  { group: "core", state: "READY", role: "Clinical Pharmacist", name: "R. Shah", email: "r.shah@verada.example", userId: "u-shah", about: "Reconciliation and high-risk medicines." },
  { group: "core", state: "READY", role: "Mental Health Practitioner", name: "Dr A. Mensah", email: "a.mensah@verada.example", userId: "u-mensah", about: "PHQ-9, GAD-7 and reviews." },
  { group: "core", state: "READY", role: "Care Coordinator", name: "Demo MDT Coordinator", email: "coordinator@verada.example", userId: "u-coord", about: "Team directory, MDT list and handing out work." },
  { group: "core", state: "READY", role: "Community RN, POCT", name: "A. Reid RN", email: "a.reid@verada.example", userId: "u-reid", about: "Their own home visits. Point-of-care bloods come later." },
  { group: "core", state: "NOT_BUILT", role: "POCT Lead Nurse", name: "R. Ahmed RN", email: "r.ahmed@verada.example", about: "POCT competency register, quality control and cartridge stock." },
  { group: "core", state: "READY", role: "Healthcare Assistant", name: "T. Brown", email: "t.brown@verada.example", userId: "u-brown", about: "Their own home visits. Readings are recorded in the HCA app." },

  { group: "specialist", state: "READY", role: "Respiratory Lead", name: "Dr F. Hussain", email: "f.hussain@verada.example", userId: "u-hussain", about: "Consultant. Chairs the Respiratory MDT. Sleep MDT is ready now." },
  { group: "specialist", state: "READY", role: "Respiratory Nurse", name: "L. Hughes RN", email: "l.hughes@verada.example", userId: "u-hughes", about: "Respiratory caseload. Sleep MDT is ready now." },
  { group: "specialist", state: "READY", role: "Neurorehab Lead", name: "Dr L. Osei", email: "l.osei@verada.example", userId: "u-osei", about: "Consultant. Arthur B. and the therapy decisions are ready now. Their MDT comes next." },
  { group: "specialist", state: "READY", role: "Neurorehab Nurse", name: "J. Patel RN", email: "j.patel@verada.example", userId: "u-jpatel", about: "Neurorehabilitation caseload." },
  { group: "specialist", state: "READY", role: "OT, recoveriX technician", name: "M. Clarke", email: "m.clarke@verada.example", userId: "u-clarke", about: "Runs recoveriX sessions at home, supervised by Dr L. Osei." },
  { group: "specialist", state: "READY", role: "Cardiovascular Lead", name: "Dr P. Mehta", email: "p.mehta@verada.example", userId: "u-mehta", about: "Consultant. Patients and tasks are ready now. Their MDT comes next." },
  { group: "specialist", state: "READY", role: "Cardiovascular Nurse", name: "M. Evans RN", email: "m.evans@verada.example", userId: "u-evans", about: "Cardiovascular caseload." },
  { group: "specialist", state: "PLANNED", role: "Perioperative and ESD Lead", about: "Early supported discharge and post-surgical step-down." },
  { group: "specialist", state: "PLANNED", role: "Metabolic and Longevity Lead", about: "Endocrine, cardiometabolic and preventive care, years 3 to 5." },

  { group: "governance", state: "READY", role: "Clinical Safety Officer", name: "L. Grant", email: "l.grant@verada.example", userId: "u-grant", about: "Reviews and signs clinical rules. Hazards and audit." },
  { group: "governance", state: "READY", role: "System Administrator", name: "K. Hale", email: "k.hale@verada.example", userId: "u-hale", about: "People and access, devices, connections, security key codes and audit. No clinical actions." },
  // Not in the prototype. MOD-02 needs somebody who writes pathways and is not the person who signs them.
  { group: "governance", state: "READY", role: "Pathway Author", name: "Dr S. Banerjee", email: "s.banerjee@verada.example", userId: "u-banerjee", about: "Writes pathways and rules, and sends them for review." },
  { group: "governance", state: "PLANNED", role: "Caldicott Guardian and IG Lead", about: "Information governance, consent rules and NHS data flows." },
];

export const STATE_LABEL: Record<Exclude<RoleState, "READY">, string> = {
  NOT_BUILT: "Screens not built yet",
  PLANNED: "Planned role",
};
