/**
 * Tuesday 12:00 readiness gate (MDT-FR-02, HAZ-VTX-006). Pure functions, no imports, so the portal can use them.
 * The gate asks one question: is every mandatory result here and usable? It never judges what a result means,
 * and a missing result is never treated as normal.
 */
export type CheckCode = "bmi" | "ahi" | "odi" | "awakeSpo2" | "ferritin" | "venousHco3";
export type HoldRole = "SLEEP_PHYSIOLOGIST" | "PHLEBOTOMIST";
export interface CheckInfo { label: string; unit: string; min: number; max: number; hold: HoldRole }

/** min and max are what is physically possible, the same as the sleep pathway fields in MOD-02 (a test compares them). */
export const CHECKS: Record<CheckCode, CheckInfo> = {
  bmi: { label: "BMI", unit: "kg/m²", min: 5, max: 150, hold: "SLEEP_PHYSIOLOGIST" },
  ahi: { label: "AHI", unit: "/hr", min: 0, max: 250, hold: "SLEEP_PHYSIOLOGIST" },
  odi: { label: "ODI", unit: "/hr", min: 0, max: 250, hold: "SLEEP_PHYSIOLOGIST" },
  awakeSpo2: { label: "Awake SpO2", unit: "%", min: 0, max: 100, hold: "SLEEP_PHYSIOLOGIST" },
  ferritin: { label: "Ferritin", unit: "µg/L", min: 0, max: 100000, hold: "PHLEBOTOMIST" },
  venousHco3: { label: "Venous bicarbonate", unit: "mmol/L", min: 0, max: 80, hold: "PHLEBOTOMIST" },
};
export const CHECK_CODES = Object.keys(CHECKS) as CheckCode[];
export const HOLD_ROLES: HoldRole[] = ["SLEEP_PHYSIOLOGIST", "PHLEBOTOMIST"];

export const QUALITY = {
  USABLE: "Usable",
  LOW_PERFUSION_INDEX: "Not usable: low perfusion",
  RECORDING_FAILED: "Not usable: recording failed or too short",
  SAMPLE_REJECTED: "Not usable: sample rejected",
} as const;
export type Quality = keyof typeof QUALITY;
export const QUALITY_IDS = Object.keys(QUALITY) as Quality[];

export interface Result { resultId: string; code: CheckCode; value: number | null; quality: Quality; takenOn: string; recordedAtUtc: string; recordedBy: string }
export type Results = Partial<Record<CheckCode, Result>>;

/** NEEDS_BMI: whether bicarbonate is needed cannot be known yet. The missing BMI already holds the case. */
export type CheckState = "OK" | "MISSING" | "NOT_USABLE" | "NEEDS_BMI" | "NOT_NEEDED";
export interface Check { code: CheckCode; state: CheckState; why: string | null; result: Result | null }
export interface Assessment { ready: boolean; checks: Check[]; missing: CheckCode[] }

export const usable = (r: Result | undefined): number | null => {
  if (!r || r.quality !== "USABLE" || r.value === null || !Number.isFinite(r.value)) return null;
  return r.value >= CHECKS[r.code].min && r.value <= CHECKS[r.code].max ? r.value : null;
};

export function assess(results: Results): Assessment {
  const [bmi, spo2] = [usable(results.bmi), usable(results.awakeSpo2)];
  const hco3Why = bmi !== null && bmi >= 30 ? "Needed because BMI is 30 or more" : spo2 !== null && spo2 <= 94 ? "Needed because awake SpO2 is 94% or below" : null;
  const checks = CHECK_CODES.map((code): Check => {
    const result = results[code] ?? null;
    const why = code === "venousHco3" ? hco3Why : null;
    if (code === "venousHco3" && !why) return { code, result, why, state: bmi === null ? "NEEDS_BMI" : "NOT_NEEDED" };
    return { code, result, why, state: usable(results[code]) !== null ? "OK" : result ? "NOT_USABLE" : "MISSING" };
  });
  const missing = checks.filter((c) => c.state === "MISSING" || c.state === "NOT_USABLE").map((c) => c.code);
  return { ready: !missing.length, checks, missing };
}

/**
 * Results the draft sleep rule marks for action within 2 hours (awake SpO2 92% or below, bicarbonate over 27).
 * Shown as a prompt so that nobody waits for Tuesday. It does not change the gate.
 */
export function promptUrgent(results: Results): string | null {
  const [spo2, hco3] = [usable(results.awakeSpo2), usable(results.venousHco3)];
  const found = [spo2 !== null && spo2 <= 92 && `awake SpO2 ${spo2}%`, hco3 !== null && hco3 > 27 && `venous bicarbonate ${hco3}`].filter(Boolean);
  return found.length ? `Do not wait for the meeting: ${found.join(" and ")}. Ask for an urgent review now.` : null;
}

const uk = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" });
/** Calendar date in the UK, YYYY-MM-DD. */
export const ukDate = (d: Date) => uk.format(d);

const DAY = 86_400_000;
/** 12:00 UK time on the UK date `days` after the one containing `d`. The clocks never change at midday. */
function middayUk(d: Date, days: number): Date {
  const noonUtc = new Date(Date.parse(`${ukDate(d)}T12:00:00Z`) + days * DAY);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" }).format(noonUtc));
  return new Date(noonUtc.getTime() - (hour - 12) * 3_600_000);
}
const TUESDAY = 2;
const isTuesday = (noon: Date) => noon.getUTCDay() === TUESDAY;

/** The first lock strictly after this moment. A case added at 12:00:00 exactly is for the next week. */
export function nextLock(now: Date): Date {
  for (let i = 0; i <= 7; i++) { const t = middayUk(now, i); if (isTuesday(t) && t > now) return t; }
  throw new Error("no Tuesday found");
}
