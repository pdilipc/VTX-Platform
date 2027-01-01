/** Development only. The ward episodes of the V3.1 prototype. Names, numbers and wording are the prototype's. Dates are left out, because the stays move with the day. */
import type { Db } from "@vtx/governance";
import { nextRound, recordPlan, wardStays, type WardPlan } from "@vtx/mod-01-mdt";

const yes = (what: string, value: string) => ({ what, value, met: true }), no = (what: string, value: string) => ({ what, value, met: false });
const c = (what: string, when: string) => ({ what, when });
const PLANS: Record<string, WardPlan> = {
  "SYN-0009": { where: "At home, recovering after knee replacement", referredBy: "Mr D. Clarke, consultant surgeon", acceptedBy: "Dr K. Rao", score: "NEWS2 2", treatment: "Doxycycline 100 mg daily, day 2 of 7", monitoring: "Dozee overnight. Temperature twice a day. Wound photo daily",
    checks: [c("Wound photo via Isla, compare with yesterday", "09:30 daily"), c("Temperature and NEWS2 call", "09:30 and 17:00"), c("Check antibiotic doses taken", "Each call")],
    worse: "Redness past the marked line, temperature 38.5 or more, or NEWS2 5 or more: Dr K. Rao now. NEWS2 7 or more: 999", criteria: [no("Off antibiotics", "Day 2 of 7"), yes("NEWS2 below 3 for 48 h", "2, 1, 2"), yes("Wound redness reducing", "3 to 2 cm")] },
  "SYN-0007": { where: "Elmfield care home. Staff take readings", referredBy: "J. Patel RN, Neurorehab nurse", acceptedBy: "Dr K. Rao", score: "NEWS2 0", treatment: "Nitrofurantoin, course completed", monitoring: "Dozee overnight. Daily call",
    checks: [c("Send ward summary to Neurorehabilitation", "On step-down")], worse: "Confusion returns: Dr K. Rao", criteria: [yes("Off antibiotics", "Completed"), yes("NEWS2 below 3 for 48 h", "0, 0, 1"), yes("Back to usual cognition", "Family agree")] },
  "SYN-0018": { where: "Independent living flat. Warden on site", referredBy: "M. Evans RN, Cardiovascular nurse", acceptedBy: "Dr P. Mehta", score: "NEWS2 3", treatment: "Furosemide 40 to 80 mg in the morning", monitoring: "Bluetooth scales daily. Dozee overnight",
    checks: [c("Check morning weight came through", "08:00 daily"), c("Call: breathlessness, ankles, urine output", "10:00 daily"), c("Book U&E with HCA", "Day 3")],
    worse: "Weight up 1 kg overnight, breathless at rest or SpO2 below 92: Dr P. Mehta now", criteria: [no("Back to dry weight 71 kg for 72 h", "73.3 kg"), yes("No breathlessness at rest", "Yes"), no("Kidney function stable", "U&E due on day 3")] },
  "SYN-0027": { where: "At home, lives alone", referredBy: "M. Evans RN, Cardiovascular nurse", acceptedBy: "Dr P. Mehta", score: "NEWS2 1", treatment: "Furosemide restarted. Dosette box from the pharmacy", monitoring: "Bluetooth scales daily",
    checks: [c("Confirm the step-down date with Dr P. Mehta", "This week")], worse: "Weight up 1 kg overnight: Dr P. Mehta", criteria: [yes("Back to dry weight for 72 h", "84.0 kg for 3 days"), yes("Taking diuretic daily", "Dosette checked"), yes("Kidney function stable", "eGFR 61")] },
  "SYN-0006": { where: "At home, daughter nearby", referredBy: "L. Hughes RN, Respiratory nurse", acceptedBy: "Dr A. Mensah", score: "PHQ-9 16, moderately severe", treatment: "Same-day assessment and safety plan", monitoring: "Daily call. PHQ-9 weekly",
    checks: [c("Welfare call if Dr Mensah has not reached her", "By 12:00"), c("Confirm the safety plan went to her own GP", "Today")], worse: "Any plan or intent: Dr A. Mensah now. Immediate danger: 999", criteria: [no("Safety plan in place", "Not yet"), no("PHQ-9 falling", "First score")] },
  "SYN-0023": { where: "At home, working part time", referredBy: "Dr L. Osei, Neurorehab lead", acceptedBy: "Dr A. Mensah", score: "MFIS 52, high fatigue", treatment: "Fatigue management. Sessions shortened to 30 min", monitoring: "Fatigue diary via Isla daily. MFIS weekly",
    checks: [c("Check the fatigue diary was filled in", "Daily"), c("Remind before shortened sessions", "Mon, Wed, Fri")], worse: "New weakness or vision change: Dr L. Osei (possible relapse)", criteria: [no("Attending 4 of 5 sessions", "2 of 3 this week"), yes("MFIS falling", "52 to 47")] },
};

/** Runs once, also over a demo saved by an earlier version. Stays that have ended since then are left alone. */
export async function loadDemoWards(db: Db, orgId: string, now: Date): Promise<void> {
  if ((await db.query("SELECT 1 FROM mdt_ward_notes WHERE org_id=$1 LIMIT 1", [orgId])).length) return;
  await db.tx(async (q) => {
    for (const s of await wardStays(q, orgId, null, now)) {
      const plan = PLANS[s.patientRef];
      if (!plan) continue;
      // The prototype's rounds so far are taken as done, so nobody starts with an overdue review.
      const after = s.day === 1 ? now : [new Date(now.getTime() - 86_400_000), now].find((d) => nextRound(s.ward, d) > now)!;
      await recordPlan(q, { system: "Prototype record" }, orgId, s, plan, now, s.steppedDown ? null : { after, now });
    }
  });
}
