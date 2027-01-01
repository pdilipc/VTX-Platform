/** Development only. The technician's week of the V3.1 prototype, and times for two home visits. */
import { GovernanceError, type Db, type StaffUser } from "@vtx/governance";
import { addDays, listMembers, makeBooking, toTask, ukDate, ukInstant, type BookInput } from "@vtx/mod-01-mdt";

const MIN = 60_000, HALF = 30 * MIN;

/** Runs once, also over a demo saved by an earlier version. */
export async function loadDemoBookings(db: Db, coord: StaffUser, orgId: string, now: Date): Promise<void> {
  if ((await db.query("SELECT 1 FROM mdt_booking_events WHERE org_id=$1 LIMIT 1", [orgId])).length) return;
  const clarke = (await listMembers(db, orgId)).find((m) => m.userId === "u-clarke")!, today = ukDate(now);
  const session = (patientRef: string, n: number, startsAt: Date): BookInput => ({ type: "RECOVERIX", patientRef, pathway: "neurorehab", what: `recoveriX, session ${n} of 25`, memberId: clarke.memberId, startsAt: startsAt.toISOString(), minutes: 60, place: "HOME", kit: [], taskId: null });
  let monday = addDays(today, 1);
  while (new Date(`${monday}T12:00:00Z`).getUTCDay() !== 1) monday = addDays(monday, 1);
  const at = (d: number, clock: string) => ukInstant(addDays(monday, d), clock);
  // Joan's Monday session is at 10:00 in the prototype. Arthur's sessions move with the demo and can be at 10:00 or 14:00 on any day, so hers is at 11:30.
  const list: BookInput[] = [session("SYN-0007", 7, at(0, "11:30")), session("SYN-0033", 1, at(0, "13:00")), session("SYN-0007", 8, at(2, "13:00")), session("SYN-0033", 2, at(3, "13:00")), session("SYN-0007", 9, at(4, "13:00"))];
  // Today, as far as the day allows: Joan's session 6, then Daniel's set-up at 16:00.
  const soon = new Date(Math.ceil((now.getTime() + 10 * MIN) / HALF) * HALF), busy = soon > ukInstant(today, "13:00") && soon < ukInstant(today, "15:00");
  if (soon <= ukInstant(today, "15:00")) list.push(session("SYN-0007", 6, busy ? ukInstant(today, "15:00") : soon));
  if (now < ukInstant(today, "15:45")) list.push({ ...session("SYN-0033", 0, ukInstant(today, "16:00")), type: "VISIT", what: "recoveriX, set-up and calibration", kit: ["RECOVERIX"], minutes: 45 });
  const visits = (await db.query("SELECT * FROM mdt_tasks WHERE org_id=$1 AND role='HEALTHCARE_ASSISTANT' AND status IN ('OFFERED','ACCEPTED') AND loop_step IS NULL AND title <> ALL($2::text[])", [orgId, ["Blood sample: U&E, eGFR, directed by J. Patel RN"]])).map(toTask);
  for (const t of visits) list.push({ type: "VISIT", patientRef: t.patientRef, pathway: t.pathway, what: t.title, memberId: t.ownerId!, startsAt: new Date(Math.floor((Date.parse(t.dueAtUtc) - 60 * MIN) / HALF) * HALF).toISOString(), minutes: 30, place: "HOME", kit: [], taskId: t.taskId });
  for (const b of list) {
    // A time that is taken or already past is left out. The work itself is still there.
    try { await db.tx((q) => makeBooking(q, coord, orgId, b, now)); } catch (e) { if (!(e instanceof GovernanceError)) throw e; }
  }
}
