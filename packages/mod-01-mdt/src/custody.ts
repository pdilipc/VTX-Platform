/**
 * Chain of custody: for each episode, every step from the first reading to the outcome, and who was responsible after it.
 * Steps taken in VTX are read from the audit log, which cannot be edited. Earlier steps come from the patient's record.
 */
import { appendAudit, requirePermission, type AuditEntry, type Queryable, type StaffUser } from "@vtx/governance";
import type { PatientRecord, PlannedStep, RecordedStep } from "./record.js";
import { roleInfo, type PathwayKey } from "./roles.js";
import type { TeamMember } from "./routing.js";
import { lockQueues, needNote, signedInMember, toTask, type Task } from "./tasks.js";
import { iso, refuse } from "./team.js";

type Row = Record<string, any>;
export interface CustodyStep extends RecordedStep { /** The work the step belongs to. */ about: string | null; note: string | null; source: "RECORD" | "VTX" }
export interface CustodyChain {
  episodeRef: string; title: string; pathway: PathwayKey | null; steps: CustodyStep[];
  /** Work still open, and who has it. An empty list on an open episode means that nobody is responsible. */
  now: { taskId: string; title: string; holder: string | null; accepted: boolean; dueAtUtc: string }[];
  next: PlannedStep | null; outcome: { text: string; by: string | null; atUtc: string | null } | null;
}

export async function saveRecord(q: Queryable, actor: StaffUser, orgId: string, patientRef: string, record: PatientRecord, now: Date): Promise<void> {
  requirePermission(actor, "task:coordinate");
  await lockQueues(q, orgId);
  const [r] = await q.query<{ n: number }>("SELECT coalesce(max(version), 0)::int + 1 AS n FROM mdt_patient_records WHERE org_id=$1 AND patient_ref=$2", [orgId, patientRef]);
  await q.query("INSERT INTO mdt_patient_records (org_id, patient_ref, version, record, saved_by, saved_at) VALUES ($1,$2,$3,$4::text::jsonb,$5::text::jsonb,$6)",
    [orgId, patientRef, r!.n, JSON.stringify(record), JSON.stringify({ userId: actor.userId, name: actor.name }), now.toISOString()]);
  await appendAudit(q, { type: "PATIENT_RECORD_SAVED", orgId, actor, subject: { patientRef }, detail: { version: r!.n } });
}

export async function recordsOf(q: Queryable, orgId: string, patientRef: string | null = null): Promise<Map<string, PatientRecord>> {
  const rows = await q.query<Row>("SELECT DISTINCT ON (patient_ref) patient_ref, record FROM mdt_patient_records WHERE org_id=$1 AND ($2::text IS NULL OR patient_ref=$2::text) ORDER BY patient_ref, version DESC", [orgId, patientRef]);
  return new Map(rows.map((r) => [r.patient_ref, r.record]));
}

export async function endedEpisodes(q: Queryable, orgId: string, patientRef: string | null = null): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  for (const r of await q.query<Row>("SELECT patient_ref, episode_ref FROM mdt_episode_ends WHERE org_id=$1 AND ($2::text IS NULL OR patient_ref=$2::text)", [orgId, patientRef])) {
    out.set(r.patient_ref, (out.get(r.patient_ref) ?? new Set()).add(r.episode_ref));
  }
  return out;
}

const isOpen = (t: Task) => t.status !== "DONE" && t.status !== "CANCELLED";

/** One audit entry as a step, or null when it changes nothing about who is responsible. */
function stepOf(e: AuditEntry, t: Task | undefined, name: (id: unknown) => string): CustodyStep | null {
  const by = "system" in e.actor ? e.actor.system : e.actor.name;
  const d = e.detail as Row;
  const step = (what: string, holder: string | null, note: string | null = null): CustodyStep => ({ atUtc: e.atUtc, what, by, holder, note, about: t?.title ?? null, source: "VTX" });
  const noted = (kind: string) => t?.notes.filter((n) => n.kind === kind && n.by === by && n.atUtc <= e.atUtc).at(-1)?.text ?? null;
  switch (e.type) {
    case "MDT_TASK_ROUTED": return step(`Offered to ${name(d.ownerId)}`, name(d.ownerId));
    case "MDT_TASK_NO_COVER": return step("Nobody on duty could take it", null);
    case "MDT_TASK_ACCEPTED": return step(d.takenOverFrom ? `Took it over from ${name(d.takenOverFrom)}` : "Accepted", name(d.ownerId));
    case "MDT_TASK_HANDED_BACK": return step("Handed it back", null, noted("HANDED_BACK"));
    case "MDT_TASK_REASSIGNED": return step(`Gave it to ${name(d.to)}${d.from ? `, from ${name(d.from)}` : ""}`, name(d.to), noted("MOVED"));
    case "MDT_TASK_DONE": return step("Finished", null, t?.closingNote ?? null);
    case "MDT_TASK_CANCELLED": return step("Cancelled", null, t?.closingNote ?? null);
    case "PATIENT_ALERT_RAISED": return step("Alert raised", null, `Rule version ${d.semanticVersion}.`);
    case "PATIENT_ALERT_ESCALATED": return step(d.toRole ? `Alert passed to the next contact: ${roleInfo(d.toRole).label}` : "Alert passed to the next contact", null);
    default: return null;
  }
}

export async function custodyOf(q: Queryable, orgId: string, patientRef: string, record: PatientRecord | undefined, members: TeamMember[]): Promise<CustodyChain[]> {
  const name = (id: unknown) => members.find((m) => m.memberId === id)?.name ?? "someone";
  const tasks = (await q.query<Row>("SELECT * FROM mdt_tasks WHERE org_id=$1 AND patient_ref=$2 ORDER BY due_at", [orgId, patientRef])).map(toTask);
  const ends = await q.query<Row>("SELECT * FROM mdt_episode_ends WHERE org_id=$1 AND patient_ref=$2", [orgId, patientRef]);
  const log = (await q.query<{ entry: AuditEntry }>(
    "SELECT entry FROM audit_log WHERE entry->>'orgId'=$1 AND entry->'subject'->>'patientRef'=$2 AND (entry->>'type' LIKE 'MDT_TASK_%' OR entry->>'type' LIKE 'PATIENT_ALERT_%') ORDER BY seq", [orgId, patientRef])).map((r) => r.entry);
  const refs = [...new Set([...(record?.episodes.map((e) => e.episodeRef) ?? []), ...tasks.map((t) => t.episodeRef)])];
  const chains = refs.map((episodeRef): CustodyChain => {
    const held = record?.episodes.find((e) => e.episodeRef === episodeRef);
    const work = tasks.filter((t) => t.episodeRef === episodeRef);
    const end = ends.find((e) => e.episode_ref === episodeRef);
    const done = new Set(work.filter((t) => t.status !== "CANCELLED").map((t) => t.title));
    return {
      episodeRef, title: held?.title ?? (episodeRef.endsWith("-PLAN") ? "Checks in the plan" : episodeRef.includes("-MDT-") ? "Actions from an MDT meeting" : episodeRef.endsWith("-REHAB") ? "Rehab decision" : episodeRef.endsWith("-CALM") ? "From Urgent back to Review" : work[0]!.title), pathway: work[0]?.pathway ?? null,
      steps: [
        ...(held?.steps ?? []).map((s): CustodyStep => ({ ...s, about: null, note: null, source: "RECORD" })),
        ...log.filter((e) => (e.subject as Row).episodeRef === episodeRef).flatMap((e) => stepOf(e, work.find((t) => t.taskId === (e.subject as Row).taskId), name) ?? []),
      ],
      now: work.filter(isOpen).map((t) => ({ taskId: t.taskId, title: t.title, holder: t.ownerId ? name(t.ownerId) : null, accepted: t.status === "ACCEPTED", dueAtUtc: t.dueAtUtc })),
      next: held?.planned.find((p) => !done.has(p.title)) ?? null,
      outcome: end ? { text: end.outcome, by: end.ended_by.name, atUtc: iso(end.ended_at) } : held?.outcome ? { text: held.outcome, by: null, atUtc: null }
        // Ordinary work with no recorded episode is over when it is done.
        : !held && !work.some(isOpen) ? { text: "All the work is done.", by: null, atUtc: null } : null,
    };
  });
  const at = (c: CustodyChain) => c.steps.at(-1)?.atUtc ?? "";
  const main = (c: CustodyChain) => Number(!c.outcome && c.episodeRef === record?.flag?.episodeRef);
  // Open before ended, then the episode the patient is flagged for, then anything nobody is responsible for.
  return chains.sort((a, b) => Number(!!a.outcome) - Number(!!b.outcome) || main(b) - main(a) || Number(a.now.length > 0) - Number(b.now.length > 0) || at(b).localeCompare(at(a)));
}

/** The last link. Refused while anybody still has work on the episode, so nothing is left behind unnoticed. */
export async function endEpisode(q: Queryable, actor: StaffUser, orgId: string, patientRef: string, episodeRef: string, outcome: string, now: Date): Promise<void> {
  await lockQueues(q, orgId);
  await signedInMember(q, actor, orgId);
  const held = (await recordsOf(q, orgId, patientRef)).get(patientRef)?.episodes.find((e) => e.episodeRef === episodeRef);
  if (!held || held.outcome) throw refuse(404, "NOT_FOUND", "There is no open episode with that reference.");
  const open = await q.query("SELECT 1 AS x FROM mdt_tasks WHERE org_id=$1 AND patient_ref=$2 AND episode_ref=$3 AND status NOT IN ('DONE','CANCELLED') LIMIT 1", [orgId, patientRef, episodeRef]);
  if (open.length) throw refuse(409, "WORK_OPEN", "Someone still has work on this episode. Finish or cancel it first.");
  const text = needNote(outcome, "Say what the outcome was.");
  const [already] = await q.query("SELECT 1 AS x FROM mdt_episode_ends WHERE org_id=$1 AND patient_ref=$2 AND episode_ref=$3", [orgId, patientRef, episodeRef]);
  if (already) throw refuse(409, "ALREADY_ENDED", "This episode has already ended.");
  await q.query("INSERT INTO mdt_episode_ends (org_id, patient_ref, episode_ref, outcome, ended_by, ended_at) VALUES ($1,$2,$3,$4,$5::text::jsonb,$6)",
    [orgId, patientRef, episodeRef, text, JSON.stringify({ userId: actor.userId, name: actor.name, registration: actor.registration }), now.toISOString()]);
  await appendAudit(q, { type: "EPISODE_ENDED", orgId, actor, subject: { patientRef, episodeRef }, detail: {} });
}
