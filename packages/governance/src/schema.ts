/**
 * Governance tables. The database itself enforces the rules that matter most,
 * so a bug or a direct SQL session cannot bypass them:
 *  - audit, sign-off evidence and review feedback are append-only
 *  - a submitted, live or superseded rule version cannot be edited (US-08, FR-21)
 *  - a version goes live only with an approval over its exact hash, signed by a non-contributor (FR-23, FR-26)
 *  - one live version per rule
 */
export const SCHEMA = /* sql */ `
CREATE TABLE IF NOT EXISTS rule_versions (
  rule_id            text NOT NULL,
  semantic_version   text NOT NULL,
  owner_org          text NOT NULL,
  status             text NOT NULL CHECK (status IN ('DRAFT','VERIFIED','PENDING_CSO_REVIEW','APPROVED_ACTIVE','SUPERSEDED')),
  authored_by        jsonb NOT NULL,
  authored_at        text NOT NULL,
  change_summary     text NOT NULL,
  contributors       jsonb NOT NULL,
  guardrail_envelope jsonb,
  jdm_graph          jsonb NOT NULL,
  jdm_sha256         text NOT NULL,
  verification       jsonb,
  hazard_log_id      text,
  safety_rationale   text,
  submitted_at       text,
  cso_approval       jsonb,
  PRIMARY KEY (rule_id, semantic_version)
);
-- Everything in a written pathway besides its rules. Empty for the rules from Verada's own documents.
ALTER TABLE rule_versions ADD COLUMN IF NOT EXISTS pathway_content jsonb;
ALTER TABLE rule_versions ADD COLUMN IF NOT EXISTS pathway_sha256 text;
CREATE UNIQUE INDEX IF NOT EXISTS one_live_version_per_rule ON rule_versions (rule_id) WHERE status = 'APPROVED_ACTIVE';

CREATE OR REPLACE FUNCTION guard_rule_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status NOT IN ('DRAFT','VERIFIED') THEN
      RAISE EXCEPTION 'rule version % v% is % and cannot be deleted', OLD.rule_id, OLD.semantic_version, OLD.status;
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.rule_id <> OLD.rule_id OR NEW.semantic_version <> OLD.semantic_version OR NEW.owner_org <> OLD.owner_org THEN
      RAISE EXCEPTION 'rule identity cannot change';
    END IF;
    IF OLD.status NOT IN ('DRAFT','VERIFIED') AND
       (NEW.jdm_graph, NEW.jdm_sha256, NEW.authored_by, NEW.authored_at, NEW.change_summary, NEW.contributors, NEW.pathway_content, NEW.pathway_sha256)
         IS DISTINCT FROM (OLD.jdm_graph, OLD.jdm_sha256, OLD.authored_by, OLD.authored_at, OLD.change_summary, OLD.contributors, OLD.pathway_content, OLD.pathway_sha256) THEN
      RAISE EXCEPTION 'rule version % v% is % and cannot be edited', OLD.rule_id, OLD.semantic_version, OLD.status;
    END IF;
    IF OLD.status NOT IN ('DRAFT','VERIFIED') AND
       (NEW.guardrail_envelope, NEW.verification, NEW.safety_rationale)
         IS DISTINCT FROM (OLD.guardrail_envelope, OLD.verification, OLD.safety_rationale) THEN
      RAISE EXCEPTION 'rule version % v% is % and its evidence cannot be edited', OLD.rule_id, OLD.semantic_version, OLD.status;
    END IF;
    -- The CSO links the hazard during the review. Once the version is signed it is fixed.
    IF OLD.status IN ('APPROVED_ACTIVE','SUPERSEDED') AND NEW.hazard_log_id IS DISTINCT FROM OLD.hazard_log_id THEN
      RAISE EXCEPTION 'rule version % v% is % and its hazard cannot change', OLD.rule_id, OLD.semantic_version, OLD.status;
    END IF;
    IF OLD.cso_approval IS NOT NULL AND NEW.cso_approval IS DISTINCT FROM OLD.cso_approval THEN
      RAISE EXCEPTION 'a CSO approval cannot be changed';
    END IF;
    IF NEW.status <> OLD.status AND (OLD.status, NEW.status) NOT IN (
      ('DRAFT','VERIFIED'), ('VERIFIED','DRAFT'), ('VERIFIED','PENDING_CSO_REVIEW'),
      ('PENDING_CSO_REVIEW','APPROVED_ACTIVE'), ('PENDING_CSO_REVIEW','DRAFT'),
      ('APPROVED_ACTIVE','SUPERSEDED'), ('SUPERSEDED','APPROVED_ACTIVE')) THEN
      RAISE EXCEPTION 'status change % to % is not allowed', OLD.status, NEW.status;
    END IF;
  END IF;
  IF NEW.status = 'APPROVED_ACTIVE' THEN
    IF NEW.cso_approval IS NULL OR NEW.cso_approval->>'jdmGraphSha256' IS DISTINCT FROM NEW.jdm_sha256
       OR NEW.cso_approval->>'pathwaySha256' IS DISTINCT FROM NEW.pathway_sha256 THEN
      RAISE EXCEPTION 'a live rule needs a CSO approval over its exact hash';
    END IF;
    IF NEW.contributors ? (NEW.cso_approval->>'registration') THEN
      RAISE EXCEPTION 'self-approval is not allowed';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER guard_rule_version BEFORE INSERT OR UPDATE OR DELETE ON rule_versions
  FOR EACH ROW EXECUTE FUNCTION guard_rule_version();

CREATE TABLE IF NOT EXISTS audit_log (
  seq       bigint PRIMARY KEY,
  event_id  text NOT NULL UNIQUE,
  entry     jsonb NOT NULL,
  prev_hash text NOT NULL,
  hash      text NOT NULL
);
CREATE TABLE IF NOT EXISTS sign_off_evidence (
  rule_id          text NOT NULL,
  semantic_version text NOT NULL,
  evidence         jsonb NOT NULL,
  PRIMARY KEY (rule_id, semantic_version)
);
CREATE TABLE IF NOT EXISTS review_feedback (
  id               text PRIMARY KEY,
  rule_id          text NOT NULL,
  semantic_version text NOT NULL,
  notes            text NOT NULL,
  returned_by      jsonb NOT NULL,
  returned_at      text NOT NULL,
  jdm_sha256       text NOT NULL
);
CREATE TABLE IF NOT EXISTS added_hazards (
  hazard_id text PRIMARY KEY,
  hazard    jsonb NOT NULL,
  added_by  jsonb NOT NULL,
  added_at  text NOT NULL
);
CREATE OR REPLACE FUNCTION append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE OR REPLACE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION append_only();
CREATE OR REPLACE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON sign_off_evidence FOR EACH STATEMENT EXECUTE FUNCTION append_only();
CREATE OR REPLACE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON review_feedback FOR EACH STATEMENT EXECUTE FUNCTION append_only();
CREATE OR REPLACE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON added_hazards FOR EACH STATEMENT EXECUTE FUNCTION append_only();

CREATE TABLE IF NOT EXISTS webauthn_credentials (
  credential_id text PRIMARY KEY,
  user_id       text NOT NULL,
  public_key    text NOT NULL,
  counter       bigint NOT NULL,
  transports    jsonb NOT NULL,
  backed_up     boolean NOT NULL,
  enrolled_at   text NOT NULL,
  approved_by   text NOT NULL,
  revoked_at    text
);
CREATE TABLE IF NOT EXISTS enrolment_codes (
  code_sha256 text PRIMARY KEY,
  user_id     text NOT NULL,
  issued_by   text NOT NULL,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
CREATE TABLE IF NOT EXISTS webauthn_challenges (
  id         text PRIMARY KEY,
  kind       text NOT NULL CHECK (kind IN ('ENROL','SIGN_OFF','ROLLBACK')),
  user_id    text NOT NULL,
  session_id text NOT NULL,
  challenge  text NOT NULL,
  payload    jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz
);
-- Databases created before rollback existed have the narrower check.
ALTER TABLE webauthn_challenges DROP CONSTRAINT IF EXISTS webauthn_challenges_kind_check;
ALTER TABLE webauthn_challenges ADD CONSTRAINT webauthn_challenges_kind_check CHECK (kind IN ('ENROL','SIGN_OFF','ROLLBACK'));

CREATE TABLE IF NOT EXISTS rollback_log (
  id        text PRIMARY KEY,
  rule_id   text NOT NULL,
  evidence  jsonb NOT NULL,
  at_utc    text NOT NULL
);
CREATE OR REPLACE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON rollback_log FOR EACH STATEMENT EXECUTE FUNCTION append_only();

-- One row per patient decision, written before the electronic record is called, so an outage there loses nothing.
CREATE TABLE IF NOT EXISTS rule_decisions (
  seq              bigserial PRIMARY KEY,
  decision_id      text NOT NULL UNIQUE,
  org_id           text NOT NULL,
  patient_ref      text NOT NULL,
  rule_id          text NOT NULL,
  semantic_version text NOT NULL,
  jdm_sha256       text NOT NULL,
  content          jsonb NOT NULL,
  at_utc           text NOT NULL
);
CREATE OR REPLACE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON rule_decisions FOR EACH STATEMENT EXECUTE FUNCTION append_only();
CREATE TABLE IF NOT EXISTS decision_records (
  decision_id     text PRIMARY KEY REFERENCES rule_decisions (decision_id),
  composition_uid text NOT NULL,
  recorded_at     text NOT NULL
);
CREATE OR REPLACE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON decision_records FOR EACH STATEMENT EXECUTE FUNCTION append_only();
`;
