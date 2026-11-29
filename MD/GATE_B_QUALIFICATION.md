# Gate B qualification — JavaScript and TypeScript

**Status:** JS-12 and Gate B accepted by the owner on 2026-11-29 for the exact archives below.
The scope is CORE committed supplies and corrections on application-owned, single-primary
PostgreSQL 18. Separate approval is required for registry publication.
[Adapter](../packages/durable-postgres/README.md) · [Queue](../packages/durable/README.md)

## Accepted identities

The package source is SDK main `885fb8c400a3e82601f71c4d976382abdeabffc0`, tree
`4878bdb57371e34f71794f2f527631bb53f86b42`. Database schema v5 reads serializers 1 and 2.
The CORE OpenAPI SHA-256 is `55486627750498566b07bfb09941ffaea5772fe06657879ce6793c86f8d0502e`.
The canonical public artifact and the generated artifact for the qualified DEVELOP build match
that pin. [SDK PR #26](https://github.com/VAT-Engine/sdk-js/pull/26) ·
[Canonical OpenAPI](https://vat-engine.app/openapi.yaml)

The JS-12 head `0ccc468508ed7f735994cb80125cfde20bf41e60` and merge
`3d7c6ef15417d7ef3c06a1a26c692ef32ec3e181` match tree
`b959451177a413481fa18ff57a762a13d863b59d`. All 11 merged-main Verify jobs and three CodeQL analyses passed.
[SDK PR #27](https://github.com/VAT-Engine/sdk-js/pull/27) ·
[Merged Verify](https://github.com/VAT-Engine/sdk-js/actions/runs/46280436641) ·
[Merged CodeQL](https://github.com/VAT-Engine/sdk-js/actions/runs/46280436849)

| Package | Qualified archive SHA-256 |
| --- | --- |
| `@vat-engine/sdk@0.1.0-rc.3` | `e0ecfacd050d6a31269756e704bcc60562f23c9f42a2656b86b4bb457c76ec38` |
| `@vat-engine/durable@0.1.0-alpha.2` | `b6db7cc33d2ca05a40ec0715ca3a3c906bc5ada2b009e18619449c163a05941b` |
| `@vat-engine/durable-postgres@0.1.0-alpha.2` | `6bdf0f9890ac580467d1799606ff38af1fe67a7a25ee58b453596bd6039c1b87` |

## Requirements and evidence

| Shared standard | Verified evidence | Disposition |
| --- | --- | --- |
| Gate A and §9 Direct CORE | Direct RC.3 reproduced byte-for-byte. Its accepted operation set, runtime, bundle and consumer evidence apply to the same archive. [Gate A acceptance](GATE_A_EVIDENCE.md#final-owner-acceptance) | Carried forward. |
| §4 and §9 strict context and verified server assertion | Three wrong-account, wrong-environment and insufficient-scope SDK preflights yielded zero POSTs or permits. Separate backend controls verified account and environment mismatch and sandbox write rejection. The supplemental wrong-account POST captured 403 `error: "auth_context_mismatch"`. Immediate and settled read-only comparisons across 33 scoped ledgers found zero business effects and zero economic job or item changes. In-context key rotation and the scoped cross-account 404 passed. [Worker suite](../test/durable/worker.test.mjs) | Accepted for the qualified DEVELOP scope. |
| §7 and §9 persistence, outbox, normalized identity and transaction-time facts | JS-09 to JS-11 verified concurrent normalized admission, revision conflict, offline restart and both local COMMIT outcomes. The hosted consumer recovered its one outbox row and original job after losing the local acknowledgement. Scoped reads and SQL confirmed the explicit transaction-time facts. [Enqueue suite](../test/durable/postgres.test.mjs) · [Merchant app](../test/gate-b/consumer.mjs) | Accepted for the reference adapter. |
| §7 and §9 lifecycle, leases, budgets, scheduling, ordering and dependencies | Worker tests verified shared claims and renewal, stale epochs and generation, permit reconciliation, Retry-After, one retry owner, revision ordering and independent families. The hosted run accounted for permits, held the dependent refund until the duplicate receipt, and drained with zero active leases. [Worker suite](../test/durable/worker.test.mjs) | Accepted for the reference topology. |
| §7 and §9 lost remote acknowledgement, duplicate receipt and refund | The packed A-to-B test preserved frozen bytes through the serializer change. DEVELOP verified the original receipt independently, withheld it from the worker, and observed `outcome_unknown` and the blocked refund. One audited byte-identical replay returned the original UUID. The linked refund completed. Three positive POSTs produced two retained effects. [Operations suite](../test/durable/operations.test.mjs) · [Merchant pilot](../test/gate-b/pilot.test.mjs) | Accepted for verified, audited continuation only. |
| §7 and §9 upgrades, rollback, storage failure, restore, retention and quarantine | Reviewed PostgreSQL tests cover interrupted migrations, incompatible versions, capacity, corruption, generation fencing, admission holds and receipt integrity through compaction. The pilot's app-owned database archive was checked end to end. [JS-11 evidence](IMPLEMENTATION_PLAN.md#js-11--failure-handling-upgrades-and-operations) | Accepted for coordinated single-primary procedures. Each deployment owns backup capacity and reconciliation of effects absent from a snapshot. |
| §8 status, metrics and diagnostics | Accepted coverage includes bounded status and oldest pending age, typed holds, attempt counters, redacted diagnostics and observer isolation. Hosted and independent evidence records retain auditable outcomes separately from credentials. [Operator guide](../packages/durable-postgres/README.md#health-holds-and-recovery-actions) | Accepted. |
| §9 shared corpus and extended outages | The pinned corpus and packed merchant test covered 75- and 200-second controlled outages, bounded Retry-After bursts and drain. [Fixtures](../contract/durable/v1/README.md) · [Local runner](../scripts/test-gate-b.sh) | Accepted from the controlled local runs. |
| §9 security and §10 distribution | Exact-head reviews and merged-main verification passed. An independent application verified both exact durable archive hashes, offline installation with scripts disabled, ESM, CommonJS and strict NodeNext on Node 22, 24 and 26 with PostgreSQL 18.7. | Accepted. Publication requires separate approval. |
| §11 hosted financial and reporting effects | Independent CORE reads and scoped SQL verified the retained sale and linked refund, exact signed EUR minor units and Customer VAT processing. Both events were excluded from OSS, totals stayed at zero, and OSS/IOSS filing prep retained registration blockers. Rejections and duplicate dispatch added no processing inputs or governed jobs. | Accepted for the approved synthetic CORE fixture. |

The original wrong-account response observation retained HTTP 403 and an incomplete error capture.
The supplemental request was separately authorized and independently observed. It closed the gap
without modifying the original record. The original evidence, final report, independent consumer
results, raw responses and snapshots remain in private storage.

## Reproduce local qualification

The runner builds the three archives from a Git archive of the accepted source and verifies their
digests. It installs both durable packages in a standalone application with locked node-postgres,
disposable loopback PostgreSQL 18.7 and transient HTTPS certificates. Run with npm 11.20.0, a
supported Node.js major, Docker and OpenSSL. Use a checkout containing the accepted source revision.

```sh
bash scripts/test-gate-b.sh
```

Pass an empty directory outside the checkout to retain the three archives. The local scenarios
impose a finite recovery budget and check a bounded Retry-After burst and a clean drain. The
lost-response scenarios use separate worker instances and the app's single-use approval.

## Qualified continuation and limits

Automatic ambiguous replay is disabled by default. Continuation requires independent verification
of the original retained effect and immutable request, the target build, binding and applicable
budgets. It must be explicitly authorized and audited. The pilot's client-side cutoff does not
establish a guaranteed backend replay TTL. The canonical contract describes duplicates while the
matching revision is retained. [Supply ADR](decisions/0004-durable-supply-intent-and-dispatch.md) ·
[Pinned operation](../contract/openapi.yaml)

The reference topology has one application-owned PostgreSQL primary and coordinated recovery with
external fencing. Automatic HA failover, statutory filing authority and automatic deletion of
identity or receipt history remain outside the qualified guarantees. The exact prerelease versions
above are the accepted artifacts.
