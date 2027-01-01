/** Development only. The three MDT meetings of the V3.1 prototype, with their questions, evidence and preparation. */
import type { Db, StaffUser } from "@vtx/governance";
import { addDays, addMeeting, listMembers, lockQueues, putOnAgenda, recordsOf, saveRecord, ukInstant, type Need, type PathwayKey } from "@vtx/mod-01-mdt";
import { DAY, PROTOTYPE_TODAY, shiftDates, ukClock } from "./demo-records.js";

type Line = [what: string, owner: string, due: string];
interface Listed {
  ref: string; by: string; role: string; on: string; source: string; question: string; evidence: string; needs: Need[];
  /** "✓" in the prototype: who had it ready. */ prep: [text: string, readyBy: string | null][];
  actions?: Line[]; inputs?: Partial<Record<Need, string[]>>;
}
interface Plan { pathway: PathwayKey; on: string; from: string; to: string; closes: string; chair: string; attending: [name: string, note: string][]; items: Listed[] }

const MEETINGS: Plan[] = [
  { pathway: "neurorehab", on: "2026-12-10", from: "10:00", to: "11:30", closes: "2026-12-09", chair: "Dr L. Osei",
    attending: [["Dr L. Osei", "chair"], ["J. Patel RN", ""], ["R. Shah", ""], ["Dr K. Rao", ""], ["Dr A. Mensah", "for Arthur B."], ["Dr P. Mehta", "for Arthur B., invited"]],
    items: [
      { ref: "SYN-0017", by: "J. Patel RN", role: "Specialist nurse", on: "2026-12-06", source: "Overnight alert and bloods", needs: ["CARDIOLOGY", "PHARMACIST", "MENTAL_HEALTH"],
        question: "Infection or rhythm? Is amlodipine causing the ankle swelling? Do renal doses need changing?", evidence: "Overnight alert on 2 nights in 7. eGFR 58 to 52. PHQ-9 12. AF on apixaban.",
        prep: [["Medicines reconciliation, R. Shah", null], ["Urine dip and culture, HCA visit 7 Dec", null], ["PHQ-9 recorded 4 Dec", "Dr A. Mensah"]],
        actions: [["Chase urine culture; switch antibiotic if resistant", "J. Patel RN", "2026-12-11"], ["Check nitrofurantoin against eGFR 52; reconcile amlodipine", "R. Shah", "2026-12-11"], ["14-day ECG patch for AF burden", "Dr P. Mehta", "2026-12-14"], ["Repeat PHQ-9 and book mood review", "Dr A. Mensah", "2026-12-24"], ["Review the overnight thresholds for Arthur", "S. Okafor RN", "2026-12-17"]],
        inputs: { PHARMACIST: ["Amlodipine 5 mg (GP, 29 Nov) added to the EPR", "Nitrofurantoin is acceptable at eGFR 52; avoid if below 45, recheck U&E on day 3", "Apixaban stays 5 mg twice daily: age under 80, weight over 60 kg"] } },
      { ref: "SYN-0008", by: "S. Okafor RN", role: "Virtual hub nurse", on: "2026-12-06", source: "Blood pressure alert", needs: ["GP", "PHARMACIST"],
        question: "Blood pressure above plan on three medicines. Change treatment here, or hand back to her own GP?", evidence: "Blood pressure 172/98 at 06:00, usually 130s/80s. Recheck at 08:00 overdue.", prep: [["Repeat blood pressure, A. Reid RN", null], ["Medicines list checked", "R. Shah"]] },
      { ref: "SYN-0007", by: "Plan review due", role: "", on: "2026-12-05", source: "Plan review", needs: ["NEURO_NURSE"],
        question: "Re-sign the escalation plan. Should a blood pressure reading be required before each PT session?", evidence: "Plan version 1, review due 12 Dec. No blood pressure for 3 days.", prep: [["Blood pressure reading, reminder call today", null]] },
    ] },
  { pathway: "respiratory", on: "2026-12-09", from: "14:00", to: "15:00", closes: "2026-12-08", chair: "Dr F. Hussain", attending: [["Dr F. Hussain", "chair"], ["S. Okafor RN", ""], ["Dr A. Mensah", ""], ["R. Shah", ""]],
    items: [{ ref: "SYN-0006", by: "Dr A. Mensah", role: "Mental health practitioner", on: "2026-12-05", source: "Mood score", needs: ["MENTAL_HEALTH", "VIRTUAL_NURSE"],
      question: "Shared plan for low mood and breathlessness. Refer to community mental health?", evidence: "PHQ-9 16. SpO2 below target on 3 of 7 days. COPD.", prep: [["PHQ-9 and GAD-7, 5 Dec", "Dr A. Mensah"], ["Inhaler technique check, HCA", null]] }] },
  { pathway: "cardiovascular", on: "2026-12-11", from: "09:00", to: "10:00", closes: "2026-12-10", chair: "Dr P. Mehta", attending: [["Dr P. Mehta", "chair"], ["S. Okafor RN", ""], ["R. Shah", ""]],
    items: [
      { ref: "SYN-0018", by: "Plan review due", role: "", on: "2026-12-04", source: "Plan review", needs: ["PHARMACIST"], question: "Re-sign the plan. Should the weight rule be 2 kg in 3 days?", evidence: "Heart failure. Weight up 1.6 kg in 3 days. Plan version 3.", prep: [["Diuretic dose confirmed", "R. Shah"]] },
      { ref: "SYN-0017", by: "Dr P. Mehta", role: "Pathway lead", on: "2026-12-03", source: "AF review", needs: ["PHARMACIST"], question: "Is rate control enough on bisoprolol? Apixaban dose now that eGFR is 52?", evidence: "AF. Resting heart rate 88 to 104 overnight. eGFR 58 to 52.", prep: [["Repeat U&E, HCA visit 7 Dec", null]] },
    ] },
];

/** Runs once, also over a demo saved by an earlier version. */
export async function loadDemoMeetings(db: Db, setUp: StaffUser, orgId: string, now: Date): Promise<void> {
  if ((await db.query("SELECT 1 FROM mdt_meetings WHERE org_id=$1 LIMIT 1", [orgId])).length) return;
  const uk = ukClock(now), days = Math.round((Date.UTC(uk.year, uk.month - 1, uk.day) - PROTOTYPE_TODAY) / DAY);
  // All three move on together until none is at a weekend, so their order stays as in the prototype.
  let extra = 0;
  while (MEETINGS.some((m) => [0, 6].includes(new Date(`${addDays(m.on, days + extra)}T12:00:00Z`).getUTCDay()))) extra++;
  const day = (d: string) => addDays(d, days + extra), past = (d: string) => new Date(Math.min(now.getTime(), ukInstant(addDays(d, days), "06:30").getTime())).toISOString(), words = (t: string) => shiftDates(t, days);
  await db.tx(async (q) => {
    await lockQueues(q, orgId);
    const members = await listMembers(q, orgId), id = (name: string) => members.find((m) => m.name === name)?.memberId;
    if (MEETINGS.some((m) => !id(m.chair))) return; // a demo whose team was changed by hand
    for (const m of MEETINGS) {
      const meeting = await addMeeting(q, setUp, orgId, { pathway: m.pathway, startsAtUtc: ukInstant(day(m.on), m.from).toISOString(), endsAtUtc: ukInstant(day(m.on), m.to).toISOString(), closesAtUtc: ukInstant(day(m.closes), "17:00").toISOString(), place: "Teams",
        chairId: id(m.chair)!, attending: m.attending.flatMap(([name, note]) => (id(name) ? [{ memberId: id(name)!, note }] : [])) });
      for (const i of m.items) await putOnAgenda(q, { system: i.by }, orgId, meeting, i.ref, {
        source: i.source, evidence: words(i.evidence), needs: i.needs, inputs: [], deferredFrom: null, questions: [{ text: i.question, by: i.by, role: i.role, atUtc: past(i.on) }],
        prep: i.prep.map(([text, by]) => ({ text: words(text), ready: by ? { by, atUtc: past(i.on) } : null })),
        ...(i.actions || i.inputs ? { example: { actions: i.actions?.flatMap(([what, owner, due]) => (id(owner) ? [{ what, ownerId: id(owner)!, dueOn: day(due) }] : [])), inputs: Object.fromEntries(Object.entries(i.inputs ?? {}).map(([k, v]) => [k, v!.map(words)])) } } : {}),
      }, now);
    }
    // Versions before S22 kept the agenda as a plain table in the patient's record. The live agenda replaces it.
    for (const [ref, r] of await recordsOf(q, orgId)) {
      const tabs = Object.fromEntries(Object.entries(r.tabs).map(([k, list]) => [k, list!.filter((t) => !/^On (an )?MDT agenda/.test(t.title))]));
      if (Object.entries(r.tabs).some(([k, list]) => tabs[k]!.length !== list!.length)) await saveRecord(q, setUp, orgId, ref, { ...r, tabs }, now);
    }
  });
}
