# Gate B qualification — JavaScript and TypeScript

**Status:** Preparation and local qualification. Hosted qualification, independent packed consumer
acceptance and final owner approval are pending. The reference scope is committed sales, refunds
and corrections through CORE, with application-owned, single-primary PostgreSQL 18.
[Adapter](../packages/durable-postgres/README.md) · [Queue](../packages/durable/README.md)

## Candidate identities

Both durable packages are private candidates at `0.1.0-alpha.2`. Build from the accepted SDK main
`885fb8c400a3e82601f71c4d976382abdeabffc0`, tree `4878bdb57371e34f71794f2f527631bb53f86b42`.
Database schema v5 reads serializers 1 and 2. The CORE OpenAPI SHA-256 is
`55486627750498566b07bfb09941ffaea5772fe06657879ce6793c86f8d0502e`. The public
canonical artifact and the generated artifact at the observed DEVELOP revision matched this pin.
[SDK PR #26](https://github.com/VAT-Engine/sdk-js/pull/26) · [Merged Verify](https://github.com/VAT-Engine/sdk-js/actions/runs/46277643704) ·
[Merged CodeQL](https://github.com/VAT-Engine/sdk-js/actions/runs/46277643595) ·
[Canonical OpenAPI](https://vat-engine.app/openapi.yaml)

| Archive | SHA-256 |
| --- | --- |
| `vat-engine-durable-0.1.0-alpha.2.tgz` | `b6db7cc33d2ca05a40ec0715ca3a3c906bc5ada2b009e18619449c163a05941b` |
| `vat-engine-durable-postgres-0.1.0-alpha.2.tgz` | `6bdf0f9890ac580467d1799606ff38af1fe67a7a25ee58b453596bd6039c1b87` |
| `vat-engine-sdk-0.1.0-rc.3.tgz` | `e0ecfacd050d6a31269756e704bcc60562f23c9f42a2656b86b4bb457c76ec38` |

## Requirements and evidence

| Shared standard | Evidence for this candidate | Remaining gate |
| --- | --- | --- |
| Gate A direct CORE, exact financial values, authentication, errors, timeouts, retry isolation, pagination and downloads | The accepted Direct RC.3 archive reproduces byte-for-byte. The operation set, contract, runtime and distribution are identical. [Gate A acceptance](GATE_A_EVIDENCE.md#final-owner-acceptance) | Direct evidence applies to the same artifact. |
| §4 strict binding and verified assertion | Accepted worker cases verify no credential change within an invocation, credential rotation between invocations, account, data environment and scope denial, zero POSTs on failed preflight, and known HTTP error handling. Existing authorized Gate A evidence covers the deployed CORE assertion across account and environment. [Worker suite](../test/durable/worker.test.mjs) · [Hosted CORE scope](GATE_A_EVIDENCE.md#approved-js-07-hosted-acceptance-scope) | Exercise the final durable package on the approved hosted binding and observe SDK preflight and backend rejection separately. |
| §7 persistent admission, outbox, normalized identity and exact facts | Merged JS-09 through JS-11 verifies app-owned transactions, offline/process/database restart, both local COMMIT outcomes, concurrent normalization and dedupe, upper UTF-8 bounds, exact int64, same-revision conflict and historical country facts. The merchant consumer commits its ledger row and queue intent in one transaction and exercises lost caller acknowledgement. [Enqueue suite](../test/durable/postgres.test.mjs) · [Merchant app](../test/gate-b/consumer.mjs) | Confirm the approved hosted cases retain the authorized Source Profile and explicit transaction-time facts. |
| §7 leases, budgets, scheduling, ordering and correction dependency | Accepted worker evidence covers stale epochs and generation, shared claims and renewal, capped retry, Retry-After, exact bytes, strict per-attempt context, POST permit reconciliation, independent families and blocked predecessors. [Worker suite](../test/durable/worker.test.mjs) | Verify on the reference topology within the approved hosted scope. |
| §7 lost remote acknowledgement, duplicate receipt and refund | Accepted packed A-to-B test commits sale at the controlled peer, loses the reply, recovers the same job under a new serializer and sends the original bytes; backend model returns the original UUID and links the refund. The merchant pilot uses an explicitly audited one-shot retry with default automatic ambiguity handling. [Operations suite](../test/durable/operations.test.mjs) · [Merchant pilot](../test/gate-b/pilot.test.mjs) | Verify one retained hosted revision at the original UUID, exact duplicate on approved continuation and one dependent refund. Independent reporting and persistence evidence required. |
| §7 upgrade, rollback, storage failure, restore, retention and quarantine | Accepted PostgreSQL tests cover unknown format, corruption, capacity, migration process death, exact identity through migration, rejection of old binaries, backup/restore, generation fencing, admission hold, stale claims and independently verified receipt compaction. [JS-11 evidence](IMPLEMENTATION_PLAN.md#js-11--failure-handling-upgrades-and-operations) | Application operators own real backup capacity, recovery cutoffs and reconciliation of work absent from a snapshot. |
| §8 status, metrics and sanitized diagnostics | Job status, bounded state counts and oldest pending age, typed holds, audit records, attempt counters, observer isolation and redaction are exercised at the accepted tree. [Operator guide](../packages/durable-postgres/README.md#health-holds-and-recovery-actions) | Independent reviewer verifies usable operational evidence and sanitization in the pilot. |
| §9 shared tests and extended outages | Contract and durable v1 corpus, accepted PostgreSQL/HTTPS suite and separate packed merchant pilot with 75- and 200-second real wall-clock preflight outages, bounded Retry-After bursts and successful drain. [Fixtures](../contract/durable/v1/README.md) · [Local runner](../scripts/test-gate-b.sh) | Hosted network fault execution requires separate approval. Required wall-clock evidence uses controlled local peers. |
| §9 security and §10 standalone distribution | Merged-main CodeQL and both exact-head Codex reviews passed. Independent local project installs both digest-checked archives with lifecycle scripts disabled and checks ESM, CommonJS and strict NodeNext. Baseline suites cover Node 22, 24 and 26. | Independent application reviewer signs off against both archive hashes. Publication requires separate owner approval. |
| §11 hosted finance and reporting | Existing Gate A evidence explains the CORE positive control and independent ledger observation. The merchant peer models commits and deduplication for local tests. | Compare hosted sale and correction UUIDs, revisions and decimal minor units, Customer VAT status and filing-prep projection through authorized CORE GETs and independent scoped read-only observation. |

## Local packed application

The runner builds the three archives from a Git archive of the accepted source. It verifies the
digests before installing the two durable packages in a standalone project with a locked
node-postgres dependency. It uses a disposable loopback PostgreSQL 18.7 container and transient
HTTPS certificates. Run with npm 11.20.0, any supported Node.js major, Docker and OpenSSL, in a
checkout with the accepted merge in its local Git history. The application uses the default
backoff ceiling of five minutes, and the peer sends Retry-After of 20 seconds. The drain
observation window allows persisted backoff after the peer becomes ready. It imposes a finite
limit derived from the configured ceiling and invocation deadline. The worker instances are
drained after all outage jobs settle. Separate worker instances on the same store exercise
the subsequent lost-response and credential rotation drill, with its own one-shot approval.

```sh
bash scripts/test-gate-b.sh
```

To retain the three tarballs, pass an empty directory outside the checkout. Record Node, npm,
PostgreSQL, the exact revision and archive digests with the test output. The wall-clock run takes
several minutes. An independent reviewer can install both retained tarballs themselves, repeat
the procedure and report against the exact hashes above. Sign-off should cover the consumer's
install, authentication handoff, exact int64 fields, failure and recovery behavior, outbox
transaction, API usability and the operations guide.

## Hosted approval boundaries

Prepare one named consuming application, authorized isolated DEVELOP operational and sandbox
contexts, synthetic Source Profiles, two same-context full credentials for rotation, one
independent account and a separately approved read-only observer. Retain all real contact,
account, binding, credential, trace and ledger evidence in approved private storage.

Continuation requires a verified target build, stable binding and absence of changes to the
retained revision, replay semantics or recovery history. The proposed demonstration is one audited
exact-byte replay after the original remote effect has been independently established. Ambiguous
automatic continuation remains disabled by default. A local age limit is a client-side scheduling
limit. The CORE contract specifies duplicate semantics while the matching revision is retained.
Authorization, observation and final acceptance are separate owner decisions. [Supply ADR](decisions/0004-durable-supply-intent-and-dispatch.md) ·
[Pinned operation](../contract/openapi.yaml)

The stable readiness surface remains the accepted Direct scope. The durable reference topology
has one PostgreSQL primary and coordinated restore with external fencing. Production HA failover,
a server replay lifetime, eligibility for statutory filing, and automatic deletion of identity or
receipt history are outside the qualified guarantees.
