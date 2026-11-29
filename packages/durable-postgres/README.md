# VAT Engine Durable PostgreSQL adapter

Run the explicit `await storage.migrate()` with the consuming application's migration role against
an application-owned PostgreSQL 18 database. Schema `vat_durable` version 3 requires UTF-8, a single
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
pending the reviewed retention policy. This milestone has no purge or compaction.
Compacted records return `unsupported_record` on reads, repeat admission and dependency validation
until an independently verifiable format is implemented. Corrupt and unsupported records are
preserved for reconciliation. Use scoped
application storage, network/TLS settings, encrypted backups and restricted access for business facts.

From the SDK repository, install the locked root tooling with `npm ci --ignore-scripts`, then run
`bash scripts/test-durable.sh`. The test runner starts a disposable PostgreSQL 18 instance and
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

Stop existing processes during the migration. Mixed-version operation, production rollback and
backup recovery are separate qualifications.

The worker uses the adapter outside application transactions. Supply the same execution limits
across workers of the logical queue. The first claim persists the limits, and incompatible
settings cause further claims by that worker to fail closed. Claims and renewals acquire the
same slot guard in generation → slot → family → job order. The claimant checks family occupancy
again under the family guard. Use audited migration and runtime
roles. In addition to enqueue permissions, the worker runtime needs to read the binding, job,
ordering and receipt relations, lock generation and family rows, update execution state, write dispatch
attempts and insert validated receipts through the adapter. The worker holds no connection across credential
resolution, retry delay or HTTP. PostgreSQL time controls lease expiry, due work and send
permits, while the worker also enforces its own monotonic invocation deadline.
[PostgreSQL row locking](https://www.postgresql.org/docs/18/sql-select.html)
