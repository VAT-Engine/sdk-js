// Version 1 is installed in a single PostgreSQL transaction.
export const schemaVersion = 1;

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
