import { DurableError, freezeForDispatch, receiptSha256, verifyStoredJob } from "@vat-engine/durable/storage";
import type {
  DeliveryReceipt, DispatchAttempt, DispatchPermit, DurableWorkerStorage, ReceiptAttempt, StoredJob, TrustedBinding, WorkerLease,
  WorkerScope,
} from "@vat-engine/durable/storage";
import { admissionHeld, holdAdmission } from "./admission-guard.js";
import type { PostgresClient } from "./index.js";

type Transaction = <T>(operation: (client: PostgresClient) => Promise<T>, budgetMs?: number) => Promise<T>;
type ReadBinding = (client: PostgresClient, bindingId: string) => Promise<TrustedBinding | null>;
type ReadJob = (client: PostgresClient, bindingId: string, jobId: string) => Promise<StoredJob | null>;

interface JobRef { bindingId: string; jobId: string }
interface ExecutionRow {
  readonly state: StoredJob["state"];
  readonly restoreReview: boolean;
  readonly owner: string | null;
  readonly epoch: string;
  readonly preflightEpoch: string;
  readonly preflights: number;
  readonly permits: number;
  readonly retryOrdinal: number;
  readonly enqueued: number;
  readonly expires: number | null;
  readonly due: number;
  readonly firstPermit: number | null;
  readonly continuationId: string | null;
  readonly continuationEnd: number | null;
  readonly uncertain: boolean;
  readonly manualOnly: boolean;
  readonly manualEnd: number | null;
  readonly manualRequestSha256: string | null;
  readonly now: number;
}

interface LockedJob {
  readonly row: ExecutionRow;
  readonly job: StoredJob;
  readonly binding: TrustedBinding;
}

interface AttemptRow {
  readonly id: string;
  readonly owner: string;
  readonly digest: string;
  readonly remaining: number;
  readonly outcome: string;
}

async function one<Row>(client: PostgresClient, sql: string, values?: unknown[]): Promise<Row | undefined> {
  return (await client.query(sql, values)).rows[0] as Row | undefined;
}
export const receiptTimestampFormat = 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"';

const jobKey = (job: JobRef) => [job.bindingId, job.jobId];
const leaseKey = (lease: WorkerLease) => [...jobKey(lease), lease.generation, lease.epoch];

async function generation(client: PostgresClient): Promise<string | null> {
  const row = await one<{ generation: string; recoveryId: string | null }>(client,
    'SELECT generation, recovery_id AS "recoveryId" FROM vat_durable.schema_version WHERE singleton FOR SHARE');
  if (!row) throw new DurableError("unsupported_storage");
  return row.recoveryId === null ? row.generation : null;
}

async function executionRow(client: PostgresClient, ref: JobRef): Promise<ExecutionRow | undefined> {
  // Acquire the row before sampling database time. A lock wait must not extend ownership.
  const locked = await one(client, "SELECT id FROM vat_durable.job WHERE (binding_id,id)=($1,$2) FOR UPDATE", jobKey(ref));
  if (!locked) return undefined;
  return one(client, `SELECT state, restore_review AS "restoreReview", lease_owner AS owner, lease_epoch::text AS epoch,
    preflight_epoch::text AS "preflightEpoch", preflights, permits, retry_ordinal AS "retryOrdinal",
    extract(epoch FROM enqueued_at)::float8*1000 AS enqueued,
    extract(epoch FROM lease_until)::float8*1000 AS expires,
    extract(epoch FROM next_due_at)::float8*1000 AS due,
    extract(epoch FROM first_permit_at)::float8*1000 AS "firstPermit",
    continuation_id AS "continuationId", extract(epoch FROM continuation_until)::float8*1000 AS "continuationEnd",
    uncertain, manual_only AS "manualOnly", extract(epoch FROM manual_until)::float8*1000 AS "manualEnd",
    manual_request_sha256 AS "manualRequestSha256", extract(epoch FROM clock_timestamp())::float8*1000 AS now
    FROM vat_durable.job WHERE (binding_id,id)=($1,$2)`, jobKey(ref));
}

async function lockSlots(client: PostgresClient): Promise<void> {
  const row = await one(client, "SELECT singleton FROM vat_durable.worker_configuration WHERE singleton FOR UPDATE");
  if (!row) throw new DurableError("unsupported_storage");
}

const occupiedFamily = `EXISTS (SELECT FROM vat_durable.job a JOIN vat_durable.series related
  ON (related.binding_id,related.id)=(a.binding_id,a.series_id)
  WHERE (related.binding_id,related.family_id)=(s.binding_id,s.family_id)
    AND a.state='leased' AND a.lease_until > clock_timestamp())`;

const unresolvedEarlier = `EXISTS (SELECT FROM vat_durable.job earlier
  WHERE (earlier.binding_id, earlier.series_id)=(j.binding_id,j.series_id)
  AND earlier.revision < j.revision AND earlier.state <> 'delivered')`;

async function hasPredecessor(client: PostgresClient, ref: JobRef): Promise<boolean> {
  const row = await one<{ blocked: boolean }>(client, `SELECT ${unresolvedEarlier} AS blocked
    FROM vat_durable.job j WHERE (j.binding_id,j.id)=($1,$2)`, jobKey(ref));
  return row?.blocked ?? true;
}

function ageEnd(row: ExecutionRow, scope: WorkerScope): number {
  return row.enqueued + scope.execution.jobAgeMs;
}

function continuationEnd(row: ExecutionRow, scope: WorkerScope, bindingId: string): number {
  const policy = scope.continuation;
  if (!policy || policy.bindingId !== bindingId || policy.id !== row.continuationId ||
      row.firstPermit === null || row.continuationEnd === null) return 0;
  return Math.min(row.firstPermit + policy.windowMs, row.continuationEnd);
}

function outcomeHorizon(row: ExecutionRow, scope: WorkerScope, bindingId: string, uncertain: boolean): number {
  const end = ageEnd(row, scope);
  if (row.manualOnly) return Math.min(end, row.manualEnd ?? 0);
  return uncertain ? Math.min(end, continuationEnd(row, scope, bindingId)) : end;
}

function canStart(row: ExecutionRow, scope: WorkerScope, bindingId: string): boolean {
  return row.preflights < scope.execution.preflightStarts && row.permits < scope.execution.postPermits &&
    row.now < outcomeHorizon(row, scope, bindingId, row.uncertain);
}

async function previousAttempt(client: PostgresClient, lease: WorkerLease): Promise<AttemptRow | undefined> {
  return one(client, `SELECT id, lease_owner AS owner, request_digest AS digest, outcome,
    floor(extract(epoch FROM send_until - clock_timestamp())*1000)::float8 AS remaining
    FROM vat_durable.dispatch_attempt
    WHERE (binding_id,job_id,generation,lease_epoch)=($1,$2,$3,$4)`, leaseKey(lease));
}

function existingPermit(row: AttemptRow, lease: WorkerLease, attempt: DispatchAttempt): DispatchPermit {
  if (row.id !== attempt.id || row.digest !== attempt.requestSha256 || row.owner !== lease.owner ||
      row.outcome !== "pending" || row.remaining < 1) return { kind: "blocked" };
  return { kind: "confirmed", remainingMs: row.remaining };
}

export function workerCommands(transaction: Transaction, findBinding: ReadBinding, findJob: ReadJob): DurableWorkerStorage {
  async function load(client: PostgresClient, ref: JobRef, row: ExecutionRow): Promise<LockedJob> {
    const binding = await findBinding(client, ref.bindingId);
    const job = await findJob(client, ref.bindingId, ref.jobId);
    if (!binding || !job) throw new DurableError("corrupt_record");
    return { row, job, binding };
  }

  async function lockLease(client: PostgresClient, lease: WorkerLease, scope: WorkerScope,
    extendSlot = false): Promise<ExecutionRow | undefined> {
    if (!scope.bindingIds.includes(lease.bindingId) || await generation(client) !== lease.generation) return undefined;
    if (extendSlot) await lockSlots(client);
    const family = await one(client, `SELECT f.id FROM vat_durable.job j JOIN vat_durable.series s
      ON (s.binding_id,s.id)=(j.binding_id,j.series_id) JOIN vat_durable.series f
      ON (f.binding_id,f.id)=(s.binding_id,s.family_id)
      WHERE (j.binding_id,j.id)=($1,$2) AND f.event_type='sale' FOR NO KEY UPDATE OF f`, jobKey(lease));
    if (!family) return undefined;
    const row = await executionRow(client, lease);
    if (!row || row.owner !== lease.owner || row.epoch !== lease.epoch || row.expires === null ||
        row.expires <= row.now) return undefined;
    return row;
  }

  async function freeze(client: PostgresClient, locked: LockedJob) {
    const { job, binding } = locked;
    let originalId: string | null = null;
    if (job.identity.saleJobId !== null) {
      const original = await findJob(client, binding.id, job.identity.saleJobId);
      if (!original) throw new DurableError("corrupt_record");
      await verifyStoredJob(binding, original);
      if (original.identity.eventType !== "sale" || !original.receipt ||
          original.identity.sourceProfileId !== job.identity.sourceProfileId || original.facts.currency !== job.facts.currency ||
          original.facts.supplyKind !== job.facts.supplyKind || original.facts.supplyDate > job.facts.supplyDate) {
        throw new DurableError("corrupt_record");
      }
      originalId = original.receipt.id;
    }
    return freezeForDispatch(binding, job, originalId);
  }

  return {
    claimDue(scope) {
      return transaction(async client => {
        const storeGeneration = await generation(client);
        if (storeGeneration === null) return null;
        // Claim order is generation → slots → binding admission guard → family → job.
        await lockSlots(client);
        await client.query(`UPDATE vat_durable.worker_configuration SET execution = $1
          WHERE singleton AND execution IS NULL`, [scope.execution]);
        const configuration = await one<{ matches: boolean }>(client, `SELECT execution=$1 AS matches
          FROM vat_durable.worker_configuration WHERE singleton`, [scope.execution]);
        if (!configuration?.matches) throw new DurableError("unsupported_storage");
        const slots = await one<{ available: boolean }>(client, `SELECT count(*) < $1 AS available FROM vat_durable.job
          WHERE state='leased' AND lease_until > clock_timestamp()`, [scope.execution.concurrency]);
        if (!slots?.available) return null;

        const candidates = `FROM vat_durable.job j
          JOIN vat_durable.series s ON (s.binding_id,s.id)=(j.binding_id,j.series_id)
          JOIN vat_durable.series f ON (f.binding_id,f.id)=(s.binding_id,s.family_id)
          JOIN vat_durable.admission_guard g ON g.binding_id=j.binding_id
          WHERE j.binding_id=ANY($1::uuid[]) AND f.event_type='sale'
          AND NOT j.restore_review AND j.state IN ('queued','waiting_dependency','retry_scheduled','leased')
          AND j.next_due_at <= clock_timestamp() AND (j.lease_until IS NULL OR j.lease_until <= clock_timestamp())
          AND NOT ${unresolvedEarlier}
          AND (s.anchor_job_id IS NULL OR EXISTS (SELECT FROM vat_durable.receipt r
            WHERE (r.binding_id,r.job_id)=(s.binding_id,s.anchor_job_id)))
          AND NOT ${occupiedFamily}
          ORDER BY j.next_due_at, j.enqueued_at, j.id LIMIT 1`;
        const binding = await one<{ id: string }>(client, `SELECT g.binding_id AS id ${candidates}
          FOR UPDATE OF g SKIP LOCKED`, [scope.bindingIds]);
        if (!binding) return null;
        const ref = await one<JobRef>(client, `SELECT j.binding_id AS "bindingId", j.id AS "jobId" ${candidates}
          FOR NO KEY UPDATE OF f SKIP LOCKED`, [[binding.id]]);
        if (!ref) return null;
        const row = await executionRow(client, ref);
        // The candidate statement may have seen a terminal job's previous state before taking the family lock.
        if (!row || row.restoreReview || !["queued", "waiting_dependency", "retry_scheduled", "leased"].includes(row.state) ||
            row.due > row.now || (row.expires !== null && row.expires > row.now) ||
            await hasPredecessor(client, ref)) return null;
        const family = await one<{ available: boolean }>(client, `SELECT NOT ${occupiedFamily} AS available
          FROM vat_durable.job j JOIN vat_durable.series s ON (s.binding_id,s.id)=(j.binding_id,j.series_id)
          WHERE (j.binding_id,j.id)=($1,$2)`, jobKey(ref));
        if (!family?.available) return null;
        // Crashed holders cannot report whether a previously granted send reached the peer.
        const recovered = await client.query(`UPDATE vat_durable.dispatch_attempt SET outcome='unknown'
          WHERE (binding_id,job_id)=($1,$2) AND outcome='pending' RETURNING id`, jobKey(ref));
        const uncertain = row.uncertain || recovered.rows.length > 0;
        if (!canStart({ ...row, uncertain }, scope, ref.bindingId)) {
          await client.query(`UPDATE vat_durable.job SET state=$3, uncertain=$4, lease_owner=NULL, lease_until=NULL,
            manual_until=NULL, manual_request_sha256=NULL, worker_reason='budget_exhausted' WHERE (binding_id,id)=($1,$2)`,
          [...jobKey(ref), uncertain ? "outcome_unknown" : "needs_attention", uncertain]);
          return null;
        }
        const locked = await load(client, ref, row);
        let frozen;
        try {
          frozen = await freeze(client, locked);
          if (row.manualOnly && frozen.requestSha256 !== row.manualRequestSha256) {
            throw new DurableError("corrupt_record");
          }
        } catch (error) {
          const reason = error instanceof DurableError && error.code === "unsupported_record" ? "unsupported_record" : "corrupt_record";
          await holdAdmission(client, ref.bindingId);
          await client.query(`UPDATE vat_durable.job SET state='quarantined', uncertain=$3,
            lease_owner=NULL, lease_until=NULL, manual_until=NULL, manual_request_sha256=NULL,
            worker_reason=$4 WHERE (binding_id,id)=($1,$2)`,
          [...jobKey(ref), uncertain, reason]);
          return null;
        }
        const owner = crypto.randomUUID();
        const claimed = await one<{ epoch: string }>(client, `UPDATE vat_durable.job SET
          envelope=jsonb_set(envelope,'{frozen}',$3::jsonb), state='leased', lease_owner=$4,
          lease_epoch=lease_epoch+1, lease_until=clock_timestamp()+$5::integer*interval '1 millisecond',
          uncertain=$6, worker_reason=NULL WHERE (binding_id,id)=($1,$2) RETURNING lease_epoch::text AS epoch`,
        [...jobKey(ref), frozen, owner, scope.execution.leaseMs, uncertain]);
        if (!claimed) throw new DurableError("corrupt_record");
        return {
          lease: { ...ref, generation: storeGeneration, epoch: claimed.epoch, owner },
          job: { ...locked.job, state: "leased", envelope: { ...locked.job.envelope, frozen } },
          binding: locked.binding, retryOrdinal: row.retryOrdinal,
        };
      });
    },
    renew(lease, scope) {
      return transaction(async client => {
        if (!await lockLease(client, lease, scope, true)) return false;
        const renewed = await one(client, `UPDATE vat_durable.job SET
          lease_until=clock_timestamp()+$3::integer*interval '1 millisecond'
          WHERE (binding_id,id)=($1,$2) AND lease_until > clock_timestamp() RETURNING id`,
        [...jobKey(lease), scope.execution.leaseMs]);
        return renewed !== undefined;
      });
    },
    startPreflight(lease, scope) {
      return transaction(async client => {
        const row = await lockLease(client, lease, scope);
        if (!row || !canStart(row, scope, lease.bindingId) || row.preflightEpoch === lease.epoch) return false;
        const started = await one(client, `UPDATE vat_durable.job SET preflights=preflights+1, preflight_epoch=lease_epoch
          WHERE (binding_id,id)=($1,$2) AND lease_until > clock_timestamp() RETURNING id`, jobKey(lease));
        return started !== undefined;
      }, scope.execution.preflightMs);
    },
    beginDispatch(lease, scope, attempt, invocationRemainingMs, databaseBudgetMs) {
      return transaction(async client => {
        const row = await lockLease(client, lease, scope);
        if (!row || row.preflightEpoch !== lease.epoch) return { kind: "blocked" };
        const existing = await previousAttempt(client, lease);
        if (existing) return existingPermit(existing, lease, attempt);
        if (row.permits >= scope.execution.postPermits || await hasPredecessor(client, lease)) return { kind: "blocked" };
        const locked = await load(client, lease, row);
        const frozen = await freeze(client, locked);
        if (frozen.requestSha256 !== attempt.requestSha256 ||
            (row.manualOnly && row.manualRequestSha256 !== attempt.requestSha256)) return { kind: "blocked" };

        const policy = scope.continuation?.bindingId === lease.bindingId ? scope.continuation : undefined;
        const refreshed = await executionRow(client, lease);
        if (!refreshed || refreshed.expires === null || refreshed.expires <= refreshed.now ||
            refreshed.expires - refreshed.now <= invocationRemainingMs + scope.execution.leaseMarginMs) {
          return { kind: "blocked" };
        }
        const horizon = Math.min(refreshed.expires - scope.execution.leaseMarginMs,
          outcomeHorizon(refreshed, scope, lease.bindingId, refreshed.uncertain));
        if (horizon - refreshed.now < 1 || invocationRemainingMs < 1) return { kind: "blocked" };
        const permit = await one<{ remaining: number; granted: string }>(client, `WITH instant AS (SELECT clock_timestamp() AS stamp),
          send_window AS (SELECT stamp, least(stamp+$8::integer*interval '1 millisecond', to_timestamp($9::float8/1000)) AS cutoff FROM instant)
          INSERT INTO vat_durable.dispatch_attempt
            (binding_id,job_id,generation,lease_epoch,id,lease_owner,request_digest,granted_at,send_until)
          SELECT $1,$2,$3,$4,$5,$6,$7,stamp,cutoff FROM send_window WHERE cutoff > stamp
          RETURNING granted_at::text AS granted, floor(extract(epoch FROM send_until-clock_timestamp())*1000)::float8 AS remaining`,
        [...leaseKey(lease), attempt.id, lease.owner, attempt.requestSha256, invocationRemainingMs, horizon]);
        if (!permit) return { kind: "blocked" };
        await client.query(`UPDATE vat_durable.job SET permits=permits+1,
          manual_until=NULL, manual_request_sha256=NULL,
          first_permit_at=coalesce(first_permit_at,$3::timestamptz),
          continuation_id=CASE WHEN first_permit_at IS NULL THEN $4 ELSE continuation_id END,
          continuation_until=CASE WHEN first_permit_at IS NULL
            THEN $3::timestamptz+$5::integer*interval '1 millisecond' ELSE continuation_until END
          WHERE (binding_id,id)=($1,$2)`, [...jobKey(lease), permit.granted, policy?.id ?? null, policy?.windowMs ?? null]);
        await client.query(`UPDATE vat_durable.series_order o SET dispatch_high_water=greatest(o.dispatch_high_water,j.revision)
          FROM vat_durable.job j WHERE (j.binding_id,j.id)=($1,$2)
          AND (o.binding_id,o.series_id)=(j.binding_id,j.series_id)`, jobKey(lease));
        return { kind: "confirmed", remainingMs: permit.remaining };
      }, databaseBudgetMs);
    },
    reconcileDispatch(lease, scope, attempt, databaseBudgetMs) {
      return transaction(async client => {
        // Holding the same family and job locks serializes this fresh read with an uncertain COMMIT.
        const row = await lockLease(client, lease, scope);
        if (!row || row.preflightEpoch !== lease.epoch) return { kind: "blocked" };
        const existing = await previousAttempt(client, lease);
        if (!existing) return { kind: "rolled_back" };
        return existingPermit(existing, lease, attempt);
      }, databaseBudgetMs);
    },
    finish(lease, scope, result) {
      return transaction(async client => {
        if (result.kind === "quarantine" && scope.bindingIds.includes(lease.bindingId)) {
          await admissionHeld(client, lease.bindingId, "update");
        }
        const row = await lockLease(client, lease, scope);
        if (!row) return false;
        const attempt = await previousAttempt(client, lease);
        if (attempt && (attempt.id !== result.attemptId || attempt.outcome !== "pending" || attempt.owner !== lease.owner)) return false;
        if (!attempt && result.attemptId !== undefined) return false;
        if (result.kind === "delivered") {
          const { job, binding } = await load(client, lease, row);
          if (!attempt || attempt.digest !== job.envelope.frozen?.requestSha256) return false;
          await verifyStoredJob(binding, job);
          const completed = await one<{ acceptedAt: string }>(client, `UPDATE vat_durable.job SET state='delivered',
            lease_owner=NULL, lease_until=NULL, worker_reason=NULL, manual_until=NULL, manual_request_sha256=NULL
            WHERE (binding_id,id)=($1,$2) AND lease_until > clock_timestamp()
            RETURNING to_char(clock_timestamp() AT TIME ZONE 'UTC', '${receiptTimestampFormat}') AS "acceptedAt"`, jobKey(lease));
          if (!completed) return false;
          const receipt = { ...result.receipt, acceptedAt: completed.acceptedAt };
          await recordReceipt(client, binding, job, receipt, {
            id: attempt.id, generation: lease.generation, epoch: lease.epoch, requestSha256: attempt.digest,
          });
          return true;
        }
        const ambiguous = result.kind === "unknown" || (result.kind === "retry" && result.ambiguous === true);
        const uncertain = row.uncertain || ambiguous;
        const retryAt = result.kind === "retry" ? row.now + result.delayMs : Number.POSITIVE_INFINITY;
        const retryDelayValid = result.kind === "retry" && Number.isSafeInteger(result.delayMs) &&
          result.delayMs > 0;
        const canRetry = retryDelayValid && !row.manualOnly && row.preflights < scope.execution.preflightStarts && row.permits < scope.execution.postPermits &&
          retryAt < outcomeHorizon(row, scope, lease.bindingId, uncertain);
        const state = result.kind === "quarantine" ? "quarantined" : canRetry ? "retry_scheduled" :
          uncertain ? "outcome_unknown" : "needs_attention";
        const completed = await one(client, `UPDATE vat_durable.job SET state=$3, uncertain=$4, lease_owner=NULL, lease_until=NULL,
          manual_until=NULL, manual_request_sha256=NULL, next_due_at=coalesce($5,next_due_at), retry_ordinal=retry_ordinal+CASE WHEN $7 THEN 1 ELSE 0 END,
          worker_reason=$6 WHERE (binding_id,id)=($1,$2) AND lease_until > clock_timestamp() RETURNING id`,
        [...jobKey(lease), state, uncertain, retryDelayValid ? new Date(Math.min(retryAt, ageEnd(row, scope))) : null, result.reason, canRetry]);
        if (!completed) return false;
        if (result.kind === "quarantine") await holdAdmission(client, lease.bindingId);
        if (attempt) await client.query("UPDATE vat_durable.dispatch_attempt SET outcome=$2 WHERE id=$1",
          [attempt.id, ambiguous ? "unknown" : "rejected"]);
        return true;
      });
    },
  };
}

/** Commit the scoped receipt and accepted attempt inside the caller's guarded transaction. */
export async function recordReceipt(client: PostgresClient, binding: TrustedBinding, job: StoredJob,
  receipt: DeliveryReceipt, attempt: ReceiptAttempt): Promise<void> {
  const digest = await receiptSha256(binding, job, receipt, attempt);
  await client.query(`INSERT INTO vat_durable.receipt
    (binding_id,job_id,remote_id,http_status,result,accepted_at,attempt_id,integrity_version,integrity_sha256)
    VALUES ($1,$2,$3,$4,$5,$6,$7,1,$8)`,
  [binding.id, job.jobId, receipt.id, receipt.httpStatus, receipt.result, receipt.acceptedAt, attempt.id, digest]);
  await client.query(`UPDATE vat_durable.dispatch_attempt SET outcome='accepted' WHERE id=$1`, [attempt.id]);
}
