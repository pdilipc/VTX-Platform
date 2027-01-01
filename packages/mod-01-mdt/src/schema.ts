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
  `ALTER TABLE mdt_tasks ADD COLUMN IF NOT EXISTS preferred_id text REFERENCES mdt_members (member_id)`,
  `ALTER TABLE mdt_tasks ADD COLUMN IF NOT EXISTS alert_id text`,
  `CREATE TABLE IF NOT EXISTS mdt_escalation_plans (
    plan_id      text PRIMARY KEY,
    org_id       text NOT NULL,
    patient_ref  text NOT NULL,
    episode_ref  text NOT NULL,
    rule_id      text NOT NULL,
    version      integer NOT NULL,
    status       text NOT NULL CHECK (status IN ('ACTIVE','SUPERSEDED')),
    plan         jsonb NOT NULL,
    rule_version text NOT NULL,
    composition_uid text NOT NULL,
    UNIQUE (org_id, episode_ref, rule_id, version)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS mdt_one_active_plan ON mdt_escalation_plans (org_id, episode_ref, rule_id) WHERE status = 'ACTIVE'`,
  `CREATE OR REPLACE FUNCTION mdt_guard_plan() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'UPDATE' AND OLD.status = 'ACTIVE' AND NEW.status = 'SUPERSEDED'
       AND to_jsonb(NEW) - 'status' = to_jsonb(OLD) - 'status' THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'an escalation plan cannot be edited or deleted: save a new version';
  END $$`,
  `CREATE OR REPLACE TRIGGER mdt_guard_plan BEFORE UPDATE OR DELETE ON mdt_escalation_plans FOR EACH ROW EXECUTE FUNCTION mdt_guard_plan()`,
  `CREATE TABLE IF NOT EXISTS mdt_alerts (
    alert_id     text PRIMARY KEY,
    org_id       text NOT NULL,
    patient_ref  text NOT NULL,
    episode_ref  text NOT NULL,
    rule_id      text NOT NULL,
    tier         text NOT NULL CHECK (tier IN ('RED_ALERT','AMBER_ALERT','QUALITY_HOLD')),
    evaluation   jsonb NOT NULL,
    plan_version integer,
    contacts     jsonb NOT NULL CHECK (jsonb_array_length(contacts) > 0),
    step         integer NOT NULL,
    step_due_at  timestamptz NOT NULL,
    raised_at    timestamptz NOT NULL,
    task_id      text NOT NULL REFERENCES mdt_tasks (task_id),
    repeats      integer NOT NULL DEFAULT 0,
    latest       jsonb
  )`,
  `ALTER TABLE mdt_tasks ADD COLUMN IF NOT EXISTS case_id text`,
  `ALTER TABLE mdt_tasks ADD COLUMN IF NOT EXISTS loop_step text`,
  // The care loop: one row for each step, in order. Two people cannot both do step n.
  `CREATE TABLE IF NOT EXISTS mdt_loop_events (
    org_id      text NOT NULL,
    patient_ref text NOT NULL,
    episode_ref text NOT NULL,
    n           integer NOT NULL CHECK (n >= 0),
    event       jsonb NOT NULL,
    done_by     jsonb NOT NULL,
    at_utc      timestamptz NOT NULL,
    PRIMARY KEY (org_id, patient_ref, episode_ref, n)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS mdt_one_loop_task ON mdt_tasks (org_id, patient_ref, episode_ref) WHERE loop_step IS NOT NULL AND status NOT IN ('DONE','CANCELLED')`,
  `CREATE TABLE IF NOT EXISTS mdt_loop_messages (
    seq         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    org_id      text NOT NULL,
    patient_ref text NOT NULL,
    episode_ref text NOT NULL,
    station     text,
    sender      jsonb NOT NULL,
    to_member   text REFERENCES mdt_members (member_id),
    body        text NOT NULL CHECK (length(trim(body)) > 0),
    at_utc      timestamptz NOT NULL
  )`,
  // The rehab decision that follows an alert: one row for each step.
  `CREATE TABLE IF NOT EXISTS mdt_rehab_events (
    org_id      text NOT NULL,
    patient_ref text NOT NULL,
    episode_ref text NOT NULL,
    n           integer NOT NULL CHECK (n >= 0),
    event       jsonb NOT NULL,
    done_by     jsonb NOT NULL,
    at_utc      timestamptz NOT NULL,
    PRIMARY KEY (org_id, patient_ref, episode_ref, n)
  )`,
  // Pathway MDT meetings. An agenda item is its steps: listed, questions, input, outcome.
  `CREATE TABLE IF NOT EXISTS mdt_meetings (
    org_id     text NOT NULL,
    meeting_id text PRIMARY KEY,
    pathway    text NOT NULL,
    starts_at  timestamptz NOT NULL,
    ends_at    timestamptz NOT NULL,
    closes_at  timestamptz NOT NULL,
    place      text NOT NULL,
    chair_id   text NOT NULL REFERENCES mdt_members (member_id),
    attending  jsonb NOT NULL,
    UNIQUE (org_id, pathway, starts_at),
    CHECK (closes_at <= starts_at AND starts_at < ends_at)
  )`,
  `CREATE TABLE IF NOT EXISTS mdt_meeting_events (
    seq         bigserial PRIMARY KEY,
    org_id      text NOT NULL,
    item_id     text NOT NULL,
    n           integer NOT NULL CHECK (n >= 0),
    meeting_id  text NOT NULL REFERENCES mdt_meetings (meeting_id),
    patient_ref text NOT NULL,
    event       jsonb NOT NULL,
    done_by     jsonb NOT NULL,
    at_utc      timestamptz NOT NULL,
    UNIQUE (org_id, item_id, n)
  )`,
  // The chair records one outcome.
  `CREATE UNIQUE INDEX IF NOT EXISTS mdt_one_outcome ON mdt_meeting_events (org_id, item_id) WHERE event->>'kind' = 'OUTCOME'`,
  // What may send data to VTX: settings, sample trials, the safety officer's answer, stock counts.
  `CREATE TABLE IF NOT EXISTS mdt_connection_events (
    org_id        text NOT NULL,
    connection_id text NOT NULL,
    n             integer NOT NULL CHECK (n >= 0),
    event         jsonb NOT NULL,
    done_by       jsonb NOT NULL,
    at_utc        timestamptz NOT NULL,
    PRIMARY KEY (org_id, connection_id, n)
  )`,
  // A stay on a monitoring ward: admitted, stepped down by the ward lead, accepted back by the pathway.
  `CREATE TABLE IF NOT EXISTS mdt_ward_events (
    org_id      text NOT NULL,
    patient_ref text NOT NULL,
    stay_ref    text NOT NULL,
    n           integer NOT NULL CHECK (n >= 0),
    event       jsonb NOT NULL,
    done_by     jsonb NOT NULL,
    at_utc      timestamptz NOT NULL,
    PRIMARY KEY (org_id, patient_ref, stay_ref, n)
  )`,
  // What the ward lead and the nurses write during a stay: the plan, daily reviews and checks.
  `CREATE TABLE IF NOT EXISTS mdt_ward_notes (
    org_id      text NOT NULL,
    patient_ref text NOT NULL,
    stay_ref    text NOT NULL,
    n           integer NOT NULL CHECK (n >= 0),
    event       jsonb NOT NULL,
    done_by     jsonb NOT NULL,
    at_utc      timestamptz NOT NULL,
    PRIMARY KEY (org_id, patient_ref, stay_ref, n)
  )`,
  // A booking holds a person, a place and equipment for a time. Booked, moved, then done or cancelled.
  `CREATE TABLE IF NOT EXISTS mdt_booking_events (
    org_id      text NOT NULL,
    booking_id  text NOT NULL,
    n           integer NOT NULL CHECK (n >= 0),
    patient_ref text NOT NULL,
    event       jsonb NOT NULL,
    done_by     jsonb NOT NULL,
    at_utc      timestamptz NOT NULL,
    PRIMARY KEY (org_id, booking_id, n)
  )`,
  // Where a patient is in the 12-week cycle. The highest n is current.
  `CREATE TABLE IF NOT EXISTS mdt_cycle_stages (
    org_id      text NOT NULL,
    patient_ref text NOT NULL,
    pathway     text NOT NULL,
    n           integer NOT NULL CHECK (n > 0),
    stage       text NOT NULL CHECK (stage IN ('TRIAGE','BASELINE','GOALS','ACTIVE','MID_POINT','STEP_DOWN')),
    started_on  timestamptz,
    note        text NOT NULL CHECK (length(trim(note)) > 0),
    done_by     jsonb NOT NULL,
    at_utc      timestamptz NOT NULL,
    PRIMARY KEY (org_id, patient_ref, pathway, n)
  )`,
  `CREATE TABLE IF NOT EXISTS mdt_cases (
    case_id      text PRIMARY KEY,
    org_id       text NOT NULL,
    patient_ref  text NOT NULL,
    episode_ref  text NOT NULL,
    question     text NOT NULL,
    added_by     jsonb NOT NULL,
    added_at     timestamptz NOT NULL,
    listed_lock  timestamptz,
    withdrawn_at timestamptz,
    withdrawn_by jsonb,
    withdraw_reason text,
    CHECK (listed_lock IS NULL OR withdrawn_at IS NULL),
    CHECK (withdrawn_at IS NULL OR (withdrawn_by IS NOT NULL AND length(trim(withdraw_reason)) > 0))
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS mdt_one_waiting_case ON mdt_cases (org_id, episode_ref) WHERE listed_lock IS NULL AND withdrawn_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS mdt_results (
    seq          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    result_id    text NOT NULL UNIQUE,
    org_id       text NOT NULL,
    patient_ref  text NOT NULL,
    episode_ref  text NOT NULL,
    code         text NOT NULL,
    value        double precision,
    quality      text NOT NULL,
    taken_on     text NOT NULL,
    correction   boolean NOT NULL,
    recorded_by  jsonb NOT NULL,
    recorded_at  timestamptz NOT NULL,
    composition_uid text NOT NULL,
    CHECK (quality <> 'USABLE' OR value IS NOT NULL)
  )`,
  `CREATE INDEX IF NOT EXISTS mdt_results_by_episode ON mdt_results (org_id, episode_ref)`,
  `CREATE TABLE IF NOT EXISTS mdt_lists (
    org_id    text NOT NULL,
    lock_at   timestamptz NOT NULL,
    locked_at timestamptz NOT NULL,
    PRIMARY KEY (org_id, lock_at),
    CHECK (locked_at >= lock_at)
  )`,
  `CREATE TABLE IF NOT EXISTS mdt_list_entries (
    org_id      text NOT NULL,
    lock_at     timestamptz NOT NULL,
    case_id     text NOT NULL REFERENCES mdt_cases (case_id),
    patient_ref text NOT NULL,
    episode_ref text NOT NULL,
    question    text NOT NULL,
    outcome     text NOT NULL CHECK (outcome IN ('LISTED','HELD')),
    missing     jsonb NOT NULL,
    results     jsonb NOT NULL,
    PRIMARY KEY (org_id, lock_at, case_id),
    FOREIGN KEY (org_id, lock_at) REFERENCES mdt_lists (org_id, lock_at),
    CHECK ((outcome = 'LISTED') = (jsonb_array_length(missing) = 0))
  )`,
  `CREATE OR REPLACE FUNCTION mdt_keep() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN RAISE EXCEPTION '% is kept as it was recorded', TG_TABLE_NAME; END $$`,
  // The newest assessment is the current one. Results, answers, recommendations and decisions are only added.
  `CREATE TABLE IF NOT EXISTS mdt_assessments (
    seq           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    assessment_id text NOT NULL UNIQUE,
    org_id        text NOT NULL,
    patient_ref   text NOT NULL,
    episode_ref   text NOT NULL,
    answers       jsonb NOT NULL,
    recorded_by   jsonb NOT NULL,
    recorded_at   timestamptz NOT NULL,
    composition_uid text NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS mdt_assessments_by_episode ON mdt_assessments (org_id, episode_ref)`,
  `CREATE TABLE IF NOT EXISTS mdt_advice (
    seq       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    advice_id text NOT NULL UNIQUE,
    case_id   text NOT NULL REFERENCES mdt_cases (case_id),
    input_key text NOT NULL,
    rule_key  text NOT NULL,
    advice    jsonb NOT NULL,
    at_utc    timestamptz NOT NULL,
    UNIQUE (case_id, input_key, rule_key)
  )`,
  `CREATE TABLE IF NOT EXISTS mdt_decisions (
    decision_id text PRIMARY KEY,
    case_id     text NOT NULL REFERENCES mdt_cases (case_id),
    version     integer NOT NULL,
    track       integer CHECK (track BETWEEN 1 AND 4),
    agreed      boolean NOT NULL,
    rationale   text,
    recommended jsonb,
    decided_by  jsonb NOT NULL,
    decided_at  timestamptz NOT NULL,
    composition_uid text NOT NULL,
    UNIQUE (case_id, version),
    CHECK ((agreed AND version = 1) OR length(trim(coalesce(rationale, ''))) > 0)
  )`,
  // Each save of a patient's details is a new version. The highest one is current.
  `CREATE TABLE IF NOT EXISTS mdt_patients (
    org_id      text NOT NULL,
    patient_ref text NOT NULL,
    version     integer NOT NULL CHECK (version > 0),
    card        jsonb NOT NULL,
    saved_by    jsonb NOT NULL,
    saved_at    timestamptz NOT NULL,
    PRIMARY KEY (org_id, patient_ref, version)
  )`,
  // What other systems hold about a patient. Stands in for the openEHR record until it is connected.
  `CREATE TABLE IF NOT EXISTS mdt_patient_records (
    org_id      text NOT NULL,
    patient_ref text NOT NULL,
    version     integer NOT NULL CHECK (version > 0),
    record      jsonb NOT NULL,
    saved_by    jsonb NOT NULL,
    saved_at    timestamptz NOT NULL,
    PRIMARY KEY (org_id, patient_ref, version)
  )`,
  // An episode ends once, with an outcome, and only when nobody still has work on it.
  `CREATE TABLE IF NOT EXISTS mdt_episode_ends (
    org_id      text NOT NULL,
    patient_ref text NOT NULL,
    episode_ref text NOT NULL,
    outcome     text NOT NULL CHECK (length(trim(outcome)) > 0),
    ended_by    jsonb NOT NULL,
    ended_at    timestamptz NOT NULL,
    PRIMARY KEY (org_id, patient_ref, episode_ref)
  )`,
  `CREATE INDEX IF NOT EXISTS audit_by_patient ON audit_log ((entry->'subject'->>'patientRef'))`,
  ...["mdt_patients", "mdt_patient_records", "mdt_episode_ends", "mdt_loop_events", "mdt_loop_messages", "mdt_rehab_events", "mdt_ward_events", "mdt_meetings", "mdt_meeting_events", "mdt_connection_events", "mdt_ward_notes", "mdt_booking_events", "mdt_cycle_stages", "mdt_results", "mdt_lists", "mdt_list_entries", "mdt_assessments", "mdt_advice", "mdt_decisions"].map((t) => `CREATE OR REPLACE TRIGGER ${t}_keep BEFORE UPDATE OR DELETE ON ${t} FOR EACH ROW EXECUTE FUNCTION mdt_keep()`),
  `CREATE OR REPLACE FUNCTION mdt_guard_case() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'UPDATE' AND OLD.listed_lock IS NULL AND OLD.withdrawn_at IS NULL
       AND to_jsonb(NEW) - '{listed_lock,withdrawn_at,withdrawn_by,withdraw_reason}'::text[] = to_jsonb(OLD) - '{listed_lock,withdrawn_at,withdrawn_by,withdraw_reason}'::text[] THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'a listed or withdrawn MDT case cannot change, and a case cannot be deleted';
  END $$`,
  `CREATE OR REPLACE TRIGGER mdt_guard_case BEFORE UPDATE OR DELETE ON mdt_cases FOR EACH ROW EXECUTE FUNCTION mdt_guard_case()`,
  `CREATE OR REPLACE FUNCTION mdt_guard_task() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'tasks are kept: cancel them with a reason instead'; END IF;
    IF OLD.status IN ('DONE','CANCELLED') THEN RAISE EXCEPTION 'task % is closed and cannot change', OLD.task_id; END IF;
    IF (NEW.org_id, NEW.patient_ref, NEW.episode_ref, NEW.role, NEW.pathway, NEW.created_by, NEW.created_at, NEW.alert_id, NEW.case_id, NEW.loop_step)
       IS DISTINCT FROM (OLD.org_id, OLD.patient_ref, OLD.episode_ref, OLD.role, OLD.pathway, OLD.created_by, OLD.created_at, OLD.alert_id, OLD.case_id, OLD.loop_step) THEN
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
