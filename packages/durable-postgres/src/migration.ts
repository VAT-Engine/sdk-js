// Version 1 is installed in a single PostgreSQL transaction.
export const schemaVersion = 5;

export const migrationV1 = `
CREATE SCHEMA vat_durable;
CREATE TABLE vat_durable.schema_version (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  version integer NOT NULL CHECK (version > 0),
  generation uuid NOT NULL DEFAULT gen_random_uuid()
);
INSERT INTO vat_durable.schema_version (version) VALUES (1);

CREATE TABLE vat_durable.binding (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  base_url text COLLATE "C" NOT NULL CHECK (length(base_url) BETWEEN 1 AND 1024),
  context_id text COLLATE "C" NOT NULL CHECK (context_id ~ '^ctx_[0-9a-f]{64}$'),
  environment text COLLATE "C" NOT NULL CHECK (environment = 'production'),
  credential_ref text COLLATE "C" NOT NULL CHECK (credential_ref ~ '^ref:[a-zA-Z0-9][a-zA-Z0-9._/-]{0,123}$'),
  max_retained_jobs integer NOT NULL CHECK (max_retained_jobs > 0),
  UNIQUE (base_url, context_id, environment)
);

CREATE TABLE vat_durable.series (
  binding_id uuid NOT NULL REFERENCES vat_durable.binding (id),
  id uuid NOT NULL,
  source_profile_id bigint NOT NULL CHECK (source_profile_id > 0),
  external_order_id text COLLATE "C" NOT NULL CHECK (octet_length(external_order_id) BETWEEN 1 AND 160),
  external_line_id text COLLATE "C" NOT NULL CHECK (octet_length(external_line_id) BETWEEN 1 AND 160),
  external_event_id text COLLATE "C" NOT NULL CHECK (octet_length(external_event_id) <= 160),
  event_type text NOT NULL CHECK (event_type IN ('sale', 'refund', 'cancellation', 'credit_note', 'adjustment')),
  anchor_job_id uuid,
  family_id uuid NOT NULL,
  PRIMARY KEY (binding_id, id),
  UNIQUE (binding_id, source_profile_id, external_order_id, external_line_id, external_event_id),
  FOREIGN KEY (binding_id, family_id) REFERENCES vat_durable.series (binding_id, id),
  CHECK ((event_type = 'sale' AND external_event_id = '' AND anchor_job_id IS NULL AND family_id = id)
      OR (event_type <> 'sale' AND external_event_id <> '' AND anchor_job_id IS NOT NULL AND family_id <> id))
);

-- Mutable ordering state is separate from the immutable registration.
CREATE TABLE vat_durable.series_order (
  binding_id uuid NOT NULL,
  series_id uuid NOT NULL,
  dispatch_high_water bigint NOT NULL DEFAULT 0 CHECK (dispatch_high_water >= 0),
  PRIMARY KEY (binding_id, series_id),
  FOREIGN KEY (binding_id, series_id) REFERENCES vat_durable.series (binding_id, id)
);

CREATE TABLE vat_durable.job (
  binding_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  series_id uuid NOT NULL,
  revision bigint NOT NULL CHECK (revision > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  supply_kind text NOT NULL CHECK (supply_kind IN ('goods', 'imported_goods', 'service', 'tbe_service')),
  supply_date text COLLATE "C" NOT NULL CHECK (supply_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  envelope jsonb NOT NULL CHECK (jsonb_typeof(envelope) = 'object'),
  state text NOT NULL CHECK (state IN ('queued', 'waiting_dependency', 'needs_attention', 'delivered')),
  enqueued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (binding_id, id),
  UNIQUE (binding_id, series_id, revision),
  FOREIGN KEY (binding_id, series_id) REFERENCES vat_durable.series (binding_id, id)
);

ALTER TABLE vat_durable.series ADD CONSTRAINT anchored_sale_fk
  FOREIGN KEY (binding_id, anchor_job_id) REFERENCES vat_durable.job (binding_id, id);

CREATE TABLE vat_durable.receipt (
  binding_id uuid NOT NULL,
  job_id uuid NOT NULL,
  remote_id uuid NOT NULL,
  http_status smallint NOT NULL,
  result text NOT NULL,
  accepted_at timestamptz NOT NULL,
  PRIMARY KEY (binding_id, job_id),
  FOREIGN KEY (binding_id, job_id) REFERENCES vat_durable.job (binding_id, id),
  CHECK ((http_status = 200 AND result = 'duplicate') OR (http_status = 201 AND result = 'imported'))
);
`;

// Worker metadata is additive. Existing immutable envelopes and admission keys stay in place.
export const migrationV2 = `
ALTER TABLE vat_durable.job
  DROP CONSTRAINT job_state_check,
  ADD CHECK (state IN ('queued','waiting_dependency','leased','retry_scheduled','needs_attention',
    'delivered','outcome_unknown','quarantined')),
  ADD COLUMN lease_owner uuid,
  ADD COLUMN lease_until timestamptz,
  ADD COLUMN lease_epoch bigint NOT NULL DEFAULT 0 CHECK (lease_epoch >= 0),
  ADD COLUMN preflights integer NOT NULL DEFAULT 0 CHECK (preflights >= 0),
  ADD COLUMN preflight_epoch bigint NOT NULL DEFAULT 0 CHECK (preflight_epoch >= 0),
  ADD COLUMN permits integer NOT NULL DEFAULT 0 CHECK (permits >= 0),
  ADD COLUMN retry_ordinal integer NOT NULL DEFAULT 0 CHECK (retry_ordinal >= 0),
  ADD COLUMN next_due_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ADD COLUMN uncertain boolean NOT NULL DEFAULT false,
  ADD COLUMN first_permit_at timestamptz,
  ADD COLUMN continuation_id text CHECK (continuation_id ~ '^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$'),
  ADD COLUMN continuation_until timestamptz,
  ADD COLUMN worker_reason text CHECK (worker_reason IN ('binding_rejected','preflight_unavailable','rate_limited',
    'circuit_open','remote_rejected','receipt_unverifiable','dispatch_unknown','stopped','permit_unverifiable',
    'predecessor_pending','budget_exhausted','corrupt_record','unsupported_record')),
  ADD CHECK ((lease_owner IS NULL) = (lease_until IS NULL)),
  ADD CHECK ((state = 'leased') = (lease_owner IS NOT NULL)),
  ADD CHECK ((continuation_id IS NULL) = (continuation_until IS NULL));

CREATE INDEX job_due ON vat_durable.job (binding_id, next_due_at, enqueued_at, id)
  WHERE state IN ('queued','waiting_dependency','leased','retry_scheduled');

CREATE TABLE vat_durable.worker_configuration (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  execution jsonb CHECK (jsonb_typeof(execution) = 'object')
);
INSERT INTO vat_durable.worker_configuration DEFAULT VALUES;

CREATE TABLE vat_durable.dispatch_attempt (
  binding_id uuid NOT NULL,
  job_id uuid NOT NULL,
  generation uuid NOT NULL,
  lease_epoch bigint NOT NULL CHECK (lease_epoch > 0),
  id uuid NOT NULL UNIQUE,
  lease_owner uuid NOT NULL,
  request_digest text NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$'),
  granted_at timestamptz NOT NULL,
  send_until timestamptz NOT NULL CHECK (send_until > granted_at),
  outcome text NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending','unknown','accepted','rejected')),
  PRIMARY KEY (binding_id, job_id, generation, lease_epoch),
  FOREIGN KEY (binding_id, job_id) REFERENCES vat_durable.job (binding_id, id)
);
UPDATE vat_durable.schema_version SET version = 2 WHERE singleton AND version = 1;
`;

// A legacy receipt has no independent proof. Keep it intact and fail closed on use.
export const migrationV3 = `
ALTER TABLE vat_durable.dispatch_attempt
  ADD UNIQUE (binding_id, job_id, id);
ALTER TABLE vat_durable.receipt
  ADD COLUMN attempt_id uuid,
  ADD COLUMN integrity_version integer CHECK (integrity_version > 0),
  ADD COLUMN integrity_sha256 text CHECK (integrity_sha256 ~ '^[0-9a-f]{64}$'),
  ADD CHECK (num_nonnulls(attempt_id, integrity_version, integrity_sha256) IN (0, 3)),
  ADD FOREIGN KEY (binding_id, job_id, attempt_id)
    REFERENCES vat_durable.dispatch_attempt (binding_id, job_id, id);
UPDATE vat_durable.schema_version SET version = 3 WHERE singleton AND version = 2;
`;

// Only additive metadata. No update of admitted intent, frozen requests or existing receipts.
export const migrationV4 = `
ALTER TABLE vat_durable.schema_version ADD COLUMN recovery_id uuid;
ALTER TABLE vat_durable.job
  ADD COLUMN compacted_version integer CHECK (compacted_version > 0),
  ADD COLUMN compacted_sha256 text CHECK (compacted_sha256 ~ '^[0-9a-f]{64}$'),
  ADD COLUMN compacted_request_sha256 text CHECK (compacted_request_sha256 ~ '^[0-9a-f]{64}$'),
  ADD CHECK (num_nonnulls(compacted_version, compacted_sha256, compacted_request_sha256) IN (0, 3)),
  ADD COLUMN manual_only boolean NOT NULL DEFAULT false,
  ADD COLUMN manual_until timestamptz,
  ADD COLUMN manual_request_sha256 text CHECK (manual_request_sha256 ~ '^[0-9a-f]{64}$'),
  ADD CHECK (num_nonnulls(manual_until, manual_request_sha256) IN (0, 2)),
  ADD CHECK (manual_until IS NULL OR manual_only),
  ADD COLUMN restore_review boolean NOT NULL DEFAULT false;
CREATE INDEX job_restore_review ON vat_durable.job (binding_id, id) WHERE restore_review;
CREATE TABLE vat_durable.operator_action (
  id uuid PRIMARY KEY,
  actor_id uuid NOT NULL,
  evidence_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('retry','reconcile','quarantine','compact','begin_restore','review_restore','complete_restore')),
  binding_id uuid,
  job_id uuid,
  command_sha256 text NOT NULL CHECK (command_sha256 ~ '^[0-9a-f]{64}$'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((binding_id IS NULL) = (job_id IS NULL)),
  FOREIGN KEY (binding_id, job_id) REFERENCES vat_durable.job (binding_id, id)
);
UPDATE vat_durable.schema_version SET version = 4, generation = gen_random_uuid()
WHERE singleton AND version = 3;
`;

// Retain previously detected quarantine holds when upgrading from v4.
export const migrationV5 = `
CREATE TABLE vat_durable.admission_guard (
  binding_id uuid PRIMARY KEY REFERENCES vat_durable.binding (id),
  held boolean NOT NULL DEFAULT false
);
INSERT INTO vat_durable.admission_guard (binding_id, held)
SELECT b.id, EXISTS (SELECT FROM vat_durable.job j
  WHERE j.binding_id=b.id AND j.state='quarantined') FROM vat_durable.binding b;
ALTER TABLE vat_durable.operator_action
  DROP CONSTRAINT operator_action_kind_check,
  DROP CONSTRAINT operator_action_check,
  ADD CHECK (kind IN ('retry','reconcile','quarantine','compact','begin_restore','review_restore','complete_restore',
    'release_admission')),
  ADD CHECK (CASE WHEN kind='release_admission' THEN binding_id IS NOT NULL AND job_id IS NULL
    ELSE (binding_id IS NULL) = (job_id IS NULL) END);
UPDATE vat_durable.schema_version SET version = 5, generation = gen_random_uuid()
WHERE singleton AND version = 4;
`;
