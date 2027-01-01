/**
 * Connections: what may send data to VTX, what has to be true first, and the check every message goes through.
 * No imports from the server side, so the portal can use it. Nothing here is live: samples only.
 */
export const KINDS = {
  DEVICE: { label: "Devices", rule: "Each reading is kept with its time and its device. Alerts follow VTX's own signed rules, never the maker's alert." },
  REPORT: { label: "Therapy devices", rule: "The report of a session is kept with the session. It raises no alert and changes no plan." },
  SCRIBE: { label: "AI scribes", rule: "A note is a draft until a clinician has read it and signed it. Nothing goes into the record by itself." },
  ADVICE: { label: "Decision support and other medical software", rule: "Advice is shown with its source and version. It never changes a signed rule or a decision by itself." },
  SYSTEM: { label: "NHS and record systems", rule: "Used to check who a patient is, or to read and file records. Every look-up is logged." },
} as const;
export type Kind = keyof typeof KINDS;
export const KIND_IDS = Object.keys(KINDS) as Kind[];

/** What one message may hold. A range is what a person or a device can possibly show. It is not an alert limit. */
type FieldSpec = { label: string; unit: string; range: readonly [number, number] } | { label: string; text: true };
export interface Message { patientRef: string; atUtc: string; version?: string; draft?: boolean; items: { name: string; value: number | string; unit?: string }[] }
interface Sample { patientRef: string; minutesAgo: number; version?: string; draft?: boolean; items: Message["items"] }
export interface ConnectionType {
  name: string; kind: Kind; what: string; /** What we know, and do not know, about the way in. */ route: string;
  fields: Record<string, FieldSpec>; good: Sample; faulty: Sample;
  /** Shown with stock numbers under Devices. */ stocked?: true;
}
const num = (label: string, unit: string, low: number, high: number): FieldSpec => ({ label, unit, range: [low, high] }), txt = (label: string): FieldSpec => ({ label, text: true });
const P = "SYN-0017";
const RR = num("Breathing rate", "/min", 1, 80), HR = num("Heart rate", "/min", 20, 250), SPO2 = num("SpO2", "%", 50, 100);
const SESSION = { minutes: num("Session length", "min", 1, 240), note: txt("Therapist's note") };
const session = (extra: Message["items"]): Sample => ({ patientRef: P, minutesAgo: 90, items: [{ name: "minutes", value: 30, unit: "min" }, ...extra, { name: "note", value: "Sample session, well tolerated." }] });
const ASK = "The maker has not confirmed a way to send data to VTX. Until then a technician enters the session report.";

/** The first four of DEVICE and all of SYSTEM are in the V3.1 prototype. The others were named on 1 Jan 2027. */
export const CONNECTIONS = {
  dozee: { name: "Dozee", kind: "DEVICE", stocked: true, what: "Contactless sensor under the mattress: breathing and heart rate overnight.", route: "The maker's API documents are with us. First in line for a live link.",
    fields: { rr: RR, hr: HR, spo2: SPO2 }, good: { patientRef: P, minutesAgo: 10, items: [{ name: "rr", value: 17, unit: "/min" }, { name: "hr", value: 76, unit: "/min" }] },
    faulty: { patientRef: P, minutesAgo: 10, items: [{ name: "rr", value: 17, unit: "/min" }, { name: "hr", value: 0, unit: "/min" }] } },
  libre: { name: "FreeStyle Libre", kind: "DEVICE", stocked: true, what: "Glucose sensor.", route: "LibreView in the prototype. Terms and access still to be agreed.",
    fields: { glucose: num("Glucose", "mmol/L", 1, 35) }, good: { patientRef: P, minutesAgo: 15, items: [{ name: "glucose", value: 7.2, unit: "mmol/L" }] }, faulty: { patientRef: P, minutesAgo: 15, items: [{ name: "glucose", value: 130, unit: "mg/dL" }] } },
  "bp-cuff": { name: "Home blood pressure cuff", kind: "DEVICE", stocked: true, what: "Readings the patient takes at home.", route: "Through Isla in the prototype. Terms and access still to be agreed.",
    fields: { systolic: num("Systolic blood pressure", "mmHg", 40, 300), diastolic: num("Diastolic blood pressure", "mmHg", 20, 200) }, good: { patientRef: P, minutesAgo: 30, items: [{ name: "systolic", value: 134, unit: "mmHg" }, { name: "diastolic", value: 82, unit: "mmHg" }] },
    faulty: { patientRef: "SYN-UNKNOWN", minutesAgo: 30, items: [{ name: "systolic", value: 134, unit: "mmHg" }, { name: "diastolic", value: 82, unit: "mmHg" }] } },
  airview: { name: "ResMed AirView", kind: "DEVICE", stocked: true, what: "CPAP use and breathing pauses for each night.", route: "Terms and access still to be agreed.",
    fields: { hours: num("CPAP use", "h", 0, 24), ahi: num("Residual AHI", "/h", 0, 150) }, good: { patientRef: P, minutesAgo: 240, items: [{ name: "hours", value: 5.5, unit: "h" }, { name: "ahi", value: 3.1, unit: "/h" }] }, faulty: { patientRef: P, minutesAgo: 240, items: [{ name: "hours", value: 5.5, unit: "h" }, { name: "leak", value: 30, unit: "L/min" }] } },
  mouthlab: { name: "MouthLab", kind: "DEVICE", what: "Spot check of vital signs at a home visit.", route: "Typed in by the visiting colleague today. A way to send data is still to be confirmed.",
    fields: { rr: RR, hr: HR, spo2: SPO2, temperature: num("Temperature", "°C", 25, 45) }, good: { patientRef: P, minutesAgo: 5, items: [{ name: "spo2", value: 95, unit: "%" }, { name: "temperature", value: 37.1, unit: "°C" }] }, faulty: { patientRef: P, minutesAgo: -60, items: [{ name: "spo2", value: 95, unit: "%" }] } },
  recoverix: { name: "recoveriX", kind: "REPORT", what: "Brain-computer interface therapy for the hand and foot after a stroke.", route: ASK, fields: { ...SESSION, accuracy: num("Accuracy", "%", 0, 100) }, good: session([{ name: "accuracy", value: 82, unit: "%" }]), faulty: session([{ name: "accuracy", value: 182, unit: "%" }]) },
  synphne: { name: "SynPhNe", kind: "REPORT", what: "Hand and arm therapy with muscle and brain signals.", route: ASK, fields: SESSION, good: session([]), faulty: { ...session([]), patientRef: "SYN-UNKNOWN" } },
  pheezee: { name: "Pheezee", kind: "REPORT", what: "Joint movement and muscle activity during physiotherapy.", route: ASK, fields: { ...SESSION, movement: num("Range of movement", "°", 0, 360) }, good: session([{ name: "movement", value: 95, unit: "°" }]), faulty: session([{ name: "movement", value: 95, unit: "cm" }]) },
  scribe: { name: "AI scribe", kind: "SCRIBE", what: "Writes a draft note from a consultation.", route: "No product chosen yet.", fields: { note: txt("Draft note") },
    good: { patientRef: P, minutesAgo: 2, version: "Sample 1.0", draft: true, items: [{ name: "note", value: "Sample draft: reviewed by phone, no new symptoms." }] }, faulty: { patientRef: P, minutesAgo: 2, version: "Sample 1.0", draft: false, items: [{ name: "note", value: "Sample note sent as final." }] } },
  advice: { name: "Decision support or other medical software", kind: "ADVICE", what: "A risk score or a suggestion from a certified product.", route: "No product chosen yet.", fields: { advice: txt("Advice"), score: num("Score", "", 0, 100) },
    good: { patientRef: P, minutesAgo: 2, version: "Sample 2.3", items: [{ name: "advice", value: "Sample: consider a falls review." }] }, faulty: { patientRef: P, minutesAgo: 2, items: [{ name: "advice", value: "Sample: no version given." }] } },
  pds: { name: "NHS Spine PDS", kind: "SYSTEM", what: "Checks a patient's name, date of birth and NHS Number.", route: "Needs NHS England onboarding.", fields: { match: txt("Match") }, good: { patientRef: P, minutesAgo: 0, items: [{ name: "match", value: "Sample: details agree" }] }, faulty: { patientRef: "SYN-UNKNOWN", minutesAgo: 0, items: [{ name: "match", value: "Sample: details agree" }] } },
  "gp-connect": { name: "GP Connect", kind: "SYSTEM", what: "Reads the GP record: medicines, allergies, results.", route: "Needs NHS England onboarding.", fields: { record: txt("GP record entry") }, good: { patientRef: P, minutesAgo: 60, items: [{ name: "record", value: "Sample: amlodipine 5 mg started by own GP" }] }, faulty: { patientRef: P, minutesAgo: 60, items: [{ name: "record", value: "" }] } },
  epr: { name: "Patient record system (openEHR)", kind: "SYSTEM", what: "Files VTX's notes and results in the patient record.", route: "A stand-in is used for now.", fields: { receipt: txt("Receipt") }, good: { patientRef: P, minutesAgo: 0, items: [{ name: "receipt", value: "Sample: filed" }] }, faulty: { patientRef: P, minutesAgo: 0, items: [{ name: "receipt", value: "" }] } },
  isla: { name: "Isla", kind: "SYSTEM", what: "Photos, videos and forms from patients.", route: "Terms and access still to be agreed.", fields: { item: txt("Submission") }, good: { patientRef: P, minutesAgo: 30, items: [{ name: "item", value: "Sample: video, sit to stand" }] }, faulty: { patientRef: "SYN-UNKNOWN", minutesAgo: 30, items: [{ name: "item", value: "Sample: video, sit to stand" }] } },
  cis2: { name: "NHS CIS2 sign-in", kind: "SYSTEM", what: "Lets NHS colleagues sign in with their smartcard.", route: "Comes with staff sign-in (Keycloak).", fields: { signIn: txt("Sign-in") }, good: { patientRef: P, minutesAgo: 0, items: [{ name: "signIn", value: "Sample: accepted" }] }, faulty: { patientRef: P, minutesAgo: 0, items: [{ name: "signIn", value: "" }] } },
} as const satisfies Record<string, ConnectionType>;
export type ConnectionId = keyof typeof CONNECTIONS;
export const CONNECTION_IDS = Object.keys(CONNECTIONS) as ConnectionId[];
export const typeOf = (id: ConnectionId): ConnectionType => CONNECTIONS[id];

// The check every message goes through ----------------------------------------

export interface Checked { taken: string[]; held: { what: string; why: string }[] }
const DAY = 86_400_000;
/** Takes what is safe to keep, and holds the rest with a reason. Nothing is corrected or guessed. */
export function checkMessage(type: ConnectionType, m: Message, known: (patientRef: string) => boolean, now: Date): Checked {
  const all = (why: string): Checked => ({ taken: [], held: [{ what: "Whole message", why }] }), at = Date.parse(m.atUtc);
  if (!known(m.patientRef)) return all(`No patient with the reference ${m.patientRef}`);
  if (!Number.isFinite(at)) return all("No valid time");
  if (at > now.getTime() + 2 * 60_000) return all("The time is in the future");
  if (type.kind === "DEVICE" && at < now.getTime() - DAY) return all("More than a day old");
  if ((type.kind === "SCRIBE" || type.kind === "ADVICE") && !m.version?.trim()) return all("The product's version is missing");
  if (type.kind === "SCRIBE" && m.draft !== true) return all("Not marked as a draft. A clinician has to sign first");
  if (!m.items.length) return all("The message is empty");
  const out: Checked = { taken: [], held: [] };
  for (const { name, value, unit } of m.items) {
    const f = Object.hasOwn(type.fields, name) ? type.fields[name] : undefined;
    if (!f) { out.held.push({ what: name, why: "Not something this connection should send" }); continue; }
    const shown = "text" in f ? f.label : `${f.label} ${value} ${unit ?? ""}`.trim();
    if ("text" in f) { if (typeof value === "string" && value.trim()) out.taken.push(`${f.label}: ${value.trim()}`); else out.held.push({ what: shown, why: "Empty" }); }
    else if (typeof value !== "number" || !Number.isFinite(value)) out.held.push({ what: shown, why: "Not a number" });
    else if ((unit ?? "") !== f.unit) out.held.push({ what: shown, why: `The unit must be ${f.unit}` });
    else if (value < f.range[0] || value > f.range[1]) out.held.push({ what: shown, why: `Not possible. Expected ${f.range[0]} to ${f.range[1]}` });
    else out.taken.push(shown);
  }
  return out;
}

// From set-up to approval -----------------------------------------------------

export interface Settings { supplier: string; contact: string; product: string; purpose: string; certificate: string; dataProtection: string }
export const SETTINGS = {
  supplier: "Supplier", contact: "Who to call when it stops", product: "Product and version", purpose: "What VTX will use it for", certificate: "Medical device certificate, or why none is needed", dataProtection: "Data protection assessment: reference and date",
} as const satisfies Record<keyof Settings, string>;
export const SETTING_IDS = Object.keys(SETTINGS) as (keyof Settings)[];
export interface Stock { assigned: number; inStock: number; offline: number }

export type ConnectionEvent =
  | { kind: "SETTINGS"; settings: Settings } | { kind: "TRIED"; good: Checked; faulty: Checked; passed: boolean } | { kind: "SENT" }
  | { kind: "APPROVED"; note: string } | { kind: "DECLINED"; note: string } | { kind: "STOCK"; stock: Stock };
export interface StoredConnectionEvent { event: ConnectionEvent; by: { name: string; userId?: string; registration?: string }; atUtc: string }
export type ConnectionStatus = "NOT_SET_UP" | "SET_UP" | "TRIED" | "WITH_CSO" | "APPROVED" | "DECLINED";
export const STATUS: Record<ConnectionStatus, { label: string; tone: "plain" | "ok" | "warn" | "bad" }> = {
  NOT_SET_UP: { label: "Not set up", tone: "plain" }, SET_UP: { label: "Set up, not tried", tone: "plain" }, TRIED: { label: "✓ Sample passed", tone: "plain" },
  WITH_CSO: { label: "Waiting for the safety officer", tone: "warn" }, APPROVED: { label: "✓ Approved, not live", tone: "ok" }, DECLINED: { label: "! Not approved", tone: "bad" },
};
export interface ConnectionState { status: ConnectionStatus; settings: Settings | null; tried: Extract<ConnectionEvent, { kind: "TRIED" }> | null; answer: { note: string; by: string; atUtc: string } | null; stock: Stock | null }

/** New settings start again: a trial or an approval counts only for the settings it was given for. */
export function connectionState(events: StoredConnectionEvent[]): ConnectionState {
  const s: ConnectionState = { status: "NOT_SET_UP", settings: null, tried: null, answer: null, stock: null };
  for (const { event: e, by, atUtc } of events) {
    if (e.kind === "SETTINGS") Object.assign(s, { status: "SET_UP", settings: e.settings, tried: null, answer: null });
    else if (e.kind === "TRIED") { s.tried = e; s.status = e.passed ? "TRIED" : "SET_UP"; }
    else if (e.kind === "SENT") s.status = "WITH_CSO";
    else if (e.kind === "STOCK") s.stock = e.stock;
    else { s.status = e.kind; s.answer = { note: e.note, by: by.name, atUtc }; }
  }
  return s;
}
