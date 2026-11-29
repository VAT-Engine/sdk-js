import { DurableError, verifyStoredJob } from "@vat-engine/durable/storage";
import type {
  BindingEnrollment, DurableOperations, DurableStorage, DurableWorkerStorage, PreparedIntent, StoredJob, TrustedBinding,
} from "@vat-engine/durable/storage";
import { migrationV1, migrationV2, migrationV3, migrationV4, migrationV5, schemaVersion } from "./migration.js";
import { admissionHeld } from "./admission-guard.js";
import { operations } from "./operations.js";
import { receiptTimestampFormat, workerCommands } from "./worker-commands.js";

/** A checked-out transaction client. Compatible with node-postgres without owning a driver. */
export interface PostgresClient {
  query(sql: string, parameters?: unknown[]): Promise<{ rows: unknown[]; command?: string }>;
}

export interface PostgresPool {
  connect(): Promise<PostgresClient & { release(destroy?: boolean): void }>;
}

export interface PostgresDurableStorage extends DurableStorage, DurableWorkerStorage {
  readonly operations: DurableOperations;
  /** Explicit, transactional installation. Run with the application's migration role. */
  migrate(): Promise<void>;
  /** Use a READ COMMITTED transaction with positive lock and statement timeouts up to 5s and 15s. */
  inTransaction(client: PostgresClient): DurableStorage;
}

interface Series {
  id: string;
  eventType: string;
  saleJobId: string | null;
  familyId: string;
}

const lockTimeoutMs = 5_000;
const statementTimeoutMs = 15_000;

const bindingColumns = `id, base_url AS "baseUrl", context_id AS "contextId", environment,
  credential_ref AS "credentialRef", max_retained_jobs AS "maxRetainedJobs"`;

const jobSelect = `SELECT j.id AS "jobId", j.state, j.envelope,
  jsonb_build_object('sourceProfileId', s.source_profile_id::text, 'externalOrderId', s.external_order_id,
    'externalLineId', s.external_line_id, 'externalEventId', nullif(s.external_event_id, ''),
    'revision', j.revision::text, 'eventType', s.event_type, 'saleJobId', s.anchor_job_id) AS identity,
  jsonb_build_object('currency', j.currency, 'supplyKind', j.supply_kind, 'supplyDate', j.supply_date) AS facts,
  CASE WHEN r.job_id IS NOT NULL THEN jsonb_build_object('id', r.remote_id, 'httpStatus', r.http_status,
    'result', r.result, 'sourceProfileId', s.source_profile_id::text, 'revision', j.revision::text,
    'eventType', s.event_type, 'supplyDate', j.supply_date,
    'acceptedAt', to_char(r.accepted_at AT TIME ZONE 'UTC', '${receiptTimestampFormat}')) END AS receipt,
  CASE WHEN r.integrity_version IS NOT NULL THEN jsonb_build_object(
    'version', r.integrity_version, 'sha256', r.integrity_sha256, 'attempt',
    CASE WHEN accepted.id IS NOT NULL THEN jsonb_build_object('id', accepted.id, 'generation', accepted.generation,
      'epoch', accepted.lease_epoch::text, 'requestSha256', accepted.request_digest) END) END AS "receiptIntegrity"
  , CASE WHEN j.compacted_version IS NOT NULL THEN jsonb_build_object('version', j.compacted_version,
    'sha256', j.compacted_sha256, 'requestSha256', j.compacted_request_sha256) END AS "compactedIntegrity"
  FROM vat_durable.job j
  JOIN vat_durable.series s ON (s.binding_id, s.id) = (j.binding_id, j.series_id)
  LEFT JOIN vat_durable.receipt r ON (r.binding_id, r.job_id) = (j.binding_id, j.id)
  LEFT JOIN vat_durable.dispatch_attempt accepted
    ON (accepted.binding_id, accepted.job_id, accepted.id) = (r.binding_id, r.job_id, r.attempt_id)
    AND accepted.outcome = 'accepted'`;

async function one<Row>(client: PostgresClient, sql: string, parameters?: unknown[]): Promise<Row | null> {
  return (await client.query(sql, parameters)).rows[0] as Row | undefined ?? null;
}

async function assertPrimary(client: PostgresClient): Promise<void> {
  const settings = await one<{ supported: boolean }>(client, `SELECT
    NOT pg_is_in_recovery() AND current_setting('transaction_read_only') = 'off'
    AND current_setting('transaction_isolation') = 'read committed'
    AND current_setting('synchronous_commit') = 'on'
    AND current_setting('fsync') = 'on'
    AND current_setting('full_page_writes') = 'on'
    AND current_setting('server_encoding') = 'UTF8' AND current_setting('client_encoding') = 'UTF8'
    AND current_setting('server_version_num')::integer BETWEEN 180000 AND 189999 AS supported`);
  if (!settings?.supported) throw new DurableError("unsupported_storage");
}

async function assertTransactionTimeouts(client: PostgresClient): Promise<void> {
  const settings = await one<{ supported: boolean }>(client, `SELECT
    (SELECT setting::integer FROM pg_catalog.pg_settings WHERE name = 'lock_timeout' AND unit = 'ms')
      BETWEEN 1 AND $1
    AND (SELECT setting::integer FROM pg_catalog.pg_settings WHERE name = 'statement_timeout' AND unit = 'ms')
      BETWEEN 1 AND $2 AS supported`, [lockTimeoutMs, statementTimeoutMs]);
  if (!settings?.supported) throw new DurableError("unsupported_storage");
}

async function assertSchema(client: PostgresClient): Promise<void> {
  const table = await one<{ exists: boolean }>(client,
    "SELECT to_regclass('vat_durable.schema_version') IS NOT NULL AS exists");
  if (!table?.exists) throw new DurableError("unsupported_storage");
  const stored = await one<{ version: number }>(client, "SELECT version FROM vat_durable.schema_version WHERE singleton FOR SHARE");
  if (stored?.version !== schemaVersion) throw new DurableError("unsupported_storage");
}

async function enroll(client: PostgresClient, input: BindingEnrollment): Promise<TrustedBinding> {
  const enrolled = await one<{ id: string }>(client, `INSERT INTO vat_durable.binding
    (base_url, context_id, environment, credential_ref, max_retained_jobs)
    VALUES ($1,$2,$3,$4,$5) ON CONFLICT (base_url, context_id, environment) DO NOTHING RETURNING id`,
  [input.baseUrl, input.contextId, input.environment, input.credentialRef, input.maxRetainedJobs]);
  const binding = await one<TrustedBinding>(client, `SELECT ${bindingColumns} FROM vat_durable.binding
    WHERE (base_url, context_id, environment) = ($1,$2,$3)`, [input.baseUrl, input.contextId, input.environment]);
  if (!binding) throw new DurableError("storage_unavailable");
  if (binding.credentialRef !== input.credentialRef || binding.maxRetainedJobs !== input.maxRetainedJobs) {
    throw new DurableError("binding_conflict");
  }
  if (enrolled) await client.query("INSERT INTO vat_durable.admission_guard (binding_id) VALUES ($1)", [binding.id]);
  else await admissionHeld(client, binding.id);
  return binding;
}

function findJob(client: PostgresClient, bindingId: string, jobId: string): Promise<StoredJob | null> {
  return one(client, jobSelect + " WHERE (j.binding_id, j.id) = ($1,$2)", [bindingId, jobId]);
}

/** Recheck the retained binding before releasing admission. Reads avoid a guard → job write cycle. */
async function verifyAdmissionRecords(client: PostgresClient, binding: TrustedBinding): Promise<void> {
  const orphan = await one(client, `SELECT 1 FROM vat_durable.series s
    LEFT JOIN vat_durable.series_order o ON (o.binding_id,o.series_id)=(s.binding_id,s.id)
    LEFT JOIN vat_durable.job a ON (a.binding_id,a.id)=(s.binding_id,s.anchor_job_id)
    WHERE s.binding_id=$1 AND (
      o.series_id IS NULL OR (s.anchor_job_id IS NOT NULL AND a.series_id IS DISTINCT FROM s.family_id)
      OR NOT EXISTS (SELECT FROM vat_durable.job j WHERE (j.binding_id,j.series_id)=(s.binding_id,s.id))
      OR o.dispatch_high_water IS DISTINCT FROM (
        SELECT coalesce(max(j.revision), 0) FROM vat_durable.job j
        WHERE (j.binding_id,j.series_id)=(s.binding_id,s.id) AND EXISTS (
          SELECT FROM vat_durable.dispatch_attempt a WHERE (a.binding_id,a.job_id)=(j.binding_id,j.id)))
    ) LIMIT 1`, [binding.id]);
  if (orphan) throw new DurableError("corrupt_record");

  const pageSize = 50;
  let after: string | null = null;
  for (;;) {
    const page = (await client.query(jobSelect + ` WHERE j.binding_id=$1
      AND ($2::uuid IS NULL OR j.id>$2) ORDER BY j.id LIMIT $3`,
    [binding.id, after, pageSize])).rows as StoredJob[];
    for (const job of page) {
      // An audited hold preserves the receipt and bytes while changing only operational state.
      const state = job.state !== "quarantined" ? job.state : job.receipt ? "delivered" : "needs_attention";
      await verifyStoredJob(binding, { ...job, state });
    }
    if (page.length < pageSize) return;
    after = page[page.length - 1]!.jobId;
  }
}

async function originalSaleFamily(client: PostgresClient, intent: PreparedIntent): Promise<string> {
  const jobId = intent.identity.saleJobId!;
  const sale = await findJob(client, intent.binding.id, jobId);
  if (!sale) throw new DurableError("invalid_dependency");
  await verifyStoredJob(intent.binding, sale);
  if (sale.identity.eventType !== "sale" || sale.identity.sourceProfileId !== intent.identity.sourceProfileId ||
      sale.facts.currency !== intent.facts.currency || sale.facts.supplyKind !== intent.facts.supplyKind ||
      sale.facts.supplyDate > intent.facts.supplyDate) {
    throw new DurableError("invalid_dependency");
  }
  const registration = await one<{ id: string; familyId: string }>(client, `SELECT s.id, s.family_id AS "familyId"
    FROM vat_durable.series s JOIN vat_durable.job j ON (j.binding_id, j.series_id) = (s.binding_id, s.id)
    WHERE (j.binding_id, j.id) = ($1,$2)`, [intent.binding.id, jobId]);
  if (!registration || registration.id !== registration.familyId) throw new DurableError("corrupt_record");
  return registration.id;
}

async function registerSeries(client: PostgresClient, intent: PreparedIntent): Promise<Series> {
  const { binding, identity } = intent;
  const key = [binding.id, identity.sourceProfileId, identity.externalOrderId,
    identity.externalLineId, identity.externalEventId ?? ""];
  const read = `SELECT id, event_type AS "eventType", anchor_job_id AS "saleJobId", family_id AS "familyId"
    FROM vat_durable.series
    WHERE (binding_id, source_profile_id, external_order_id, external_line_id, external_event_id) = ($1,$2,$3,$4,$5)`;
  const registered = await one<Series>(client, read, key);
  if (registered) return registered;

  const id = crypto.randomUUID();
  const familyId = identity.saleJobId === null ? id : await originalSaleFamily(client, intent);
  const inserted = await one<{ id: string }>(client, `INSERT INTO vat_durable.series
    (binding_id, source_profile_id, external_order_id, external_line_id, external_event_id,
     event_type, anchor_job_id, id, family_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
    ON CONFLICT (binding_id, source_profile_id, external_order_id, external_line_id, external_event_id)
    DO NOTHING RETURNING id`, [...key, identity.eventType, identity.saleJobId, id, familyId]);
  if (inserted) {
    await client.query("INSERT INTO vat_durable.series_order (binding_id, series_id) VALUES ($1,$2)", [binding.id, id]);
    return { id, eventType: identity.eventType, saleJobId: identity.saleJobId, familyId };
  }
  // READ COMMITTED requires a fresh statement to see an otherwise invisible conflict winner.
  const winner = await one<Series>(client, read, key);
  if (!winner) throw new DurableError("corrupt_record");
  return winner;
}

async function enqueue(client: PostgresClient, intent: PreparedIntent): Promise<StoredJob> {
  if (await one(client, "SELECT 1 FROM vat_durable.schema_version WHERE singleton AND recovery_id IS NOT NULL")) {
    throw new DurableError("recovery_required");
  }
  const { binding, identity, facts, envelope } = intent;
  if (await admissionHeld(client, binding.id, "share")) throw new DurableError("admission_held");
  // A binding row is the capacity guard. Registration precedes family and ordering locks.
  const stored = await one<TrustedBinding>(client,
    `SELECT ${bindingColumns} FROM vat_durable.binding WHERE id = $1 FOR UPDATE`, [binding.id]);
  if (!stored) throw new DurableError("binding_not_found");
  if (stored.baseUrl !== binding.baseUrl || stored.contextId !== binding.contextId ||
      stored.environment !== binding.environment || stored.credentialRef !== binding.credentialRef) {
    throw new DurableError("binding_conflict");
  }
  const series = await registerSeries(client, intent);
  if (series.eventType !== identity.eventType || series.saleJobId !== identity.saleJobId) {
    throw new DurableError("series_conflict");
  }
  // Validate the original sale's retained intent and facts for every correction revision.
  if (identity.saleJobId !== null && await originalSaleFamily(client, intent) !== series.familyId) {
    throw new DurableError("corrupt_record");
  }
  const family = await one(client, `SELECT id FROM vat_durable.series
    WHERE (binding_id, id) = ($1,$2) AND event_type = 'sale' FOR NO KEY UPDATE`, [binding.id, series.familyId]);
  if (!family) throw new DurableError("corrupt_record");

  const existing = await one<StoredJob>(client, jobSelect + `
    WHERE (j.binding_id, j.series_id, j.revision) = ($1,$2,$3)`, [binding.id, series.id, identity.revision]);
  if (existing) {
    await verifyStoredJob(stored, existing);
    if (existing.envelope.intentSha256 !== envelope.intentSha256) throw new DurableError("intent_conflict");
    return existing;
  }

  const order = await one<{ highWater: string }>(client, `SELECT dispatch_high_water::text AS "highWater"
    FROM vat_durable.series_order WHERE (binding_id, series_id) = ($1,$2) FOR UPDATE`, [binding.id, series.id]);
  if (!order) throw new DurableError("corrupt_record");
  if (BigInt(identity.revision) <= BigInt(order.highWater)) throw new DurableError("ordering_conflict");

  const capacity = await one<{ available: boolean }>(client, `SELECT count(*) < $2::bigint AS available
    FROM vat_durable.job WHERE binding_id = $1`, [binding.id, stored.maxRetainedJobs]);
  if (!capacity?.available) throw new DurableError("capacity_exceeded");

  // Evaluate readiness under the registered sale's guard. A receipt may have arrived while waiting for it.
  const delivered = intent.state === "waiting_dependency" && await one(client,
    "SELECT 1 FROM vat_durable.receipt WHERE (binding_id, job_id) = ($1,$2)", [binding.id, identity.saleJobId]);
  const state = delivered ? "queued" : intent.state;
  const job = await one<{ id: string }>(client, `INSERT INTO vat_durable.job
    (binding_id, series_id, revision, currency, supply_kind, supply_date, envelope, state)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
  [binding.id, series.id, identity.revision, facts.currency, facts.supplyKind, facts.supplyDate, envelope, state]);
  const result = job && await findJob(client, binding.id, job.id);
  if (!result) throw new DurableError("storage_unavailable");
  await verifyStoredJob(stored, result);
  return result;
}

type Transaction = <T>(operation: (client: PostgresClient) => Promise<T>) => Promise<T>;

const readBinding = (client: PostgresClient, id: string): Promise<TrustedBinding | null> => one(client,
  `SELECT ${bindingColumns} FROM vat_durable.binding WHERE id = $1`, [id]);

function connectionStorage(transaction: Transaction): DurableStorage {
  return {
    enrollBinding: input => transaction(client => enroll(client, input)),
    findBinding: id => transaction(client => readBinding(client, id)),
    enqueue: intent => transaction(client => enqueue(client, intent)),
    findJob: (bindingId, jobId) => transaction(client => findJob(client, bindingId, jobId)),
  };
}

function storageError(error: unknown): DurableError {
  return error instanceof DurableError ? error : new DurableError("storage_unavailable");
}

async function pooled<T>(pool: PostgresPool, operation: (client: PostgresClient) => Promise<T>, schema: boolean,
  budgetMs = statementTimeoutMs): Promise<T> {
  let client;
  try {
    client = await pool.connect();
  } catch {
    throw new DurableError("storage_unavailable");
  }
  let destroy = false;
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE");
    const lock = Math.min(lockTimeoutMs, budgetMs);
    const statement = Math.min(statementTimeoutMs, budgetMs);
    if (!Number.isSafeInteger(lock) || !Number.isSafeInteger(statement) || lock < 1) throw new DurableError("unsupported_storage");
    await client.query(`SET LOCAL lock_timeout = '${lock}ms'`);
    await client.query(`SET LOCAL statement_timeout = '${statement}ms'`);
    await assertPrimary(client);
    if (schema) await assertSchema(client);
    const result = await operation(client);
    try {
      const commit = await client.query("COMMIT");
      if (commit.command !== "COMMIT") throw new Error();
    } catch {
      destroy = true;
      throw new DurableError("local_outcome_unknown");
    }
    return result;
  } catch (error) {
    if (!destroy) {
      try {
        await client.query("ROLLBACK");
      } catch {
        destroy = true;
      }
    }
    throw storageError(error);
  } finally {
    client.release(destroy);
  }
}

const activeTransactions = new WeakSet<PostgresClient>();

async function owned<T>(client: PostgresClient, operation: (client: PostgresClient) => Promise<T>): Promise<T> {
  if (activeTransactions.has(client)) throw new DurableError("storage_unavailable");
  activeTransactions.add(client);
  try {
    return await withSavepoint(client, operation);
  } finally {
    activeTransactions.delete(client);
  }
}

async function withSavepoint<T>(client: PostgresClient, operation: (client: PostgresClient) => Promise<T>): Promise<T> {
  try {
    await client.query("SAVEPOINT vat_durable_operation");
  } catch (error) {
    throw storageError(error);
  }
  try {
    await assertPrimary(client);
    await assertTransactionTimeouts(client);
    await assertSchema(client);
    const result = await operation(client);
    await client.query("RELEASE SAVEPOINT vat_durable_operation");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK TO SAVEPOINT vat_durable_operation");
      await client.query("RELEASE SAVEPOINT vat_durable_operation");
    } catch {
      // The caller must abandon a transaction whose savepoint cannot be restored.
      throw new DurableError("storage_unavailable");
    }
    throw storageError(error);
  }
}

export function createPostgresStorage(pool: PostgresPool): PostgresDurableStorage {
  return Object.freeze({
    ...connectionStorage(operation => pooled(pool, operation, true)),
    ...workerCommands((operation, budgetMs) => pooled(pool, operation, true, budgetMs), readBinding, findJob),
    operations: operations((operation, exclusive) => pooled(pool, operation, !exclusive), readBinding, findJob, verifyAdmissionRecords),
    migrate() {
      return pooled(pool, async client => {
        // Disjoint from application locks when using the documented dedicated namespace.
        await client.query("SELECT pg_advisory_xact_lock(1447121988, 1)");
        const namespace = await one<{ exists: boolean }>(client,
          "SELECT to_regnamespace('vat_durable') IS NOT NULL AS exists");
        if (!namespace?.exists) await client.query(migrationV1);
        const version = await one<{ version: number }>(client,
          "SELECT version FROM vat_durable.schema_version WHERE singleton FOR UPDATE");
        if (version?.version === 1) await client.query(migrationV2);
        if (version?.version === 1 || version?.version === 2) await client.query(migrationV3);
        if (version && version.version >= 1 && version.version < schemaVersion) {
          if (await one(client, "SELECT 1 FROM vat_durable.job WHERE state='leased' AND lease_until > clock_timestamp() LIMIT 1")) {
            throw new DurableError("operation_conflict");
          }
          if (version.version < 4) await client.query(migrationV4);
          await client.query(migrationV5);
        }
        await assertSchema(client);
      }, false);
    },
    inTransaction(client: PostgresClient) {
      return connectionStorage(operation => owned(client, operation));
    },
  });
}
