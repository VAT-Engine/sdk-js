# VAT Engine Durable PostgreSQL adapter

`@vat-engine/durable-postgres@0.1.0-alpha.3` is the reference adapter for application-owned
PostgreSQL 18. It requires `@vat-engine/durable@0.1.0-alpha.3` and a pool supplied by the application.

## Installation

Once both exact versions are available in the npm registry and their release integrity is verified,
install the pair in the consuming application.

```sh
npm install @vat-engine/durable@0.1.0-alpha.3 @vat-engine/durable-postgres@0.1.0-alpha.3
```

For local installation, verify both tarballs against the approved release checksum manifest first.

```sh
npm install --ignore-scripts ./vat-engine-durable-0.1.0-alpha.3.tgz ./vat-engine-durable-postgres-0.1.0-alpha.3.tgz
```

Gate B acceptance for the historical
`0.1.0-alpha.2` archives is recorded separately. [Gate B evidence](https://github.com/VAT-Engine/sdk-js/blob/main/MD/GATE_B_QUALIFICATION.md)

## Database setup

Run the explicit `await storage.migrate()` with the consuming application's migration role against
an application-owned PostgreSQL 18 database. Schema `vat_durable` version 5 requires UTF-8, a single
authoritative primary, logged tables, `fsync=on`, `full_page_writes=on` and
`synchronous_commit=on`. Use a separate runtime role with schema USAGE, SELECT on all adapter
relations, INSERT on binding, series, series_order and job, and the minimum column UPDATE privileges
needed by PostgreSQL for row locks. The reference adapter takes row locks on binding, series and
series_order. Keep DDL and direct application access to queue rows restricted. Use a finite
connection-acquisition timeout on the supplied pool and keep durability settings stable through each
transaction. Arrange backup, restore and reconciliation under the application’s operating procedure.

```ts
import { Pool } from "pg";
import { createDurableQueue } from "@vat-engine/durable";
import { createPostgresStorage } from "@vat-engine/durable-postgres";

const pool = new Pool({ connectionTimeoutMillis: 5000 }); // Application-owned connection settings.
const storage = createPostgresStorage(pool);
const queue = createDurableQueue(storage);

// Once, from independently authorized configuration and with the application migration role.
// await createPostgresStorage(migrationPool).migrate();
const binding = await queue.enrollBinding({
  baseUrl: operatorVerifiedUrl,
  contextId: independentlyTrustedContextId,
  environment: "production",
  credentialRef: "ref:secrets/test-merchant",
  maxRetainedJobs: 100_000,
});

// The application's sale and its durable admission share this physical transaction.
const client = await pool.connect();
try {
  await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
  await client.query("SET LOCAL lock_timeout = '5s'");
  await client.query("SET LOCAL statement_timeout = '15s'");
  await saveApplicationSale(client, businessEvent);
  const local = createDurableQueue(storage.inTransaction(client));
  const provisional = await local.enqueue(binding.id, capturedCoreIntent);
  const commit = await client.query("COMMIT");
  if (commit.command !== "COMMIT") throw new Error("Commit was not confirmed");
  console.log(provisional.jobId);
} catch (error) {
  client.release(true);
  throw error; // Resolve an uncertain application COMMIT from its own transaction identity.
}
client.release();
```

The example's application functions capture business facts and own the transaction's commit identity.
Use a checked-out client and await each operation before issuing another on that client. The caller
sets positive `lock_timeout` and `statement_timeout` up to 5s and 15s respectively. Session defaults
or stricter transaction-local values are accepted. The adapter checks both limits within each
savepoint and leaves caller settings intact. A failed SDK statement rolls back to that savepoint
when the connection remains usable. A returned job stays provisional until the caller commits.
These PostgreSQL limits govern lock waits and individual statements. The application owns the
overall transaction and any client-side deadlines.
[PostgreSQL timeout settings](https://www.postgresql.org/docs/18/runtime-config-client.html)

For a separate application database, write an outbox row with an immutable captured intent in the
business transaction. For example, the application can store a versioned intent as text beside the business
row, then forward it after commit:

```ts
// In the application's business transaction.
await businessTx.query(
  "INSERT INTO app_outbox (id, binding_id, encoding_version, intent_text) VALUES ($1, $2, $3, $4)",
  [eventId, binding.id, 1, encodeCapturedIntent(capturedCoreIntent)],
);

// Later, in the relay. Load only committed rows and preserve source order within each series.
const intent = decodeCapturedIntent(outboxRow.encoding_version, outboxRow.intent_text);
const admitted = await queue.enqueue(outboxRow.binding_id, intent);
await businessDb.query("UPDATE app_outbox SET sdk_job_id = $2 WHERE id = $1", [outboxRow.id, admitted.jobId]);
```

The encoding functions belong to the application. Store bigint as exact decimal text and restore it
by the captured schema. Keep the binding and intent unchanged on every attempt. If an acknowledgement
is lost before the outbox is marked forwarded, repeat with the same input.

Capacity limits apply per enrolled binding and count retained jobs, including delivered identities.
The reference design intentionally keeps receipt, revision and original-sale facts indefinitely
under the retention policy. Integrity-checked payload compaction is opt-in and retains all
admission and dependency mappings. Corrupt and unsupported records are held for reconciliation.

From the SDK repository, install the locked root tooling with `npm ci --ignore-scripts`, then run
`bash scripts/test-durable.sh`. The test runner uses the reviewed JS-10 revision from local Git history, starts a disposable PostgreSQL 18 instance and
controlled HTTPS peers. It uses independently installed npm archives and a disposable test
certificate generated with OpenSSL.

## Worker storage

Run the explicit migration before starting workers. Version 2 adds lease, attempt and scheduling
state. Version 3 links each new receipt to its scoped accepted attempt and stores a versioned
integrity digest. Both preserve immutable enqueue bytes. The reader verifies the digest against
the binding, job, accepted attempt, frozen request digest and all receipt fields, including the
UTC acceptance time at PostgreSQL precision. Pre-existing receipts without proof are preserved
and return `unsupported_record`. The migration never constructs proof from legacy rows.
The digest detects inconsistent persisted data. Database roles must protect the receipt and its
integrity evidence from intentional modification.

Version 4 adds sealed compaction metadata, operator audit records and restore fencing. Version 5
adds a logged admission guard per binding and carries forward any recorded quarantines. It keeps the
version 1 comparison format and reads serializers 1 and 2. Serializer 2 uses canonical key order
for fresh wire bodies. Dispatch of already-frozen requests uses their stored bytes and semantic
headers. Read the upgrade and restore procedures before changing the software or database.

The worker uses the adapter outside application transactions. Supply the same execution limits
across workers of the logical queue. The first claim persists the limits, and incompatible
settings cause further claims by that worker to fail closed. Claims and renewals acquire the
same slot guard. Claims take the generation, slot, binding admission guard, family and job
locks in that order. Enqueue takes the admission guard before the binding capacity row and
family. Quarantine takes the exclusive admission guard before the family and job. The claimant
checks current eligibility, predecessors and family occupancy under lock before updating any
attempt or job. Use audited migration and runtime
roles. In addition to enqueue permissions, the worker runtime needs to read the binding, job,
ordering and receipt relations, lock generation and family rows, update execution state, write dispatch
attempts and insert validated receipts through the adapter. The worker holds no connection across credential
resolution, retry delay or HTTP. PostgreSQL time controls lease expiry, due work and send
permits, while the worker also enforces its own monotonic invocation deadline.
[PostgreSQL row locking](https://www.postgresql.org/docs/18/sql-select.html)

## Health, holds and recovery actions

Use a restricted pool on the authoritative primary with row-lock privileges for `operations.inspect({ bindingId, jobId })`,
`operations.listJobs(bindingId, { after, limit })` and `operations.statistics(bindingId, scanLimit)`.
List pages contain at most 100 persisted summaries ordered by local job ID. Pass the returned
`next` as `after`. Run `inspect` for individual integrity verification. Statistics summarize up to
10,000 rows from one binding and signal truncation. A truncated count represents only the sampled
records. `oldestPendingAgeMs` is elapsed time since the oldest sampled job that has yet to reach
`delivered`, including waits, leases, permanent failures, uncertain outcomes and quarantined jobs.
It uses PostgreSQL statement time and returns `null` when the sample contains no pending jobs,
including an empty binding. Future enqueue timestamps yield zero. A truncated sample can miss
older pending jobs. Run metrics collection at a bounded frequency. Aggregate by state and reason. Keep local
job IDs out of metric labels and store detailed evidence privately. `dispatchPaused` reports a
restore hold even when no jobs exist.

- Treat `needs_attention` with `remote_rejected` as a permanent failure for this immutable intent.
  Inspect the cause in the application's authorized records. A conflicting revision, invalid facts,
  locked period or exhausted budget stays held. Resolve business corrections through the application
  with an authorized economic revision. Keep dependent jobs behind the unresolved predecessor.
- For a recoverable preflight hold such as a rotated key, verify the replacement belongs to the
  same binding and then call `operations.retry({ bindingId, jobId }, action)`. Worker checks both
  context and full scope on the next invocation. Missing historical facts require operator review
  of immutable intake and stay paused.
- For `outcome_unknown`, first gather independently authorized CORE evidence of the complete accepted
  facts. Match the exact binding, job, attempt, request digest, UUID, revision, source profile,
  event type and supply date before calling `operations.reconcile`. A partial supply read alone
  cannot prove the accepted payload. The application owns and protects full evidence. If the match
  cannot be established, retain the hold and block dependents.
- An application operator who has independently verified a safe continuation window can use
  `operations.retry({ bindingId, jobId, replay: { requestSha256, until } }, action)` once per
  decision. Supply an ISO UTC cutoff, including milliseconds, for the original reviewed request.
  The worker checks time, ordering, the remaining original preflight and POST budgets, and the
  frozen digest. The authorization is consumed when the permit commits. Any new ambiguous outcome
  waits for a new explicit decision. Treat the cutoff as application policy. Acknowledged backend
  retention and supported continuation require deployment-specific evidence.
- Corrupt, unsupported or unverifiable jobs fail reads and repeat admission. Due jobs are held
  by the worker before credential resolution or dispatch. `inspect` identifies integrity failures
  without modifying data. An authorized operator can persist the hold using `operations.quarantine`,
  including for settled or blocked records. Persisting quarantine also sets `admissionHeld` for
  that binding in the same transaction. Enqueue returns `admission_held` until release. Workers and
  operators preserve the original job, receipt and attempt evidence. Other bindings can continue.
  Integrity errors from read-only inspection are signals to investigate and persist quarantine.
  The guard protects admission after detected, recorded corruption. Database access controls and
  trusted backups remain necessary.
- Use `releaseAdmissionHold(bindingId, action)` only after reviewing and reconciling the binding's
  identities, ordering and attempts against authoritative records. The adapter checks all retained
  jobs in bounded pages under the guard and rejects release on an integrity or consistency failure.
  Verification and release use a 30-second PostgreSQL transaction timeout.
  It records the operator action and releases admission in one commit. Individual quarantined
  jobs stay held. Review or restore missing history before release.

For each mutation pass `{ actionId, actorId, evidenceId }` using opaque application UUIDs. The
application must authenticate and authorize each operator, affirm the scope of their evidence and
retain the underlying records independently. Configure the application so the HTTP worker has no
operator authorization. Where applicable use separate pools and roles for queue processing,
operational inspection, operator commands and schema migration. Retain audit INSERT and minimal
read privileges for permitted operators. Grant the necessary row locks on `admission_guard`,
INSERT for enrollment and UPDATE of the hold for worker and operator commands. Keep direct audit
UPDATE and DELETE and DDL unavailable
to normal runtime roles. Grant narrowly scoped updates and row locks for the selected commands.
Repeat an action with the same ID and arguments after an unknown local acknowledgement. Changing
arguments under the same action ID fails closed. Recovery actions never create an HTTP
dispatch permit themselves.

## Upgrade and rollback

1. Pause application queue writes and outbox relay. Stop and drain all senders, revoke their
   ability to reconnect, verify leases have expired, and retain the current package archives and
   a tested consistent backup. Audit any granted permit without an acknowledgement.
2. Run `migrate()` with the new pair of packages on the single authoritative primary. Transactional
   DDL, the migration lock and a generation update keep the schema transition atomic. The migration
   rejects a live lease. An interrupted migration before commit leaves the old format intact.
   Verify the version on the primary after an unknown migration commit. The supported path is a
   coordinated stop, migrate and restart. Keep old readers and writers stopped during the transition.
3. Verify immutable intent and request digests, expected generation, audit and representative reads.
   Restart the new version with the same execution policy. Review unknown outcomes under the
   original timing and retry budgets.

Before a failed upgrade commits, the old package pair can resume on the unchanged schema after
authoritative version verification and lease reconciliation. After schema v5 commits, earlier package pairs reject the database. Recover forward with compatible binaries. Restoring an earlier snapshot
is disaster recovery and requires the reconciliation below. Never downgrade a live queue, run mixed
worker versions, or discard records written after the rollback point.

## Backup, restore and compaction

Back up the application records, immutable outbox and queue together when they share a database.
For separate databases retain a consistent outbox reference and independently verified recovery
cutoffs. Use protected storage, retention and encryption for transactional data, role definitions
and backups. Test restores with disposable credentials on an isolated PostgreSQL 18 primary.
The integration runner uses `pg_dump -Fc` and `pg_restore --exit-on-error --single-transaction`
against fresh databases. The production application owns its backup choice, WAL retention,
capacity qualification and recovery procedures.
[PostgreSQL 18 pg_dump](https://www.postgresql.org/docs/18/app-pgdump.html) ·
[PostgreSQL 18 pg_restore](https://www.postgresql.org/docs/18/app-pgrestore.html)

1. Fence the old primary, clients, outbox relay and HTTP senders externally. Drain outstanding
   requests or record all potentially spent permits. Revoke old processes' access to the recovery
   target before restoring. A logical backup contains the old generation and may predate network
   effects. A database fence cannot retract an HTTP request already in flight.
2. Restore from a trusted backup into an isolated target. Migrate it if necessary with the same
   external isolation. Call `operations.beginRecovery(action)` before granting any runtime access.
   It rotates the generation, blocks new admission and dispatch, moves pending attempts to unknown,
   and holds unresolved jobs without rewriting payloads. The action ID identifies the recovery.
3. Compare with retained external outbox, permit and CORE evidence from the restore cutoff onward.
   Reconcile confirmed effects whose exact permit and frozen request survive on the new primary.
   For a job confirmed never dispatched, including after the backup cutoff, use
   `reviewRestoredJob(target, "verified_unsent", action)`. Undetermined effects can stay held with
   `"hold"`. All receipts and attempt history remain available for review under their original
   binding. Retained unknown outcomes cannot unblock dependents.
4. Recover identities and attempt history absent from the backup from the authoritative database
   or sufficiently recent WAL before releasing the queue. Compare against the application's own
   ledger. The adapter cannot infer work missing from a backup or reconstruct a lost permit. If
   current authoritative state or absence of financial effects cannot be established, keep the
   queue paused. Do not re-enqueue unmatched identities and reuse stale job IDs.
5. Once independently reviewed, record the reconciliation evidence and call
   `completeRecovery(recoveryId, action)`. It refuses release if restored jobs still need
   classification. Binding admission holds restored from the backup remain in force. When the
   snapshot predates a recorded hold, carry its review forward using authoritative evidence before
   releasing global recovery. Then bring up only the new writers and senders. A lease from the earlier
   generation cannot renew, obtain another permit or commit on the restored primary. Automatic
   HA failover lies outside this reference topology.

For reviewed retention decisions, `operations.compact` removes logical body fields from a verified
delivered job. The versioned proof covers binding, job ID, normalized identity, original-sale facts,
intent and request digests and the receipt proof. The receipt proof independently binds the accepted
attempt and response. Keep both proofs, receipts, the series high-water mark and identity mapping.
Compaction leaves the retained job counted against capacity. Configure storage accordingly. Older
backups and PostgreSQL storage may still contain removed values. Treat them according to the
application's protected backup and retention policy. Automatic identity and receipt deletion is
disabled.
