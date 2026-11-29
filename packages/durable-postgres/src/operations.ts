import { DurableError, compactedSha256, verifyStoredJob } from "@vat-engine/durable/storage";
import type {
  DurableOperations, OperationalJob, OperationTarget, OperatorAction, ReceiptAttempt, StoredJob, TrustedBinding,
} from "@vat-engine/durable/storage";
import type { PostgresClient } from "./index.js";
import { admissionHeld, holdAdmission } from "./admission-guard.js";
import { schemaVersion } from "./migration.js";
import { receiptTimestampFormat, recordReceipt } from "./worker-commands.js";

type Transaction = <T>(operation: (client: PostgresClient) => Promise<T>, exclusive?: boolean) => Promise<T>;
type ReadBinding = (client: PostgresClient, id: string) => Promise<TrustedBinding | null>;
type ReadJob = (client: PostgresClient, bindingId: string, id: string) => Promise<StoredJob | null>;
type PublicState = OperationalJob["state"];

interface ExecutionStatus extends OperationalJob {
  readonly restoreReview: boolean;
  readonly activeLease: boolean;
  readonly historicalAttempt: boolean;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const digest = /^[a-f0-9]{64}$/u;
const maxScan = 10_000;

function invalid(): never {
  throw new DurableError("operation_conflict");
}

function identifier(value: string): string {
  if (typeof value !== "string" || !uuid.test(value)) invalid();
  return value;
}

function snapshotAction(input: OperatorAction): OperatorAction {
  return { actionId: identifier(input.actionId), actorId: identifier(input.actorId),
    evidenceId: identifier(input.evidenceId) };
}

function target(input: OperationTarget): [bindingId: string, jobId: string] {
  return [identifier(input.bindingId), identifier(input.jobId)];
}

function requestDigest(value: string): string {
  if (typeof value !== "string" || !digest.test(value)) invalid();
  return value;
}

async function one<Row>(client: PostgresClient, sql: string, values?: unknown[]): Promise<Row | undefined> {
  return (await client.query(sql, values)).rows[0] as Row | undefined;
}

async function audit(client: PostgresClient, action: OperatorAction, kind: string,
  key: [string, string | null] | null, details: object = {}): Promise<boolean> {
  const { actionId, actorId, evidenceId } = action;
  const bindingId = key?.[0] ?? null;
  const jobId = key?.[1] ?? null;
  const text = JSON.stringify({ kind, actorId, evidenceId, bindingId, jobId, details });
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const sha = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
  const fresh = await one(client, `INSERT INTO vat_durable.operator_action
    (id,actor_id,evidence_id,kind,binding_id,job_id,command_sha256)
    VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING RETURNING id`,
  [actionId, actorId, evidenceId, kind, bindingId, jobId, sha]);
  if (fresh) return true;
  const prior = await one<{ matches: boolean }>(client,
    "SELECT command_sha256=$2 AS matches FROM vat_durable.operator_action WHERE id=$1", [actionId, sha]);
  if (!prior?.matches) invalid();
  return false;
}

async function recovery(client: PostgresClient, exclusive = false): Promise<string | null> {
  const row = await one<{ version: number; id: string | null }>(client,
    "SELECT version,recovery_id AS id FROM vat_durable.schema_version WHERE singleton" +
      (exclusive ? " FOR UPDATE" : ""));
  if (row?.version !== schemaVersion) throw new DurableError("unsupported_storage");
  return row.id;
}

const statusColumns = `j.id AS "jobId", j.state,
  CASE WHEN j.restore_review THEN 'recovery_required'
    WHEN j.state='needs_attention' AND j.worker_reason IS NULL THEN 'historical_facts_missing'
    ELSE j.worker_reason END AS reason,
  j.permits AS "postPermits", j.preflights AS "preflightStarts", j.uncertain,
  CASE WHEN NOT j.restore_review AND j.state IN ('queued','retry_scheduled')
    THEN to_char(j.next_due_at AT TIME ZONE 'UTC', '${receiptTimestampFormat}') END AS "nextDueAt"`;

export function operations(transaction: Transaction, findBinding: ReadBinding, findJob: ReadJob,
  verifyAdmissionRecords: (client: PostgresClient, binding: TrustedBinding) => Promise<void>): DurableOperations {
  // Match the worker's lock order: generation was acquired by the transaction, followed by family and job.
  async function lockTarget(client: PostgresClient, key: [string, string]) {
    if (!await one(client, `SELECT f.id FROM vat_durable.job j JOIN vat_durable.series s
      ON (s.binding_id,s.id)=(j.binding_id,j.series_id) JOIN vat_durable.series f
      ON (f.binding_id,f.id)=(s.binding_id,s.family_id)
      WHERE (j.binding_id,j.id)=($1,$2) AND f.event_type='sale' FOR NO KEY UPDATE OF f`, key)) invalid();
    const row = await one<ExecutionStatus>(client, `SELECT ${statusColumns}, j.restore_review AS "restoreReview",
      coalesce(j.lease_until>clock_timestamp(), false) AS "activeLease",
      EXISTS (SELECT FROM vat_durable.dispatch_attempt a WHERE (a.binding_id,a.job_id)=(j.binding_id,j.id))
        AS "historicalAttempt"
      FROM vat_durable.job j WHERE (j.binding_id,j.id)=($1,$2) FOR UPDATE OF j`, key);
    if (!row) invalid();
    const job = await findJob(client, ...key);
    const binding = await findBinding(client, key[0]);
    if (!job || !binding) invalid();
    return { row, job, binding };
  }

  return Object.freeze<DurableOperations>({
    async inspect(input) {
      const key = target(input);
      return transaction(async client => {
        const status = await one<OperationalJob>(client, `SELECT ${statusColumns}
          FROM vat_durable.job j WHERE (j.binding_id,j.id)=($1,$2) FOR SHARE OF j`, key);
        const job = status && await findJob(client, ...key);
        if (!status || !job) return null;
        const binding = await findBinding(client, key[0]);
        if (!binding) throw new DurableError("corrupt_record");
        // Holding the job row during both reads keeps metadata and receipt transitions consistent.
        try {
          await verifyStoredJob(binding, job);
          return { ...status, state: job.state };
        } catch (error) {
          if (!(error instanceof DurableError)) throw error;
          return { ...status, state: "quarantined", reason: error.code === "unsupported_record"
            ? "unsupported_record" : "corrupt_record", nextDueAt: null };
        }
      });
    },
    async listJobs(bindingId, options = {}) {
      identifier(bindingId);
      const limit = options.limit ?? 50;
      const after = options.after === undefined ? null : identifier(options.after);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) invalid();
      return transaction(async client => {
        if (!await findBinding(client, bindingId)) throw new DurableError("binding_not_found");
        const params = after === null ? [bindingId, limit + 1] : [bindingId, limit + 1, after];
        const rows = (await client.query(`SELECT ${statusColumns} FROM vat_durable.job j
          WHERE j.binding_id=$1 ${after === null ? "" : "AND j.id > $3"}
          ORDER BY j.id LIMIT $2`, params)).rows as OperationalJob[];
        const jobs = rows.slice(0, limit);
        return { jobs, next: rows.length > limit ? jobs[limit - 1]!.jobId : null };
      });
    },
    async statistics(bindingId, scanLimit = maxScan) {
      identifier(bindingId);
      if (!Number.isSafeInteger(scanLimit) || scanLimit < 1 || scanLimit > maxScan) invalid();
      return transaction(async client => {
        if (!await findBinding(client, bindingId)) throw new DurableError("binding_not_found");
        const rows = (await client.query(`WITH batch AS (
          SELECT state, worker_reason, lease_until, restore_review, uncertain, id, enqueued_at
          FROM vat_durable.job WHERE binding_id=$1 ORDER BY id LIMIT $2 + 1
        ), sample AS (SELECT * FROM batch ORDER BY id LIMIT $2)
        SELECT state, (SELECT count(*) > $2 FROM batch) AS truncated, count(*)::int AS total,
          count(*) FILTER (WHERE state='needs_attention' AND worker_reason='remote_rejected')::int AS permanent,
          count(*) FILTER (WHERE (uncertain AND state<>'delivered') OR restore_review OR state='quarantined')::int AS reconciliation,
          count(*) FILTER (WHERE state='leased' AND lease_until>statement_timestamp())::int AS active,
          CASE WHEN state<>'delivered' THEN
            floor(least(9007199254740991, greatest(0, extract(epoch FROM statement_timestamp()-min(enqueued_at))*1000)))
          END::float8 AS age
        FROM sample GROUP BY state`, [bindingId, scanLimit])).rows as {
          state: PublicState; truncated: boolean; total: number; permanent: number; reconciliation: number; active: number; age: number | null;
        }[];
        const states: Partial<Record<PublicState, number>> = {};
        let sampled = 0;
        let permanentFailures = 0;
        let requiresReconciliation = 0;
        let activeLeases = 0;
        let oldestPendingAgeMs: number | null = null;
        for (const row of rows) {
          states[row.state] = row.total;
          sampled += row.total;
          permanentFailures += row.permanent;
          requiresReconciliation += row.reconciliation;
          activeLeases += row.active;
          if (row.age !== null) oldestPendingAgeMs = Math.max(oldestPendingAgeMs ?? 0, row.age);
        }
        return { states, sampled, permanentFailures, requiresReconciliation, activeLeases, oldestPendingAgeMs,
          truncated: rows[0]?.truncated ?? false, dispatchPaused: await recovery(client) !== null,
          admissionHeld: await admissionHeld(client, bindingId) };
      });
    },
    async retry(input, operator) {
      const action = snapshotAction(operator);
      const key = target(input);
      const replay = input.replay === undefined ? null : {
        digest: requestDigest(input.replay.requestSha256), until: input.replay.until,
      };
      if (replay && (typeof replay.until !== "string" || !Number.isFinite(Date.parse(replay.until)) ||
          new Date(replay.until).toISOString() !== replay.until)) invalid();
      return transaction(async client => {
        const { row, job, binding } = await lockTarget(client, key);
        if (!await audit(client, action, "retry", key, { replay })) return;
        if (await recovery(client) !== null) throw new DurableError("recovery_required");
        if (row.restoreReview || row.reason === "recovery_required" || row.reason === "remote_rejected" ||
            !["needs_attention", "outcome_unknown"].includes(row.state) || row.uncertain !== (replay !== null)) invalid();
        await verifyStoredJob(binding, job);
        if (!job.envelope.frozen || (replay && replay.digest !== job.envelope.frozen.requestSha256)) invalid();
        const scheduled = await one(client, `UPDATE vat_durable.job j SET state='retry_scheduled',
          next_due_at=greatest(j.next_due_at,clock_timestamp()), manual_only=true, manual_request_sha256=$4,
          manual_until=least(j.enqueued_at+(w.execution->>'jobAgeMs')::integer*interval '1 millisecond',
            coalesce($3::timestamptz,'infinity'::timestamptz))
          FROM vat_durable.worker_configuration w WHERE (j.binding_id,j.id)=($1,$2)
            AND j.permits < (w.execution->>'postPermits')::integer
            AND j.preflights < (w.execution->>'preflightStarts')::integer
            AND j.enqueued_at+(w.execution->>'jobAgeMs')::integer*interval '1 millisecond'
              > greatest(j.next_due_at,clock_timestamp())
            AND coalesce($3::timestamptz,'infinity'::timestamptz)>greatest(j.next_due_at,clock_timestamp())
          RETURNING j.id`, [...key, replay?.until ?? null, job.envelope.frozen.requestSha256]);
        if (!scheduled) invalid();
      });
    },
    async reconcile(input, operator) {
      const action = snapshotAction(operator);
      const key = target(input);
      const attemptId = identifier(input.attemptId);
      const requestSha256 = requestDigest(input.requestSha256);
      const { id, httpStatus, result, sourceProfileId, revision, eventType, supplyDate } = input.receipt;
      const fields = { id: identifier(id), httpStatus, result, sourceProfileId, revision, eventType, supplyDate };
      // Refuse unsupported or oversized values before constructing an audit record.
      if (!((httpStatus === 200 && result === "duplicate") || (httpStatus === 201 && result === "imported")) ||
          typeof sourceProfileId !== "string" || !/^[1-9][0-9]{0,18}$/u.test(sourceProfileId) ||
          typeof revision !== "string" || !/^[1-9][0-9]{0,18}$/u.test(revision) ||
          !["sale","refund","adjustment","credit_note","cancellation"].includes(eventType) ||
          typeof supplyDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(supplyDate)) invalid();
      return transaction(async client => {
        const { row, job, binding } = await lockTarget(client, key);
        if (!await audit(client, action, "reconcile", key, { attemptId, requestSha256, fields })) return;
        if (row.activeLease || !(row.uncertain || row.restoreReview || row.state === "leased") ||
            ["quarantined", "delivered"].includes(row.state)) invalid();
        await verifyStoredJob(binding, job);
        const attempt = await one<ReceiptAttempt>(client, `SELECT id,generation,lease_epoch::text AS epoch,
          request_digest AS "requestSha256" FROM vat_durable.dispatch_attempt
          WHERE (binding_id,job_id,id)=($1,$2,$3) AND outcome IN ('pending','unknown')`, [...key, attemptId]);
        if (!attempt || requestSha256 !== attempt.requestSha256 ||
            requestSha256 !== job.envelope.frozen?.requestSha256) invalid();
        const done = await one<{ acceptedAt: string }>(client, `UPDATE vat_durable.job
          SET state='delivered', lease_owner=NULL, lease_until=NULL, restore_review=false,
            worker_reason=NULL, manual_until=NULL, manual_request_sha256=NULL
          WHERE (binding_id,id)=($1,$2)
          RETURNING to_char(clock_timestamp() AT TIME ZONE 'UTC', '${receiptTimestampFormat}') AS "acceptedAt"`, key);
        if (!done) invalid();
        await client.query(`UPDATE vat_durable.dispatch_attempt SET outcome='unknown'
          WHERE (binding_id,job_id)=($1,$2) AND outcome='pending'`, key);
        await recordReceipt(client, binding, job, { ...fields, acceptedAt: done.acceptedAt }, attempt);
      });
    },
    async quarantine(input, operator) {
      const action = snapshotAction(operator);
      const key = target(input);
      return transaction(async client => {
        await admissionHeld(client, key[0], "update");
        const { row, binding, job } = await lockTarget(client, key);
        if (!await audit(client, action, "quarantine", key)) return;
        if (row.activeLease) invalid();
        let reason: "unsupported_record" | "corrupt_record" | undefined;
        try {
          await verifyStoredJob(binding, job);
        } catch (error) {
          if (!(error instanceof DurableError) ||
              (error.code !== "unsupported_record" && error.code !== "corrupt_record")) throw error;
          reason = error.code;
        }
        if (!reason) invalid();
        await holdAdmission(client, key[0]);
        const unknown = await client.query(`UPDATE vat_durable.dispatch_attempt SET outcome='unknown'
          WHERE (binding_id,job_id)=($1,$2) AND outcome='pending' RETURNING id`, key);
        await client.query(`UPDATE vat_durable.job SET state='quarantined', uncertain=uncertain OR $3,
          lease_owner=NULL, lease_until=NULL, manual_until=NULL, manual_request_sha256=NULL, worker_reason=$4
          WHERE (binding_id,id)=($1,$2)`, [...key, unknown.rows.length > 0, reason]);
      });
    },
    async releaseAdmissionHold(bindingId, operator) {
      identifier(bindingId);
      const action = snapshotAction(operator);
      return transaction(async client => {
        await client.query("SET LOCAL transaction_timeout = '30s'");
        const binding = await findBinding(client, bindingId);
        if (!binding) throw new DurableError("binding_not_found");
        const held = await admissionHeld(client, bindingId, "update");
        if (!await audit(client, action, "release_admission", [bindingId, null])) return;
        if (!held || await recovery(client) !== null) invalid();
        await verifyAdmissionRecords(client, binding);
        await client.query("UPDATE vat_durable.admission_guard SET held=false WHERE binding_id=$1", [bindingId]);
      });
    },
    async compact(input, operator) {
      const action = snapshotAction(operator);
      const key = target(input);
      return transaction(async client => {
        const { job, binding } = await lockTarget(client, key);
        if (!await audit(client, action, "compact", key)) return;
        if (await recovery(client) !== null) throw new DurableError("recovery_required");
        await verifyStoredJob(binding, job);
        if (job.state !== "delivered") invalid();
        if (job.compactedIntegrity) return;
        const hash = job.envelope.frozen?.requestSha256;
        if (!hash) invalid();
        const proof = await compactedSha256(binding, job, hash);
        await client.query(`UPDATE vat_durable.job SET compacted_version=1, compacted_sha256=$3,
          compacted_request_sha256=$4,
          envelope=envelope || '{"canonicalIntent":null,"bodyUtf8":null,"frozen":null}'::jsonb
          WHERE (binding_id,id)=($1,$2)`, [...key, proof, hash]);
      });
    },
    async beginRecovery(operator) {
      const action = snapshotAction(operator);
      return transaction(async client => {
        const previous = await recovery(client, true);
        if (!await audit(client, action, "begin_restore", null)) return;
        if (previous !== null) invalid();
        await client.query(`UPDATE vat_durable.schema_version SET generation=gen_random_uuid(), recovery_id=$1
          WHERE singleton`, [action.actionId]);
        await client.query("UPDATE vat_durable.dispatch_attempt SET outcome='unknown' WHERE outcome='pending'");
        await client.query(`UPDATE vat_durable.job SET restore_review=true,
          state=CASE WHEN state IN ('quarantined','needs_attention') THEN state ELSE 'outcome_unknown' END,
          uncertain=true, lease_owner=NULL, lease_until=NULL, manual_until=NULL, manual_request_sha256=NULL
          WHERE state<>'delivered'`);
      }, true);
    },
    async reviewRestoredJob(input, disposition, operator) {
      const action = snapshotAction(operator);
      const key = target(input);
      if (disposition !== "hold" && disposition !== "verified_unsent") invalid();
      return transaction(async client => {
        const { row, job, binding } = await lockTarget(client, key);
        if (!await audit(client, action, "review_restore", key, { disposition })) return;
        if (await recovery(client) === null || !row.restoreReview) invalid();
        if (disposition === "hold") {
          await client.query("UPDATE vat_durable.job SET restore_review=false WHERE (binding_id,id)=($1,$2)", key);
          return;
        }
        // Any historical permit requires receipt reconciliation or an independently approved manual replay.
        if (row.historicalAttempt || row.postPermits !== 0 || row.state === "quarantined") invalid();
        // A paused intake with missing historical facts must stay paused after restore.
        const asPaused = { ...job, state: "needs_attention" as const };
        await verifyStoredJob(binding, asPaused);
        const restored = { ...job, state: job.envelope.frozen !== null ? "queued" as const
          : job.identity.saleJobId !== null ? "waiting_dependency" as const : "needs_attention" as const };
        if (restored.state === "waiting_dependency") {
          try {
            await verifyStoredJob(binding, restored);
          } catch (error) {
            if (!(error instanceof DurableError) || error.code !== "corrupt_record") throw error;
            restored.state = "needs_attention";
          }
        }
        await client.query(`UPDATE vat_durable.job SET restore_review=false, uncertain=false, state=$3,
          manual_only=false, worker_reason=NULL WHERE (binding_id,id)=($1,$2)`, [...key, restored.state]);
      });
    },
    async completeRecovery(recoveryId, operator) {
      const action = snapshotAction(operator);
      identifier(recoveryId);
      return transaction(async client => {
        const current = await recovery(client, true);
        if (!await audit(client, action, "complete_restore", null, { recoveryId })) return;
        if (current !== recoveryId || await one(client, "SELECT 1 FROM vat_durable.job WHERE restore_review LIMIT 1")) invalid();
        await client.query("UPDATE vat_durable.schema_version SET recovery_id=NULL WHERE singleton");
      }, true);
    },
  });
}
