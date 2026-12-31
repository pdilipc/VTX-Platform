/**
 * MOD-01 tables. One statement per entry, so both database drivers can run them.
 * The database refuses the mistakes that matter most: work accepted by nobody,
 * finished without evidence, or changed after it is closed.
 */
import type { Db } from "@vtx/governance";

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS mdt_members (
    member_id    text PRIMARY KEY,
    org_id       text NOT NULL,
    user_id      text,
    name         text NOT NULL,
    roles        jsonb NOT NULL CHECK (jsonb_array_length(roles) > 0),
    pathways     jsonb NOT NULL CHECK (jsonb_array_length(pathways) > 0),
    regulator    text,
    reg_number   text,
    reg_check    jsonb,
    active       boolean NOT NULL DEFAULT true,
    on_duty_until timestamptz,
    CHECK ((regulator IS NULL) = (reg_number IS NULL))
  )`,
  // A member who has left keeps their number: re-activate them instead of adding them twice.
  `CREATE UNIQUE INDEX IF NOT EXISTS mdt_one_registration ON mdt_members (org_id, regulator, reg_number)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS mdt_one_sign_in ON mdt_members (org_id, user_id)`,
  `CREATE TABLE IF NOT EXISTS mdt_tasks (
    task_id        text PRIMARY KEY,
    org_id         text NOT NULL,
    patient_ref    text NOT NULL,
    episode_ref    text NOT NULL,
    title          text NOT NULL,
    role           text NOT NULL,
    pathway        text NOT NULL,
    priority       text NOT NULL CHECK (priority IN ('URGENT','ROUTINE')),
    due_at         timestamptz NOT NULL,
    status         text NOT NULL CHECK (status IN ('NO_COVER','OFFERED','ACCEPTED','DONE','CANCELLED')),
    owner_id       text REFERENCES mdt_members (member_id),
    routing_reason text NOT NULL,
    handed_back_by jsonb NOT NULL DEFAULT '[]',
    notes          jsonb NOT NULL DEFAULT '[]',
    created_by     jsonb NOT NULL,
    created_at     timestamptz NOT NULL,
    assigned_at    timestamptz,
    accepted_at    timestamptz,
    closed_at      timestamptz,
    closed_by      jsonb,
    closing_note   text,
    CHECK (status NOT IN ('OFFERED','ACCEPTED','DONE') OR owner_id IS NOT NULL),
    CHECK (status <> 'NO_COVER' OR owner_id IS NULL),
    CHECK (status NOT IN ('DONE','CANCELLED') OR (closed_at IS NOT NULL AND closed_by IS NOT NULL AND length(trim(closing_note)) > 0))
  )`,
  `CREATE INDEX IF NOT EXISTS mdt_open_tasks ON mdt_tasks (org_id, role) WHERE status NOT IN ('DONE','CANCELLED')`,
  `CREATE OR REPLACE FUNCTION mdt_guard_task() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'tasks are kept: cancel them with a reason instead'; END IF;
    IF OLD.status IN ('DONE','CANCELLED') THEN RAISE EXCEPTION 'task % is closed and cannot change', OLD.task_id; END IF;
    IF (NEW.org_id, NEW.patient_ref, NEW.episode_ref, NEW.role, NEW.pathway, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM (OLD.org_id, OLD.patient_ref, OLD.episode_ref, OLD.role, OLD.pathway, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'the patient, episode, role and author of a task cannot change';
    END IF;
    IF jsonb_array_length(NEW.notes) < jsonb_array_length(OLD.notes) THEN RAISE EXCEPTION 'task notes cannot be removed'; END IF;
    IF NEW.status = 'DONE' AND OLD.status <> 'ACCEPTED' THEN RAISE EXCEPTION 'a task must be accepted before it is done'; END IF;
    RETURN NEW;
  END $$`,
  `CREATE OR REPLACE TRIGGER mdt_guard_task BEFORE UPDATE OR DELETE ON mdt_tasks FOR EACH ROW EXECUTE FUNCTION mdt_guard_task()`,
];

export const createMdtTables = (db: Db) => db.tx(async (q) => {
  await q.query("SELECT pg_advisory_xact_lock(860003)");
  for (const s of STATEMENTS) await q.query(s);
});
