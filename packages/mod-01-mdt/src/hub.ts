/** Alerts hub, server side: one row for each patient, with who has the next step, when it is due and what was done last. */
import type { Queryable, StaffUser } from "@vtx/governance";
import { recordsOf } from "./custody.js";
import { shiftAt, type HubFacts } from "./hub-model.js";
import { listPatients, type PatientRow } from "./patients.js";
import { viewTasks, type QueuedTask } from "./tasks.js";
import { iso } from "./team.js";

type Row = Record<string, any>;
export interface HubRow extends PatientRow, HubFacts {
  /** The step to look at first: this person's own, otherwise the most pressing. */
  task: QueuedTask | null;
  last: { atUtc: string; inVtx: boolean; what: string; by: string } | null;
  /** On a pathway this person covers, or work of their own. */
  inScope: boolean;
}
export interface Hub { rows: HubRow[]; shift: { fromUtc: string; untilUtc: string } }

export async function readHub(q: Queryable, actor: StaffUser, orgId: string, now: Date): Promise<Hub> {
  const patients = await listPatients(q, actor, orgId, now);
  const { me, tasks } = await viewTasks(q, actor, orgId, now);
  const done = new Map((await q.query<Row>("SELECT DISTINCT ON (patient_ref) * FROM mdt_tasks WHERE org_id=$1 AND status='DONE' ORDER BY patient_ref, closed_at DESC", [orgId])).map((r) => [r.patient_ref as string, r]));
  const records = await recordsOf(q, orgId);
  const { from, until } = shiftAt(now);
  return {
    shift: { fromUtc: from.toISOString(), untilUtc: until.toISOString() },
    rows: patients.map((p): HubRow => {
      const theirs = tasks.filter((t) => t.patientRef === p.patientRef), own = theirs.filter((t) => t.ownerId === me?.memberId);
      const task = own[0] ?? theirs[0] ?? null, d = done.get(p.patientRef), rec = records.get(p.patientRef);
      const seen = rec?.episodes.find((e) => e.episodeRef === rec.flag?.episodeRef)?.steps.at(-1);
      return {
        ...p, task, mine: own.length > 0, overdue: theirs.some((t) => new Date(t.dueAtUtc) <= now), accepted: theirs[0]?.status === "ACCEPTED",
        // A step of a loop says in its note what was done. Other work says it in its title.
        last: d ? { atUtc: iso(d.closed_at)!, inVtx: true, what: d.loop_step ? d.closing_note : d.title, by: d.closed_by.name } : seen ? { atUtc: seen.atUtc, inVtx: false, what: seen.what, by: seen.by } : null,
        inScope: own.length > 0 || !p.card || p.card.pathways.some((x) => me?.pathways.includes(x.pathway)),
      };
    }),
  };
}
