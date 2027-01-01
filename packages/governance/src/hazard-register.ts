/** The register in use: the ten hazards of VTX-HAZ-004 and the ones a CSO added. Added ones are never edited or deleted. */
import { appendAudit } from "./audit.js";
import type { Queryable } from "./db.js";
import { GovernanceError } from "./errors.js";
import { HAZARDS, risk, type Hazard, type NewHazard } from "./hazards.js";
import type { StaffUser } from "./rbac.js";

export const listHazards = async (q: Queryable): Promise<Hazard[]> =>
  [...HAZARDS, ...(await q.query<{ hazard: Hazard }>("SELECT hazard FROM added_hazards ORDER BY length(hazard_id), hazard_id")).map((r) => r.hazard)];
export const findHazard = async (q: Queryable, id: string | null): Promise<Hazard | null> => (id && (await listHazards(q)).find((h) => h.id === id)) || null;

/** Call inside a transaction, for someone who may sign. */
export async function addHazard(q: Queryable, u: StaffUser, orgId: string, n: NewHazard): Promise<Hazard> {
  const situation = n.situation.trim(), controls = n.controls.trim();
  if (situation.length < 15) throw new GovernanceError(422, "HAZARD_NOT_COMPLETE", "Say what could go wrong and the harm to the patient, in at least 15 characters.");
  if (controls.length < 15) throw new GovernanceError(422, "HAZARD_NOT_COMPLETE", "Say what keeps the risk down, in at least 15 characters.");
  for (const x of [n.initial.severity, n.initial.likelihood, n.residual.severity, n.residual.likelihood]) if (!Number.isInteger(x) || x < 1 || x > 5) throw new GovernanceError(422, "HAZARD_NOT_COMPLETE", "Score severity and likelihood from 1 to 5.");
  const initial = risk(n.initial.severity, n.initial.likelihood), residual = risk(n.residual.severity, n.residual.likelihood);
  if (residual.score > initial.score) throw new GovernanceError(422, "HAZARD_NOT_COMPLETE", "The risk with the pathway cannot be higher than the risk without it.");
  await q.query("SELECT pg_advisory_xact_lock(860008)");
  const last = Math.max(...(await listHazards(q)).map((h) => Number(h.id.split("-").at(-1))));
  const hazard: Hazard = { id: `HAZ-VTX-${String(last + 1).padStart(3, "0")}`, situation, controls, initial, residual };
  await q.query("INSERT INTO added_hazards (hazard_id, hazard, added_by, added_at) VALUES ($1,$2::text::jsonb,$3::text::jsonb,$4)",
    [hazard.id, JSON.stringify(hazard), JSON.stringify({ name: u.name, registration: u.registration }), new Date().toISOString()]);
  await appendAudit(q, { type: "HAZARD_ADDED", priority: "HIGH", orgId, actor: u, subject: { hazardLogId: hazard.id }, detail: { ...hazard } });
  return hazard;
}
