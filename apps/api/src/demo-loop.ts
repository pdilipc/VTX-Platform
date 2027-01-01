/** Development only. Arthur's overnight signal from the V3.1 prototype, which starts his care loop. Text and numbers are the prototype's. */
import { GovernanceError, type Db, type Queryable, type StaffUser } from "@vtx/governance";
import { cancelTask, listMembers, openLoops, recordsOf, startLoop, startRehab, stopLoop, stopRehab, stopStay, type RehabSetup, type PlanCheck, type Signal, type TeamRole } from "@vtx/mod-01-mdt";

const PATIENT = "SYN-0017", FIRST = "EP-SYN-0017-E3";
const c = (what: string, when: string, who: string, role: TeamRole | null = null, hours: number | null = null): PlanCheck => ({ what, when, who, role, hours });
const REHAB = "recoveriX and PT: pause, change or continue?";
const kit = (when: string) => c("Home kit readings: blood pressure, SpO2, temperature, any new confusion", when, "Arthur and Jean");
const dozee = c("Dozee overnight. Temporary limit: breathing 22 or more for 1 h (usual rule 2 h)", "Nightly", "Dozee");
const bloods = c("Repeat point-of-care bloods", "In 48 h", "Community nurse", "COMMUNITY_NURSE", 48);
const culture = c("Urine culture result: does the antibiotic still fit?", "Day 2 to 3", "Verada GP with the pharmacist", "VIRTUAL_WARD_MD", 60);
const rehab = c(REHAB, "Today, before the next session", "Neurorehab lead", "PATHWAY_LEAD", 2);

const uk = (t: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hourCycle: "h23", ...o }).format(t);
/** The prototype's six sessions, from the next 14:00 that leaves time for a decision. */
export function rehabSetup(now: Date): RehabSetup {
  let first = Math.ceil((now.getTime() + 2 * 3_600_000) / 3_600_000) * 3_600_000;
  while (Number(uk(first, { hour: "2-digit" })) !== 14) first += 3_600_000;
  const at = (days: number, hours: number) => new Date(first + days * 86_400_000 + hours * 3_600_000).toISOString();
  const day = (days: number) => uk(first + days * 86_400_000, { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
  return {
    course: "recoveriX PRO, 13 of 25 sessions done, three a week. PT and OT twice a week", ends: `Ends ${day(24)}`, endsIfPaused: `Ends ${day(31)}, was ${day(24)}`,
    options: { PAUSE: "recoveriX, PT and OT paused until the restart criteria are met. 2 sessions added", MODIFY: "recoveriX 30 min with FES off. Light PT and OT. Temperature checked before each session", GO: "No change to the sessions" },
    sessions: [
      { atUtc: at(0, 0), what: "recoveriX, session 14 of 25", who: "M. Clarke, OT", kind: "DEVICE" }, { atUtc: at(0, 1.5), what: "Physiotherapy", who: "K. Lewis, PT, at home", kind: "THERAPY" },
      { atUtc: at(2, 0), what: "Occupational therapy, upper limb", who: "M. Clarke, OT, at home", kind: "THERAPY" }, { atUtc: at(3, -4), what: "recoveriX, session 15 of 25", who: "M. Clarke, OT", kind: "DEVICE" },
      { atUtc: at(4, -3), what: "Physiotherapy", who: "K. Lewis, PT, at home", kind: "THERAPY" }, { atUtc: at(5, -4), what: "recoveriX, session 16 of 25", who: "M. Clarke, OT", kind: "DEVICE" },
    ],
    criteria: ["No fever for 48 h", "NEWS2 below 3 for 24 h", "Antibiotics tolerated for 24 h", "Fatigue 6/10 or less"], fatigue: "Post-stroke fatigue 4/10 this morning, steady. Limit 6",
    example: {
      why: { PAUSE: "Fever 38.1 °C and NEWS2 5 today, day 1 of antibiotics. Restart when the criteria above are met.", MODIFY: "Plan in place and fatigue 4/10. Light session only: check temperature first, stop if fatigue goes above 6/10 or he cannot sustain the session.", GO: "Plan in place. Proceed with the planned sessions, with close attention to Arthur's ability to sustain each session." },
      readiness: { temperature: 37.4, fatigue: 5, systolic: 132, diastolic: 78 }, minutes: 30, accuracy: 82, note: "Tired by the end, stopped at 30 min as planned",
    },
  };
}

const signal = (sinceUtc: string, now: Date): Signal => ({
  title: "Breathing and pulse above his usual overnight", rule: "E3, the example rule in the prototype", sinceUtc,
  readings: [{ label: "Breathing", value: "24", unit: "/min", usual: "usual 16 to 18" }, { label: "Pulse", value: "104", unit: "bpm", usual: "usual 72 to 80, AF" }, { label: "Combined score", value: "4", unit: "", usual: "review at 3 or more" }],
  notMeasured: "Blood pressure (3 days). SpO2 and temperature (sensors not fitted)",
  background: "Stroke 8 weeks ago, AF on apixaban and bisoprolol, type 2 diabetes, CKD 3a.",
  gate: { title: "Rehab gate, 14:00", task: REHAB }, rehab: rehabSetup(now),
  plans: {
    WARD: { title: "Infection monitoring ward", span: "Up to 7 days. Ends when NEWS2 is 0 to 2 for 48 h and the ward lead agrees", days: 7, review: "Review 11:00 daily", checks: [{ ...c("Daily review by video or phone", "Daily 11:00", "Ward lead", "VIRTUAL_WARD_MD", 12), at: 11 }, kit("08:00, 14:00, 20:00"), dozee, bloods, culture, rehab],
      ward: {
        where: "At home with his wife Jean", monitoring: "Dozee overnight with a temporary limit (breathing 22 or more for 1 h). Home kit 08:00, 14:00 and 20:00",
        worse: "NEWS2 5 to 6 or new confusion: Dr K. Rao within 1 h. NEWS2 7 or more: 999",
        checks: [{ what: "Check home kit readings arrived", when: "08:00, 14:00, 20:00" }, { what: "Check antibiotic doses taken", when: "Each call" }, { what: "Missed reading: call Arthur or Jean", when: "Within 30 min" }],
        criteria: [{ what: "Off antibiotics", value: "Day 1 of 5", met: false }, { what: "NEWS2 below 3 for 48 h", value: "Latest 5", met: false }, { what: "Eating and drinking as usual", value: "Reduced", met: false }],
      } },
    HOME: { title: "Infection plan at home", span: "5 days. Ends when NEWS2 is 0 to 2 for 48 h, the course is complete and the culture is reviewed", days: 5, review: "Home kit 08:00, 18:00", checks: [kit("Daily 08:00 and 18:00"), dozee, c("Full NEWS2 by phone with the home kit", "When flagged", "Virtual Nurse"), bloods, culture, c("Day 3 medicines check: side effects, missed doses, metformin restart", "Day 3", "Pharmacist", "IP_PHARMACIST", 72), rehab] },
  },
  example: {
    checkNote: "Post-stroke facial weakness: check the MouthLab seal, fallback kit if needed. Call Jean 15 min before arriving",
    vitals: { rr: 24, spo2: 94, spo2Scale: 1, oxygen: false, systolic: 128, diastolic: 74, pulse: 104, consciousness: "ALERT", temperature: 38.1 },
    deviceResults: { MOUTHLAB: "1-lead ECG irregular, rate 104", ECG: "Atrial fibrillation, rate 102, no acute ST changes, QTc 438 ms", URINE: "Leucocytes ++, nitrite positive, blood trace, protein negative", GLUCOSE: "8.6 mmol/L" },
    visitNote: "Arthur feels hot and tired. Jean says he is drinking less than usual",
    bloodsNote: "POCT panel: lactate, blood gas, U&E. Collect a urine sample for culture. CKD 3a: compare creatinine with baseline 112",
    bloods: { lactate: 2.3, potassium: 4.9, sodium: 134, creatinine: 142, ph: 7.38, glucose: 8.4 }, band: "AMBER",
    bloodsResultNote: "Urine cloudy, sample sent for culture. ReSPECT confirmed with Arthur and Jean",
    assessment: "Possible infection, likely urinary.",
    recommendation: "Please review and prescribe: oral antibiotic options with penicillin allergy and eGFR 52?",
    gpNote: "Nitrofurantoin 100 mg twice daily for 5 days. Push fluids. Daily review 11:00 by video or phone. Call me if NEWS2 rises or new confusion",
    pharmacyNote: "Nitrofurantoin is fine at eGFR 52. Jean has the sick-day rules leaflet",
  },
});

const started = (q: Queryable, orgId: string) => q.query<{ episode_ref: string }>("SELECT episode_ref FROM mdt_loop_events WHERE org_id=$1 AND patient_ref=$2 AND n=0", [orgId, PATIENT]);

async function raise(q: Queryable, coord: StaffUser, orgId: string, episodeRef: string, sinceUtc: string, now: Date) {
  await stopStay(q, { system: "Demo" }, orgId, PATIENT, now);
  await stopRehab(q, { system: "Demo" }, orgId, PATIENT, now);
  // Arthur's earlier task for the same alert (S17), and the plan of a walk-through that is being started again.
  const old = await q.query<{ task_id: string }>("SELECT task_id FROM mdt_tasks WHERE org_id=$1 AND patient_ref=$2 AND (episode_ref=$3 OR (episode_ref LIKE $4 AND episode_ref LIKE '%-PLAN')) AND loop_step IS NULL AND status NOT IN ('DONE','CANCELLED')", [orgId, PATIENT, FIRST, `${FIRST}%`]);
  for (const t of old) await cancelTask(q, coord, orgId, t.task_id, "Replaced by the care loop.", now);
  // The prototype tells this story with S. Okafor RN, so they are asked first even when another nurse has less to do.
  const nurseId = (await listMembers(q, orgId)).find((m) => m.userId === "u-okafor")?.memberId ?? null;
  await startLoop(q, { system: "Dozee, overnight" }, orgId, { patientRef: PATIENT, episodeRef, pathway: "neurorehab", signal: signal(sinceUtc, now), nurseId }, now);
}

/** A demo saved before S21 holds the rehab question as an ordinary task. It becomes the first step of the rehab decision. */
async function upgradeRehab(q: Queryable, coord: StaffUser, orgId: string, now: Date) {
  const [t] = await q.query<{ task_id: string; episode_ref: string }>("SELECT task_id, episode_ref FROM mdt_tasks WHERE org_id=$1 AND patient_ref=$2 AND title=$3 AND episode_ref LIKE '%-PLAN' AND status NOT IN ('DONE','CANCELLED') LIMIT 1", [orgId, PATIENT, REHAB]);
  if (!t) return;
  await cancelTask(q, coord, orgId, t.task_id, "Replaced by the rehab decision.", now);
  await startRehab(q, { system: "Episode plan" }, orgId, { patientRef: PATIENT, episodeRef: t.episode_ref.replace(/-PLAN$/, ""), pathway: "neurorehab", setup: rehabSetup(now), why: "Plan in place. Sessions wait for the lead" }, now);
}

/** Runs at every start and does nothing once Arthur has a loop. */
export const loadArthurLoop = (db: Db, coord: StaffUser, orgId: string, now: Date) => db.tx(async (q) => {
  if ((await started(q, orgId)).length) return upgradeRehab(q, coord, orgId, now);
  const since = (await recordsOf(q, orgId, PATIENT)).get(PATIENT)!.episodes.find((e) => e.episodeRef === FIRST)!.steps[0]!.atUtc;
  const [ended] = await q.query("SELECT 1 AS x FROM mdt_episode_ends WHERE org_id=$1 AND patient_ref=$2 AND episode_ref=$3", [orgId, PATIENT, FIRST]);
  await raise(q, coord, orgId, ended ? `${FIRST}-R1` : FIRST, since, now);
});

/** The same signal again, as a new episode. The earlier one is kept. `restart` ends one that is still open. */
export const repeatArthurSignal = (db: Db, coord: StaffUser, orgId: string, restart: boolean, now: Date) => db.tx(async (q) => {
  if (restart) await stopLoop(q, { system: "Demo" }, orgId, PATIENT, now);
  if ((await openLoops(q, orgId)).has(PATIENT)) throw new GovernanceError(409, "LOOP_OPEN", "Arthur's care loop is still open. Finish it first.");
  await raise(q, coord, orgId, `${FIRST}-R${(await started(q, orgId)).length}`, new Date(now.getTime() - 5.5 * 3_600_000).toISOString(), now);
});
