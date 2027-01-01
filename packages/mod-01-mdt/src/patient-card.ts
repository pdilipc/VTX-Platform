/** The patient card: who they are and what a clinician must know before acting. No imports with code, so the portal can use it. */
import type { PathwayKey } from "./roles.js";

export const SEXES = ["Female", "Male", "Not stated"] as const;
export interface PatientCard {
  name: string; bornOn: string; sex: (typeof SEXES)[number]; nhsNumber: string;
  /** Never empty. "None known" is an answer; a blank is not. */
  allergies: string;
  /** ReSPECT or other advance care plan, in one line. Empty: none recorded. */
  respect: string;
  pathways: { pathway: PathwayKey; condition: string }[];
  /** Team directory entries, the named clinician first. */
  careTeam: string[];
  gp: string; nextOfKin: string; phone: string; address: string; communication: string; access: string;
  /** Null: not asked yet, which is not the same as refused. */
  consentMonitoring: boolean | null; consentGpSharing: boolean | null;
}
export const CARD_TEXT = ["gp", "nextOfKin", "phone", "address", "communication", "access"] as const;
export const CARD_LABELS: Record<(typeof CARD_TEXT)[number], string> = {
  gp: "Own GP (NHS)", nextOfKin: "Next of kin", phone: "Phone", address: "Address", communication: "Communication", access: "Getting in",
};

export const cleanNhs = (s: string) => s.replace(/\D/g, "");
export const showNhs = (s: string) => s.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1 $2 $3");

/** The NHS check digit. Numbers from 999 are kept for testing and are never given to a real person. */
export function nhsProblem(number: string): string | null {
  const n = cleanNhs(number);
  if (n.length !== 10) return "An NHS Number has 10 digits.";
  const check = (11 - ([...n.slice(0, 9)].reduce((sum, d, i) => sum + Number(d) * (10 - i), 0) % 11)) % 11;
  if (check === 10 || check !== Number(n[9])) return "That NHS Number is not valid. Check the digits.";
  if (!n.startsWith("999")) return "Use a test NHS Number that starts with 999. Real patients cannot be added to this version.";
  return null;
}

export function cardProblem(c: PatientCard, today: string): string | null {
  if (!c.name.trim()) return "Enter the patient's name.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.bornOn) || c.bornOn > today || c.bornOn < "1900-01-01") return "Enter a real date of birth.";
  if (!c.allergies.trim()) return "Enter the allergies, or \"None known\".";
  if (!c.pathways.length || c.pathways.some((p) => !p.condition.trim())) return "Choose at least one pathway and enter the condition.";
  if (new Set(c.pathways.map((p) => p.pathway)).size !== c.pathways.length) return "Each pathway can be added once.";
  return nhsProblem(c.nhsNumber);
}

export function ageOn(bornOn: string, today: string): number {
  return Number(today.slice(0, 4)) - Number(bornOn.slice(0, 4)) - (today.slice(5) < bornOn.slice(5) ? 1 : 0);
}
export const noAllergy = (c: PatientCard) => /^(none|no|nil|nkda)( known)?( drug)?( allerg(y|ies))?\.?$/i.test(c.allergies.trim());

/** Worked out from open work and alerts. VTX never says "stable": nothing here watches the patient yet. */
export type PatientLevel = "URGENT" | "REVIEW" | "NO_DATA" | "NONE";
export const LEVELS: Record<PatientLevel, { label: string; icon: string; tone: "bad" | "warn" | "plain" }> = {
  URGENT: { label: "Urgent", icon: "▲", tone: "bad" }, REVIEW: { label: "Review", icon: "!", tone: "warn" },
  NO_DATA: { label: "No data", icon: "?", tone: "warn" }, NONE: { label: "No open alert", icon: "", tone: "plain" },
};
