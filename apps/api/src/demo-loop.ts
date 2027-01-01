/** Development only. Arthur's overnight signal from the V3.1 prototype, which starts his care loop. Text and numbers are the prototype's. */
import { GovernanceError, type Db, type Queryable, type StaffUser } from "@vtx/governance";
import { cancelTask, openLoops, recordsOf, startLoop, type PlanCheck, type Signal, type TeamRole } from "@vtx/mod-01-mdt";

const PATIENT = "SYN-0017", FIRST = "EP-SYN-0017-E3";
const c = (what: string, when: string, who: string, role: TeamRole | null = null, hours: number | null = null): PlanCheck => ({ what, when, who, role, hours });
const REHAB = "recoveriX and PT: pause, change or continue?";
const kit = (when: string) => c("Home kit readings: blood pressure, SpO2, temperature, any new confusion", when, "Arthur and Jean");
const dozee = c("Dozee overnight. Temporary limit: breathing 22 or more for 1 h (usual rule 2 h)", "Nightly", "Dozee");
const bloods = c("Repeat point-of-care bloods", "In 48 h", "Community nurse", "COMMUNITY_NURSE", 48);
const culture = c("Urine culture result: does the antibiotic still fit?", "Day 2 to 3", "Verada GP with the pharmacist", "VIRTUAL_WARD_MD", 60);
const rehab = c(REHAB, "Today, before the next session", "Neurorehab lead", "PATHWAY_LEAD", 2);

const signal = (sinceUtc: string): Signal => ({
  title: "Breathing and pulse above his usual overnight", rule: "E3, the example rule in the prototype", sinceUtc,
  readings: [{ label: "Breathing", value: "24", unit: "/min", usual: "usual 16 to 18" }, { label: "Pulse", value: "104", unit: "bpm", usual: "usual 72 to 80, AF" }, { label: "Combined score", value: "4", unit: "", usual: "review at 3 or more" }],
  notMeasured: "Blood pressure (3 days). SpO2 and temperature (sensors not fitted)",
  background: "Stroke 8 weeks ago, AF on apixaban and bisoprolol, type 2 diabetes, CKD 3a.",
  gate: { title: "Rehab gate, 14:00", task: REHAB },
  plans: {
    WARD: { title: "Infection monitoring ward", span: "Up to 7 days. Ends when NEWS2 is 0 to 2 for 48 h and the ward lead agrees", days: 7, review: "Review 11:00 daily", checks: [{ ...c("Daily review by video or phone", "Daily 11:00", "Ward lead", "VIRTUAL_WARD_MD", 12), at: 11 }, kit("08:00, 14:00, 20:00"), dozee, bloods, culture, rehab] },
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
  // Arthur's earlier task for the same alert (S17), and the plan of a walk-through that is being started again.
  const old = await q.query<{ task_id: string }>("SELECT task_id FROM mdt_tasks WHERE org_id=$1 AND patient_ref=$2 AND (episode_ref=$3 OR (episode_ref LIKE $4 AND episode_ref LIKE '%-PLAN')) AND loop_step IS NULL AND status NOT IN ('DONE','CANCELLED')", [orgId, PATIENT, FIRST, `${FIRST}%`]);
  for (const t of old) await cancelTask(q, coord, orgId, t.task_id, "Replaced by the care loop.", now);
  await startLoop(q, { system: "Dozee, overnight" }, orgId, { patientRef: PATIENT, episodeRef, pathway: "neurorehab", signal: signal(sinceUtc) }, now);
}

/** Runs at every start and does nothing once Arthur has a loop. */
export const loadArthurLoop = (db: Db, coord: StaffUser, orgId: string, now: Date) => db.tx(async (q) => {
  if ((await started(q, orgId)).length) return;
  const since = (await recordsOf(q, orgId, PATIENT)).get(PATIENT)!.episodes.find((e) => e.episodeRef === FIRST)!.steps[0]!.atUtc;
  const [ended] = await q.query("SELECT 1 AS x FROM mdt_episode_ends WHERE org_id=$1 AND patient_ref=$2 AND episode_ref=$3", [orgId, PATIENT, FIRST]);
  await raise(q, coord, orgId, ended ? `${FIRST}-R1` : FIRST, since, now);
});

/** The same signal again, as a new episode. The finished one is kept. */
export const repeatArthurSignal = (db: Db, coord: StaffUser, orgId: string, now: Date) => db.tx(async (q) => {
  if ((await openLoops(q, orgId)).has(PATIENT)) throw new GovernanceError(409, "LOOP_OPEN", "Arthur's care loop is still open. Finish it first.");
  await raise(q, coord, orgId, `${FIRST}-R${(await started(q, orgId)).length}`, new Date(now.getTime() - 5.5 * 3_600_000).toISOString(), now);
});
