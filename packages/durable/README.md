# VAT Engine Durable

`@vat-engine/durable` is an opt-in server-side enqueue API for CORE committed supplies. It uses a
storage adapter supplied by the application. This version is `0.1.0-alpha.3`. Its matching
PostgreSQL 18 reference adapter is `@vat-engine/durable-postgres@0.1.0-alpha.3`.
Keep using the independent Direct SDK for immediate requests.

## Installation

Once both exact versions are available in the npm registry and their release integrity is verified,
install them in the consuming application to use the reference adapter.

```sh
npm install @vat-engine/durable@0.1.0-alpha.3 @vat-engine/durable-postgres@0.1.0-alpha.3
```

For local installation, verify both tarballs against the approved release checksum manifest first.

```sh
npm install --ignore-scripts ./vat-engine-durable-0.1.0-alpha.3.tgz ./vat-engine-durable-postgres-0.1.0-alpha.3.tgz
```

Gate B acceptance for the historical
`0.1.0-alpha.2` archives is recorded separately. [Gate B evidence](https://github.com/VAT-Engine/sdk-js/blob/main/MD/GATE_B_QUALIFICATION.md)

Enroll a binding using a destination and context identity verified by a trusted operator. Give the
binding a non-secret application alias such as `ref:secrets/vat-merchant-a`. The application owns
enrollment authorization and access to the queue. The queue accepts the operational data environment
`production`, which is also reported by DEVELOP operational credentials. Treat the exact enrolled base
URL, including its path prefix, as part of the identity.

Use the verified binding ID to enqueue sales and corrections. Supply bigint or safe integer values
for int64 fields. A correction supplies a local `saleJobId` for the exact original sale revision.
Capture source facts, including supplier establishment and dispatch, when recording the business event.
An omitted or effectively blank country leaves the job in `needs_attention`. The check uses the
CORE whitespace and assigned ISO alpha-2 rules. Invalid country input is rejected. Supplied values
remain unchanged in the immutable intent, and enqueue never looks up mutable Source Profile defaults.
A correction whose sale has no receipt enters `waiting_dependency` once its historical facts are
complete.

Enqueue issues zero API calls. An identical normalized intent returns the original job and retained
status even at capacity. On `local_outcome_unknown`, retry exactly the same intent on the authoritative
writer. Persist the identity and payload in the application's own transaction or outbox if an
application restart must reconstruct that retry. Use the error code for diagnostics and keep input
bodies, credential aliases and durable database contents in the application’s private storage.

JavaScript strings must already have been decoded from valid UTF-8. Decode bytes with a fatal UTF-8
decoder before constructing the input. JavaScript strings with unpaired surrogates are rejected.

## Run the worker

```ts
import { createDurableWorker } from "@vat-engine/durable";

const worker = createDurableWorker(storage, {
  bindingIds: [binding.id],
  resolveCredential: (reference, signal) => applicationSecrets.read(reference, { signal }),
  onDiagnostic: ({ jobId, reason }) => applicationLogger.info({ jobId, reason }),
});

worker.start();
// At shutdown, stop new claims and drain for up to 10 seconds.
const { drained } = await worker.stop(10_000);
```

Use an application-owned resolver that returns the API key for the enrolled reference and honors
cancellation. The worker resolves and verifies a fresh credential for each invocation, uses the
same credential and enrolled assertion on the POST, and never stores the key. Each committed
permit authorizes at most one SDK send of the frozen request. Job receipts represent CORE
acceptance. The same family is serialized, and a correction waits for the exact original
sale receipt before freezing its UUID.

The approved defaults allow four concurrent claims across workers, 20 preflights and 10 committed
permits per job, 24 hours of automatic job age, and 30 seconds per invocation. A 60-second lease
renews every 15 seconds. Retry delays are persisted with jitter and respect a valid Retry-After
within the applicable horizon. A confirmed receipt settles an attempt, and an ambiguous send
preserves its uncertainty across restarts. Once the shutdown bound expires, active invocations
are cancelled. Already handed-off HTTP requests can still have an unknown outcome.

Automatic replay after ambiguity defaults off. A continuation policy must be explicitly reviewed
for the deployment, binding, contract and replay window. The window is an application safety
bound. HTTP 429 can schedule a bounded retry with Retry-After. The worker permits continuation
after a lost response, the pinned transient HTTP 503 response, or a malformed expected receipt
only within the reviewed policy. Permanent or undocumented HTTP outcomes, redirects and
contradictory context stop automatic delivery and retain any uncertainty. The backend provides
no replay TTL. The integration corpus uses a synthetic continuation policy against a local
peer. A normal application should treat `outcome_unknown` as requiring reconciliation. Gate B qualified an explicitly authorized, independently verified one-shot manual replay in
the scoped hosted pilot. Keep automatic ambiguous continuation disabled by default. See
[qualification and limits](https://github.com/VAT-Engine/sdk-js/blob/main/MD/GATE_B_QUALIFICATION.md) and the [adapter guide](https://github.com/VAT-Engine/sdk-js/blob/main/packages/durable-postgres/README.md).

## Inspect and recover a durable job

An adapter can expose the `DurableOperations` interface. The PostgreSQL reference adapter exposes
it as `storage.operations`. Job status and bounded statistics contain only local job IDs, counters,
timestamps, states and enumerated reasons. Keep operator actions behind the application's own
role and binding checks. Use stable action IDs and opaque audit references. The SDK writes
the action and its state change in one local transaction.

Worker retry policy and strict context verification still apply. Permanent remote rejections
require their cause to be understood before recovery. Unknown effects require a verified receipt
or a reviewed, one-shot replay of the exact frozen request within its supported window.
Manual recovery preserves the existing binding, request digest, revision, dependencies, original
send history and remaining budget. See the reference adapter guide for operator and recovery steps.

[Durable sale and dependent correction example](https://github.com/VAT-Engine/sdk-js/blob/main/MD/WORKFLOWS.md#durable-sale-and-partial-refund)
