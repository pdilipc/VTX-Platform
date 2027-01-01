/** MDT team roles (MDT-FR-01) and the professional registration each one needs. No imports, so the portal can use it. */

/** GPhC is not in MDT-FR-01, but it is the only regulator that registers pharmacists in Great Britain. */
export type Regulator = "GMC" | "NMC" | "HCPC" | "GPhC";
export interface Registration { regulator: Regulator; number: string }

export interface TeamRoleInfo {
  label: string;
  /** Any one of these. Empty: not a registered profession, so no register check. */
  registers: { regulator: Regulator; prefix?: string }[];
  /** Something the person checking the register must also confirm there. */
  confirm?: string;
}

/** VIRTUAL_HUB_NURSE, VIRTUAL_WARD_MD and MDT_COORDINATOR are the names used by EscalationContact in @vtx/contracts. */
export const TEAM_ROLES = {
  SLEEP_PHYSICIAN: { label: "Sleep physician", registers: [{ regulator: "GMC" }] },
  ENT_SURGEON: { label: "ENT surgeon", registers: [{ regulator: "GMC" }] },
  VIRTUAL_WARD_MD: { label: "Virtual ward doctor", registers: [{ regulator: "GMC" }] },
  IP_PHARMACIST: { label: "Independent prescriber pharmacist", registers: [{ regulator: "GPhC" }], confirm: "The register shows the Independent Prescriber annotation" },
  CBTI_THERAPIST: { label: "CBT-I therapist", registers: [{ regulator: "HCPC" }, { regulator: "NMC" }, { regulator: "GMC" }] },
  PHYSIOTHERAPIST: { label: "Physiotherapist", registers: [{ regulator: "HCPC", prefix: "PH" }] },
  OCCUPATIONAL_THERAPIST: { label: "Occupational therapist", registers: [{ regulator: "HCPC", prefix: "OT" }] },
  SPEECH_LANGUAGE_THERAPIST: { label: "Speech and language therapist", registers: [{ regulator: "HCPC", prefix: "SL" }] },
  SPECIALIST_NURSE: { label: "Specialist nurse", registers: [{ regulator: "NMC" }], confirm: "The register shows a registered nurse, not a nursing associate" },
  VIRTUAL_HUB_NURSE: { label: "Virtual hub nurse", registers: [{ regulator: "NMC" }], confirm: "The register shows a registered nurse, not a nursing associate" },
  // Held MDT cases go to these two (MDT-FR-02). Not in MDT-FR-01, and which register to require is a clinical lead decision.
  SLEEP_PHYSIOLOGIST: { label: "Sleep physiologist", registers: [] },
  PHLEBOTOMIST: { label: "Phlebotomist", registers: [] },
  // Home visits, from the V3.1 prototype.
  COMMUNITY_NURSE: { label: "Community nurse", registers: [{ regulator: "NMC" }], confirm: "The register shows a registered nurse, not a nursing associate" },
  HEALTHCARE_ASSISTANT: { label: "Healthcare assistant", registers: [] },
  // Roles in the V3.1 prototype that MDT-FR-01 does not list.
  PATHWAY_LEAD: { label: "Pathway lead", registers: [{ regulator: "GMC" }] },
  MENTAL_HEALTH_PRACTITIONER: { label: "Mental health practitioner", registers: [{ regulator: "HCPC" }, { regulator: "NMC" }, { regulator: "GMC" }] },
  MDT_COORDINATOR: { label: "MDT and care coordinator", registers: [] },
} as const satisfies Record<string, TeamRoleInfo>;

export type TeamRole = keyof typeof TEAM_ROLES;
export const TEAM_ROLE_IDS = Object.keys(TEAM_ROLES) as TeamRole[];
/** Sign-ins for visiting staff can hold only these, so they are never offered an alert or an MDT case. */
export const VISITING_ROLES: readonly TeamRole[] = ["COMMUNITY_NURSE", "HEALTHCARE_ASSISTANT"];
export const roleInfo = (r: TeamRole): TeamRoleInfo => TEAM_ROLES[r];

/** The first two have rules in @vtx/mod-02-pathways, with the same key. The others come from the V3.1 prototype and have none yet. */
export const PATHWAYS = {
  sleep: "Sleep and airway", "virtual-ward": "Virtual ward", perioperative: "Perioperative", respiratory: "Respiratory", cardiovascular: "Cardiovascular",
  "metabolic-renal": "Metabolic and Renal", "frailty-falls": "Frailty and Falls", neurorehab: "Neurorehabilitation", msk: "Musculoskeletal",
} as const;
export type PathwayKey = keyof typeof PATHWAYS;
export const PATHWAY_IDS = Object.keys(PATHWAYS) as PathwayKey[];

const FORMATS: Record<Regulator, { pattern: RegExp; example: string }> = {
  GMC: { pattern: /^\d{7}$/, example: "7 digits" },
  NMC: { pattern: /^\d{2}[A-Z]\d{4}[A-Z]$/, example: "2 digits, a letter, 4 digits, a letter" },
  HCPC: { pattern: /^(AS|BS|CH|CS|DT|HAD|ODP|OR|OT|PA|PH|PYL|PO|RA|SL)\d{1,6}$/, example: "a profession code such as PH, then up to 6 digits" },
  GPhC: { pattern: /^\d{7}$/, example: "7 digits" },
};
export const REGULATORS = Object.keys(FORMATS) as Regulator[];

export const cleanNumber = (n: string) => n.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Why this registration cannot be used for these roles, or null. A right format does not prove the number is real. */
export function registrationProblem(roles: TeamRole[], reg: Registration | null): string | null {
  if (reg && !FORMATS[reg.regulator].pattern.test(reg.number)) return `A ${reg.regulator} number is ${FORMATS[reg.regulator].example}.`;
  for (const r of roles) {
    const { label, registers } = roleInfo(r);
    if (!registers.length) continue;
    const ok = reg && registers.some((x) => x.regulator === reg.regulator && reg.number.startsWith(x.prefix ?? ""));
    if (!ok) return `${label} needs registration with ${registers.map((x) => x.regulator + (x.prefix ? ` (${x.prefix} number)` : "")).join(" or ")}.`;
  }
  return null;
}
export const needsRegistration = (roles: TeamRole[]) => roles.some((r) => roleInfo(r).registers.length > 0);
export const confirmationsFor = (roles: TeamRole[]) => [...new Set(roles.flatMap((r) => roleInfo(r).confirm ?? []))];
