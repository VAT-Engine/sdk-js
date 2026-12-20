# VAT Engine SDK-JS — implementation plan

**Status:** JS-00 through JS-07 verified · CORE-only Gate A accepted for `0.1.0-rc.3` · JS-08 accepted · JS-09 accepted · JS-10 accepted · JS-11 accepted · JS-12 and Gate B accepted · 2026-11-29
**Repository:** `VAT-Engine/sdk-js` · **Intended package:** `@vat-engine/sdk` (namespace pending)  
**Requirements:** Approved Shared SDK Standard v1.0, reflected in the [public requirements extract](../contract/REQUIREMENTS.md) and the [pinned public contract](../contract/README.md).
**Release model:** Independent Gate A for the direct HTTP client and Gate B for optional durable delivery, approved on 2026-11-28. Publication and hosted acceptance have separate evidence and authorization.

## 1. Baseline and release boundaries

- Follow the shared requirements extract and the pinned public contract. Record material differences from the contract before implementing affected behavior.
- The verified published snapshot contains 55 operations across 51 paths, with 13 operations without an operation ID. It includes Auth Context and the two explicit agent sandbox registration operations. See the [manifest](../contract/manifest.json). The public contract and anonymous availability checks are separate from authenticated acceptance.
- Pin the actual approved public operation set at foundation and reconfirm before release. Counts are evidence, not a fixed ceiling. Keep a full operation matrix keyed by HTTP method + path; never infer coverage from operationId.
- Implement only approved public capabilities. No independent VAT engine, inferred legal decisions, rate fallbacks, governed treatment, Exact Replay or commerce integration internals. New supported endpoints are introduced by reviewed contract changes.
- For agent registration endpoints, if included in the pinned contract, expose explicit user-invoked methods, retain approval and expiry semantics, treat claim tokens and returned keys as secrets, and do not silently register, claim or change credentials. Do not retry an ambiguous registration automatically unless its replay contract explicitly permits it. Treat approval-pending responses according to their documented interval and Retry-After; do not turn every 409 into an automatic retry.

## 2. Repository and context workflow

Start SDK work in this repository. Read this plan, relevant [decisions](decisions/README.md), the [contract manifest and synchronization guide](../contract/README.md), and the [public-safe requirements](../contract/REQUIREMENTS.md). Consult reviewed operation and fixture exports checked into the repository and confirm local Git state.

Keep local agent instructions, editor and agent settings, and private memory out of public Git and package archives. Builds, tests, and CI use the public checkout and its pinned artifacts. Contributors can work from the public repository alone.

### Milestone and release reviews

Select the authorized milestone, inspect its inputs, plan the smallest change that meets acceptance, implement and run focused checks. Prepare a scoped PR for code and security review, resolve findings, record the tested revisions, and merge with explicit authorization. End at the milestone boundary. Keep package publishing and its permissions separate from development.

The SDK repository has active main-branch and release-tag rulesets. Main requires a PR and has branch protections. Maintainers still record code and security review before an authorized merge, including in the solo-maintainer workflow. Release tag rules restrict updates and deletion. Recheck applicable rules before release. Use least-privilege workflows and reviewed SHA-pinned GitHub Actions when CI is introduced. Keep release-only credentials out of PR checks. The intended npm namespace is pending registry resolution and does not block JS-00 or local implementation.

## 3. Progress conventions

Use task IDs below in prompts, branches, PR descriptions and reviews. A checked box means the item met its acceptance criteria with recorded evidence, not simply that code exists. Track per-phase state: `Planned`, `In progress`, `Ready for review`, `Blocked`, `Verified`. `Verified` requires applicable checks and review on the actual accepted revision. Publication and hosted acceptance have separate states. Avoid maintaining a second independently edited progress tracker; optionally link Todoist/GitHub issues to these task IDs. Keep a small current-status table with active task, blocker, relevant revision, tests/evidence and next approved task. Never include real credentials or sensitive response data in public logs or plan entries.

At the beginning of every task, check the branch, commit, and working tree. Read the relevant milestone, decisions, and contract inputs. At completion, record files, test results, fixture and contract revisions, the PR or commit if available, and remaining limitations.

## 4. Gate A — direct client

### JS-00 — Planning and context foundation

**Objective:** Prepare independent repositories, shared requirements and reviewable evidence.  
**Dependencies:** Reviewed inputs and access to both checkouts.

- [x] Approve shared standard v1.0 and independent Gate A and Gate B releases. Strict-mode inclusion remains a later decision.
- [x] Prepare the canonical shared candidate and public-safe requirements handoff with a verified public snapshot.
- [x] Prepare the execution plan and decision location. Establish private local-agent setup and verify public exclusions.
- [x] Finalize JS-00 acceptance and authorize JS-01.
- [x] Record the published snapshot, unauthenticated Auth Context availability and outstanding hosted acceptance and registry work.
**Acceptance:** owner-approved scope, independent workspace/repo boundaries, known contract revision and explicit unresolved decisions. No runtime implementation in this phase.

### JS-01 — Contract and shared conformance corpus

**Objective:** Establish reproducible contract handoff and common behavioral evidence.  
**Dependencies:** JS-00 approval and the reviewed public baseline.

- [x] Verify the original OpenAPI pin and export the exact method/path allowlist, operation policy and synthetic corpus. Cover anonymous, API-key and claim-token routes, including operations without IDs.
- [x] Establish offline assembly, verification and drift reporting. Map all proposed JS methods to the catalog contract checks. Method names remain provisional.
- [x] Validate wire fixtures for int64 boundaries and unsafe JS magnitudes, supply revision types, nullable ECB rate, omission and false, empty dispatch scopes, raw attachments, pagination, known error shapes, auth precedence and replay.
**Acceptance:** exact operation-set equality, all references resolve, fixture validation, no private material or real credentials; each planned method mapped to its operation and test.

### JS-02 — Node.js package foundation and technical decisions

**Objective:** Choose package and toolchain settings and verify precise representations.  
**Dependencies:** JS-01 contract and conformance corpus.

Follow the [approved Node.js package foundation](decisions/0001-node-package-foundation.md). The implementation builds on SDK [#7](https://github.com/VAT-Engine/sdk-js/pull/7) and [#8](https://github.com/VAT-Engine/sdk-js/pull/8), both merged into `main`.

- [x] Approve supported Node versions and package formats, toolchain, compiler settings, package manager, export strategy and minimal dependencies.
- [x] Implement native exact JSON and verify the generated mapping. Use `bigint` for declared int64 outputs and reject unsafe number inputs. Preserve quoted amounts, ordinary doubles, omission, null, false and the bytes of attachments.
- [x] Verify the SHA-pinned, read-only GitHub Actions workflow under the active repository and organization policies. All seven jobs passed on [implementation revision `109234b`](https://github.com/VAT-Engine/sdk-js/actions/runs/46148605465). Changes to required checks need separate owner authorization.
- [x] Define and verify the npm `files` allowlist. Clean public-only builds and tests passed. Dry-run pack and local tarball inspection with synthetic ignored files verified the same seven package files.
**Acceptance:** installable local package skeleton; clean consumer import tests for agreed formats; deterministic build/type generation; precision proof across shared fixtures. No registry publish.

### JS-03 — Shared HTTP transport

**Objective:** Create the shared transport and preserve wire semantics.  
**Dependencies:** JS-02 package foundation and JS-01 fixtures.

- [x] Native Fetch with normalized HTTPS destinations, explicit HTTP loopback opt-in, operation-specific API key attachment, timeout, total deadline, cancellation and cleanup.
- [x] Encode approved path, query and header parameters and exact JSON. Decode documented successes by status and media. Preserve attachment bytes and expose response metadata. Classify incomplete and undocumented HTTP errors without changing their schemas.
- [x] Reject redirects and capture destination, credentials, semantic headers and body before dispatch. Keep raw upstream errors, caller abort reasons, credentials and payloads outside error diagnostics.
**Acceptance:** local fault-injection/mock HTTP tests cover deadlines, abort, transport errors, response metadata, redirects, and correct raw request bytes.

### JS-04 — Authentication, context and resilience

**Objective:** Implement scoped authentication, verified context where offered, and safe retries.  
**Dependencies:** JS-03 transport and JS-01 replay/access mapping.

- [x] Expose context discovery and assertions. Strict mode requires an independent trusted binding and fresh credential verification against the operation catalog. Local checks cover rotated and revoked keys, source and destination binding, scope, environment, and assertion error precedence.
- [x] Implement operation-specific replay, bounded exponential jitter, Retry-After and a circuit breaker isolated by deployment and credential generation. Freeze the credential, destination, semantic headers and exact bytes once per invocation. Preserve one deadline and return a typed unknown outcome when a possibly processed mutation cannot be reconciled by replay.
- [x] Verify calculation replay requires an explicit transaction date and idempotency key and preserves original source attribution. Supply replay requires stable identity, revision, correction reference where needed, and explicit facts that otherwise depend on Source Profile defaults. Registration and claim remain caller-driven.
**Acceptance:** test substitutions, lost responses, changed runtime config, rate limit/recovery and ambiguous outcomes. Strict client: zero outgoing mutations after failed preflight; separately verify server mismatch yields zero persisted mutations in authorized QA. Ordinary mode always passes credential pinning tests. No strict-mode claim without hosted verification.

### JS-05 — API coverage by module

**Objective:** Cover every pinned operation with explicit discoverable methods.  
**Dependencies:** JS-03 transport and JS-04 auth/resilience; JS-01 operation mapping.

The [CORE interface decision](decisions/0002-core-api-interface.md) defines the public calling convention and [method map](../contract/js-methods.json).

- [x] Expose context discovery, explicit agent registration and claim, system health and readiness, classification and tax classes.
- [x] Distinguish persisted VAT calculations from rates, information lookup, resolution and previews. Cover SME and compliance.
- [x] Cover sources, tax registrations and committed supplies using the shared authentication and resilience path. Normalize and validate supply identity references before encoding.
- [x] Cover customer VAT events, rules, attention, declarations, selection, classification, reprocessing, retirement and provisional rates.
- [x] Cover transaction history, detail, aggregation, reports, OSS/IOSS and locked-return operations, including documented JSON and byte media.
- [x] Verify every pinned identity through its public method, with typed input and result declarations, wire and error checks, and the method reference.
**Acceptance:** 100% of pinned supported operations, measured via method+path matrix; no deferred APIs; preview/persisted/committed and report-state semantics distinct.

### JS-06 — Pagination, exports and developer experience

**Objective:** Provide pagination, byte-preserving downloads and developer guidance.  
**Dependencies:** JS-05 module coverage and shared output fixtures.

- [x] Verify manual and lazy pagination for transactions, supplies and customer VAT events. Preserve filters, destination, credential generation and asserted context. Reject cursor cycles and stop on rotation, revocation or cancellation.
- [x] Verify original CSV, structured JSON and immutable export bytes. Expose response metadata and safe basenames. Check fixture SHA-256 digests, artifact lengths and transport limits.
- [x] Document typed iteration, export handling, explicit registration and credential claiming. Verify sanitized diagnostics and native read-only Fetch recovery separately from SDK retries.
**Acceptance:** consumer examples, pagination and raw artifact integrity tests, no browser-side secret usage.

The circuit transition diagnostics follow-up was accepted at merged revision `aa4936b137d74c250f683f38953792e7e3b601dc`, whose tree matches reviewed head `2273123ce46565f93120efc9f868faa91fbbadd9`. The controlled HTTP test verified all four transitions, concurrent admission, stale completions, credential rotation, anonymous isolation and observer failures. The 156-test matrix, 34-file package checks and merged-main CI passed. The P3 follow-up is closed. [SDK #14](https://github.com/VAT-Engine/sdk-js/pull/14) · [Merged-main CI](https://github.com/VAT-Engine/sdk-js/actions/runs/46172215392)

### JS-07 — Gate A acceptance and release candidate

**Objective:** Qualify and review a Gate A release candidate.  
**Dependencies:** JS-01 through JS-06 and applicable authorized hosted evidence.

- [x] Full local unit, contract, integration, build, type, lint, dependency and package checks. Verify real 120 s and 240 s outages, bounded deadlines, concurrent retry safety and recovery on supported formats and runtimes.
- [x] Verify cold-start concurrency with 32 simultaneous calls and the default breaker threshold. Confirm bounded retries, stale completions and half-open recovery.
- [x] Record independent approval of the candidate implementation at the reviewed revision and the completed automated security checks.
- [x] Verify authorized hosted acceptance within the approved CORE scope using isolated QA tenants. Record positive calculation and committed supply with replay, zero SDK mutation dispatches after failed preflight, and zero persisted business, economic job and job-item effects after server rejection.
- [x] Prepare the README, API reference, quickstart, safe examples, precision/error/retry/idempotency guidance, security and contribution policies and changelog. Record strict mode and durable delivery availability. Review public history and npm contents.
- [x] Prepare local SemVer candidate `0.1.0-rc.1` and verify the tarball in independent TypeScript and JavaScript consumer projects.
- [x] Verify the corrected public OpenAPI and prepare candidate `0.1.0-rc.2` with both sandbox filing fixtures and deterministic generated types.
- [x] Reconfirm the corrected canonical contract and prepare `0.1.0-rc.3` with exact locked export identifier round-trip coverage.
- [x] Complete independent application consumer acceptance of the exact RC.3 archive. Verify its SHA-256, the merged-main tree, Verify and CodeQL, and record final owner acceptance.

The owner approved the CORE-only positive hosted control on 2026-11-29. The internal governed job-creation control lies outside the supported CORE API. External commerce integration work is outside the current SDK scope. The owner accepted JS-07 and Gate A for the verified RC.3 archive. npm publication requires separate authorization. The JS-08 direction was reviewed separately. [Gate A evidence](GATE_A_EVIDENCE.md)

**Acceptance:** all Gate A standard criteria; no material known contract/security/precision defect; full evidence and approval. If Gate B is not ready, label durable delivery unavailable. npm namespace/publishing pending may block publication but not local implementation or package acceptance.

## 5. Gate B — optional durable delivery

### JS-08 — Durable-delivery design and common fixtures

**Objective:** Decide the delivery architecture and prepare shared fixtures.  
**Dependencies:** Proven direct behavior through JS-07 candidate acceptance and owner authorization of Gate B work.

- [x] Review approved Gate B scope, storage adapter choice and packaging, schema/record format, identity and deduplication/receipt retention, leases and concurrency, retry schedule/horizon, dependency ordering, upgrades and rollback. Choose one durable reference adapter; keep core client independent of storage.
- [x] Prepare common conformance/fault fixtures before implementation, including offline enqueue, backend-compatible Unicode whitespace, NUL and malformed UTF-8 rejection, empty/optional reference rules, 160/161 ASCII, 80/81 é, 40/41 four-byte values, and 160 ASCII with surrounding spaces. Normalize before generated schema validation if used; verify at public method entry. Track public byte-limit documentation as a separate contract follow-up and preserve current API acceptance.
The direction reviewed in [SDK PR #22](https://github.com/VAT-Engine/sdk-js/pull/22) is accepted for an application-owned single-primary PostgreSQL 18.x reference adapter and three separate packages. The [storage ADR](decisions/0003-durable-delivery-storage.md) and [supply ADR](decisions/0004-durable-supply-intent-and-dispatch.md) specify P2 fixes for immutable correction series, ambiguous permit commits and stable dedupe through compaction. The amended [shared v1 fixtures](../contract/durable/v1/README.md) cover 16 intent vectors, 46 field-level normalization cases and 33 fault scenarios. The owner accepted the amendments, fixtures and execution defaults at PR HEAD `58fb780dd84c50f489517477a4598d615fa53c99`. All 11 checks passed. The merge `7e946b79c35825137fa1632f03b6d8c532fc2643` retained Git tree `266b815bdeec7e2327d495db5be122beb4e0b3a4`. Merged-main [Verify](https://github.com/VAT-Engine/sdk-js/actions/runs/46261223789) and [CodeQL](https://github.com/VAT-Engine/sdk-js/actions/runs/46261223938) passed. [Reviewed amendments](https://github.com/VAT-Engine/sdk-js/pull/23) The synthetic continuation policy exercises the mandatory duplicate receipt and refund scenario. Hosted readiness requires separate qualification.

**Acceptance:** reviewed ADRs, storage and job-envelope invariants; verified hosted context mechanism and approved adapter semantics before stable Gate B.

### JS-09 — Persistent storage and idempotent enqueue

**Objective:** Provide durable storage and atomic normalized idempotent enqueue.  
**Dependencies:** JS-08 approved adapter and job envelope decisions.

- [x] Persist before send; verified intended origin/context/environment plus non-secret credential reference; no raw keys in storage. Immutable versioned enqueue intent and final wire bytes/digest before first dispatch.
- [x] Atomic unique dedupe for normalized economic identity/revision within binding; equal intent returns same job ID/status, changed facts/dependency conflicts locally, higher revision ordered; keep receipts/tombstones through supported window. Capture known sale-time facts explicitly and document deferred Source Profile defaults.
- [x] Adapter transactions, capacity/storage failure, concurrent enqueue, lost local acknowledgement, restart recovery; transactional outbox integration example without claiming atomicity where unsupported.
**Acceptance evidence:** Packed ESM, CommonJS and TypeScript consumers exercised both new packages
against disposable application-owned PostgreSQL 18.7. The suite covers all 46 shared reference-field
cases, exact int64 input and frozen sale fixture bytes, 24 simultaneous equivalent enqueues, conflict
arbitration and family lock selection, rejected cross-binding and changed sale facts, capacity, shared
transaction rollback, outbox relay recovery, schema rollback, synthetic lost COMMIT acknowledgements
for commit and rollback, and job recovery across separate Node processes and an immediate database
restart. It verifies replay of the unchanged local admission, zero Fetch calls, and corruption and
unsupported-version rejection. Retained receipt, high-water and corruption tests use synthetic
pre-existing records in the test-only database. Full retained intent is required for receipt reads,
repeat admission and dependency validation. Compacted envelopes fail closed until JS-11.

The follow-up to the independent #24 review adds permanent PostgreSQL regressions for omitted,
Go-whitespace, invalid and explicit country values. A synthetic Source Profile change leaves
enqueue eligibility and exact intent bytes unchanged. It also verifies rejected compacted or inconsistent
sale anchors and caller-owned lock and statement timeout failures without losing earlier application
work. The adapter requires caller limits at most 5s per lock wait and 15s per statement and keeps
caller settings intact. Independent review accepted `d211851bfacede69ee32261203a66c388344521f`
with 14 passing PR checks and 15 PostgreSQL integration tests on each supported Node major.
The [final Codex Security Review](https://github.com/VAT-Engine/sdk-js/pull/24#issuecomment-7256232332)
found no issues on that revision. The merge `2e671f4476cc3a4f5d63de6f8a9b591920272968`
has the reviewed tree `5dbac74ba753b74a8742ec137c596017978510b8`. Merged-main
[Verify](https://github.com/VAT-Engine/sdk-js/actions/runs/46265334731) and
[CodeQL](https://github.com/VAT-Engine/sdk-js/actions/runs/46265334708) passed. The three JS-09
findings were closed with review and regression evidence.

The adapter limits retained capacity per binding and serializes admission on that binding. Separate
bindings can admit independently. The Direct package reproduced the accepted RC.3 archive SHA-256
`e0ecfacd050d6a31269756e704bcc60562f23c9f42a2656b86b4bb457c76ec38`. Both opt-in packages
remain private npm candidates. Dispatch, automatic replay and destructive cleanup remain outside JS-09.
[Reproducible PostgreSQL runner](../scripts/test-durable.sh) · [Outbox examples](../packages/durable-postgres/README.md)

### JS-10 — Worker, retries and dependencies

**Objective:** Deliver queued requests with verified authority, retries and dependencies.  
**Dependencies:** JS-09 storage and applicable context contract from JS-04.

- [x] Explicit lifecycle/start/stop or drain; bounded concurrency, atomic claims and leases, crash recovery, per-attempt key resolution/verification; never auto-rebind after context change. Same-request assertion required; fail closed.
- [x] Only queue retries own scheduled attempts; prevent nested HTTP retry multiplication. Backoff/jitter, Retry-After, configured delivery horizon, circuit breaking/rate control and recovery; no busy loop.
- [x] Stable sale receipt/UUID resolution for linked refunds, ordered revisions and independent concurrency; preserve frozen request bytes after first dispatch. Do not auto-advance revision to bypass 409.
**Local acceptance evidence:** The archived packages passed 15 enqueue and 23 worker tests on
PostgreSQL 18.7 with native HTTPS against disposable peers. The worker tests cover admission across
two workers, independent families, ordered revisions, lease renewal, stale generation and epoch,
bounded drain, exact int64 and byte transmission, strict account/environment/scope verification,
retry budgets, Retry-After, redirect and 421 handling, and rejection of invalid receipts. Tests
observe an OS worker-process crash, both SQL permit COMMIT outcomes with dropped acknowledgements,
unavailable and expired permits, and zero POSTs after failed preflight.

The synthetic continuation policy exercised a lost response followed by a restart. Three POSTs
produced two synthetic effects. The replay used identical sale bytes, returned the original UUID as
a duplicate, and the correction used that UUID. The default policy left ambiguity unresolved
without a second POST. The approved fixture timing defaults were checked, and bounded fault tests
used shorter configured values. PostgreSQL schema v3 adds receipt integrity over binding, job,
accepted attempt, frozen request digest and validated receipt fields. Legacy receipts without
proof fail closed. The tests reject a substituted UUID, a different attempt, a mismatched request
digest, a changed attempt outcome and a modified acceptance timestamp. No dependent request is
frozen or dispatched in these cases. A PostgreSQL COMMIT barrier stages renewal beyond the
previous lease expiry and checks that an independent claim waits on the common slot guard.
After commit the database shows one active lease, and the other family progresses once the slot
is released. Admitted intent v1 remains unchanged. Direct RC.3 reproduced its accepted archive SHA-256
`e0ecfacd050d6a31269756e704bcc60562f23c9f42a2656b86b4bb457c76ec38`.

Independent review accepted the receipt integrity and shared renewal fixes at
`c2460050da770aeb25ee22ce54f890a753f622af`. The [verification matrix](https://github.com/VAT-Engine/sdk-js/actions/runs/46268523359)
passed and both tasks were closed. The continuation follow-up separates uncertainty from permission
to retry. Permanent and undocumented HTTP responses, redirects and contradictory context stop
delivery with continuation both enabled and disabled. Tests retain prior ambiguity, charged permits
and blocked dependents through restart, and cover qualified exact-byte replay and Retry-After.
Synchronous throws and rejected diagnostic promises leave delivery and receipt persistence intact
under Node's strict unhandled-rejection mode.

Independent review and owner acceptance cover all four findings at
`bb3a4e148aee3a160c2ee6d98abced9be41ecb4b`. All 14 PR checks passed. PostgreSQL passed
15 enqueue and 23 worker tests on Node 22, 24 and 26. Both automated reviews completed on
that exact HEAD. The merge `d7ba33cc92c1572fe26228714a32f2a5f52f63c0` retained reviewed
tree `fe731eb0b2069cd255d9ff735efef5a646e07692`. Merged-main
[Verify](https://github.com/VAT-Engine/sdk-js/actions/runs/46272836488) and
[CodeQL](https://github.com/VAT-Engine/sdk-js/actions/runs/46272836535) passed. All four Todoist
findings are closed and retain the exact review evidence.
[Security review](https://github.com/VAT-Engine/sdk-js/pull/25#issuecomment-7257166856)

At JS-10 acceptance, hosted qualification and deployment-specific continuation remained open.
[JS-12](#js-12--gate-b-acceptance-and-release) records the completed qualification. JS-11 owns
compaction, upgrade and rollback qualification, and operational reconciliation. [Worker instructions](../packages/durable/README.md#run-the-worker)

### JS-11 — Failure handling, upgrades and operations

**Objective:** Qualify failure handling, record upgrades and operations.  
**Dependencies:** JS-10 worker and JS-09 persisted record design.

- [x] Binding-scoped status, bounded job pages/statistics, sanitized diagnostics and permanent
  failure holds. Audited recovery actions preserve scope, immutable request and budgets.
  Unknown effects require a verified receipt or reviewed, single-use exact-byte replay.
- [x] Versioned compaction verifies retained admission metadata and receipt integrity before
  dependency freeze or same-job recovery. Retain identity, original-sale facts, receipts, attempt
  history, high-water marks and capacity accounting. Quarantine unverifiable records and atomically
  hold enqueue for the affected binding. Release requires independently reviewed reconciliation,
  valid retained proofs and operator audit evidence.
- [x] Transactional v3 → v5 migration, serializer compatibility and coordinated upgrade and
  rollback procedure. Stop old workers before migrating. A staged migration killed before COMMIT
  leaves v3 readable. After COMMIT, the v3 binaries reject reads and claims.
- [x] Isolated backup/restore drill with paused admission and dispatch, a new generation, stale lease
  rejection and audited recovery of a remote effect after the backup.

**Local verification:** PostgreSQL 18.7, Node 26.13.1 and npm 11.20.0 passed 15 enqueue,
23 worker and 6 operations/upgrade/restore tests with independent package installs and
controlled HTTPS. Generation, lint, all 162 Direct tests, 13 Python contract tests and packed
ESM/CommonJS/TypeScript consumers passed. The CORE contract SHA-256 is
`55486627750498566b07bfb09941ffaea5772fe06657879ce6793c86f8d0502e`.

The upgrade runner builds SDK A from the accepted JS-10 merge
`d7ba33cc92c1572fe26228714a32f2a5f52f63c0` and SDK B from this revision in separate
directories. A loses the enqueue COMMIT acknowledgement, sends a sale that the peer accepts,
and loses the response. B recovers the same job ID, rejects changed intent, sends the original
serializer-1 bytes, receives the duplicate UUID and links its refund to that UUID. The peer
records three POSTs and two effects. A fresh B record uses serializer 2. A separate drill
restores a real PostgreSQL archive taken before the remote effect, verifies the retained attempt,
reconciles the subsequently accepted receipt and delivers the linked refund exactly once.

The review follow-up to [PR #26](https://github.com/VAT-Engine/sdk-js/pull/26) preserves the
reviewed comparison and wire versions. Schema v5 adds an admission guard per enrolled binding.
The regression corrupts the lookup key of a Compact v1 sale, stages quarantine COMMIT while four
enqueues wait, then verifies one retained job and series, the same receipt and attempts, and no
additional POSTs. An independent binding delivers during the held transaction. The hold survives
a process restart and a restore containing the marker. Release rejects the corrupted key and
requires an audited action after reconciliation. Stale claim snapshots cannot overwrite delivered
or quarantined jobs after operator reconciliation. The oldest pending age uses PostgreSQL statement
time and the same bounded sample as state counts. Empty and delivered-only samples return null.

| Tested package | Version | Archive SHA-256 |
| --- | --- | --- |
| `@vat-engine/durable` A | `0.1.0-alpha.1` | `f10737d857a605c61756c91a1a7da1cc190614163f60b9947a42a41538703820` |
| `@vat-engine/durable-postgres` A | `0.1.0-alpha.1` | `7d69058199e35fd544df4d4be00189e645c8ba7196795b8d28d09c79589128f2` |
| `@vat-engine/durable` B | `0.1.0-alpha.2` | `b6db7cc33d2ca05a40ec0715ca3a3c906bc5ada2b009e18619449c163a05941b` |
| `@vat-engine/durable-postgres` B | `0.1.0-alpha.2` | `6bdf0f9890ac580467d1799606ff38af1fe67a7a25ee58b453596bd6039c1b87` |
| `@vat-engine/sdk` Direct | `0.1.0-rc.3` | `e0ecfacd050d6a31269756e704bcc60562f23c9f42a2656b86b4bb457c76ec38` |

Independent implementation review and owner acceptance apply to
`6aebf32d67d8f1457bca87fa0c9ac632ebc09903`. All 14 checks and both Codex reviews
completed on that revision. The merge `885fb8c400a3e82601f71c4d976382abdeabffc0` retains tree
`4878bdb57371e34f71794f2f527631bb53f86b42`. Merged-main Verify and CodeQL passed.
All three JS-11 Todoist findings are closed with exact evidence.
[Verify](https://github.com/VAT-Engine/sdk-js/actions/runs/46277643704) ·
[CodeQL](https://github.com/VAT-Engine/sdk-js/actions/runs/46277643595) ·
[Exact-head security review](https://github.com/VAT-Engine/sdk-js/pull/26#issuecomment-7257910457)

**Gate B handoff:** JS-11 left deployment-specific continuation and the hosted CORE pilot to
[JS-12](#js-12--gate-b-acceptance-and-release). If a restore loses required identity or attempt history,
keep dispatch paused until authoritative recovery and independent review. Production recovery
capacity and topology belong to the consuming application.
[Operator procedures](../packages/durable-postgres/README.md#health-holds-and-recovery-actions) ·
[Reproducible runner](../scripts/test-durable.sh)

### JS-12 — Gate B acceptance and release

**Objective:** Qualify and review a Gate B release candidate.  
**Dependencies:** JS-08 through JS-11, a representative pilot and hosted verified strict-context acceptance.

- [x] Map the Gate B criteria to exact evidence and reproduce the accepted archives.
- [x] Qualify the standalone packed merchant application with 75- and 200-second controlled outages.
  An independent consumer verified both durable archive hashes on Node 22, 24 and 26.
- [x] Execute the authorized CORE-only DEVELOP pilot. Verify SDK preflight separately from server
  rejection, and confirm exact persistence, reporting, lost acknowledgements and audited continuation.
- [x] Verify the supplemental wrong-account POST returned HTTP 403 with `error: "auth_context_mismatch"`.
  Independent immediate and settled observations found zero business effects or economic job and
  item changes. The original incomplete observation remains in the historical evidence.
- [x] Record independent review and final owner acceptance. Publication requires separate approval.

**Final owner acceptance (2026-11-29).** Accepted the exact Direct `0.1.0-rc.3` archive and the two
durable `0.1.0-alpha.2` archives under the CORE-only scope and application-owned single-primary
PostgreSQL 18 topology. The qualified package source is `885fb8c400a3e82601f71c4d976382abdeabffc0`.
The JS-12 merge `3d7c6ef15417d7ef3c06a1a26c692ef32ec3e181` retained reviewed tree
`b959451177a413481fa18ff57a762a13d863b59d`. Its 11 merged-main verification jobs and CodeQL passed.
[SDK PR #27](https://github.com/VAT-Engine/sdk-js/pull/27) ·
[Merged Verify](https://github.com/VAT-Engine/sdk-js/actions/runs/46280436641) ·
[Merged CodeQL](https://github.com/VAT-Engine/sdk-js/actions/runs/46280436849) ·
[Exact archives, evidence matrix and scope](GATE_B_QUALIFICATION.md)

## 6. Milestone status and evidence

Each checklist records scope and acceptance. Update this table after each milestone with the exact SDK and contract revisions, tests, PR link and remaining limits. A dash means no implementation revision or PR exists for the milestone.

| ID | Status | SDK revision / PR | Evidence and remaining conditions |
| --- | --- | --- | --- |
| JS-00 | Verified | `bbab7c4` / [#6](https://github.com/VAT-Engine/sdk-js/pull/6) | Accepted on 2026-11-28. Verified 19 representative local excludes, the private/local instruction match, Git index/history exclusions and Git/npm archive boundaries. |
| JS-01 | Verified | `bbab7c4` / [#6](https://github.com/VAT-Engine/sdk-js/pull/6) | Accepted on 2026-11-28 on the merged SDK revision and its reviewed upstream handoff. A Git archive of the accepted revision verified 55 operations, 959 local references, 22 cases with 33 exchanges and 14 supply-reference cases. Seven tooling tests passed and two offline assemblies matched byte-for-byte. The approved operation matrix matched all 55 method/path identities. |
| JS-02 | Verified | `827338b` / [#9](https://github.com/VAT-Engine/sdk-js/pull/9) | Reviewed PR merged into main with the same tree as final head `ee64593`. All seven [hosted jobs](https://github.com/VAT-Engine/sdk-js/actions/runs/46148833243) passed. A clean archive of the merged revision reproduced generation, passed 28 tests and verified the seven-file package on Node 26.13.1. |
| JS-03 | Verified | `0fc9a91` / [#10](https://github.com/VAT-Engine/sdk-js/pull/10) | Reviewed PR merged with the same tree as final head `0ecabab`. The seven-job [hosted workflow](https://github.com/VAT-Engine/sdk-js/actions/runs/46153924013) passed. A clean archive of the merged revision passed deterministic generation, 53 tests and the 18-file package check on Node 26.13.1. |
| JS-04 | Verified | `ed73736` / [#11](https://github.com/VAT-Engine/sdk-js/pull/11) | The merged revision matches the final review tree `0790f5d`. All seven [hosted jobs](https://github.com/VAT-Engine/sdk-js/actions/runs/46156092347) passed. A clean archive of the merged revision passed 77 tests and the 22-file package check. Authenticated hosted strict-mode qualification was tracked at JS-07. |
| JS-05 | Verified | `61d9939` / [#12](https://github.com/VAT-Engine/sdk-js/pull/12) | The merged revision matches the final review tree `09ece7f`. All 55 pinned operations have explicit typed methods. Controlled HTTP exercised 61 documented success media/status combinations and 329 error statuses. A clean archive of the merged revision reproduced generation, passed 140 tests and verified the 29-file ESM/CommonJS/TypeScript package on Node 26.13.1. All seven [merged revision CI jobs](https://github.com/VAT-Engine/sdk-js/actions/runs/46166734986) passed. |
| JS-06 | Verified | `78b6ad245e132f147efe2b55acf6bb35b7694575` / [#13](https://github.com/VAT-Engine/sdk-js/pull/13) | The merged tree matches reviewed head `ef4349868234bdc456d0a9aed8997493af1e9091`. The approved six-runtime run passed 155 tests and the 34-file package check. Controlled HTTP verified cursor contracts, key changes, cancellation, exact export bytes, fixture digests and read-only HTTP 421 recovery. All seven contract tooling tests and merged-main [CI](https://github.com/VAT-Engine/sdk-js/actions/runs/46171871071) passed. |
| JS-07 | Accepted | `0.1.0-rc.3` / [#20](https://github.com/VAT-Engine/sdk-js/pull/20) | Owner accepted CORE-only Gate A on 2026-11-29. The independently reviewed archive reproduced byte for byte from merged main. RC.1 and RC.2 retain their historical qualification records. [Final acceptance](GATE_A_EVIDENCE.md#final-owner-acceptance) |
| JS-08 | Accepted | `7e946b79c35825137fa1632f03b6d8c532fc2643` / [#23](https://github.com/VAT-Engine/sdk-js/pull/23) | Reviewed tree and merged-main checks verified. All three P2 design findings are closed. Runtime guarantees require milestone-specific tests. Destructive cleanup is deferred to JS-11. |
| JS-09 | Accepted | `2e671f4476cc3a4f5d63de6f8a9b591920272968` / [#24](https://github.com/VAT-Engine/sdk-js/pull/24) | Reviewed tree, security review and merged-main checks verified. All three JS-09 findings closed. |
| JS-10 | Accepted | `d7ba33cc92c1572fe26228714a32f2a5f52f63c0` / [#25](https://github.com/VAT-Engine/sdk-js/pull/25) | Reviewed tree, merged-main checks and all four closed findings verified. Hosted Gate B qualification remains pending. |
| JS-11 | Accepted | `885fb8c400a3e82601f71c4d976382abdeabffc0` / [#26](https://github.com/VAT-Engine/sdk-js/pull/26) | Reviewed tree, merged-main checks, exact alpha.2 archives and all three closed findings verified. |
| JS-12 | Accepted | `3d7c6ef15417d7ef3c06a1a26c692ef32ec3e181` / [#27](https://github.com/VAT-Engine/sdk-js/pull/27) | Independent packed consumer, controlled outages, hosted CORE pilot and supplemental wrong-account denial verified. Owner accepted Gate B for the exact archives on 2026-11-29. Publication requires separate approval. [Evidence](GATE_B_QUALIFICATION.md) |

The [PR #6 fixture follow-up](https://github.com/VAT-Engine/sdk-js/pull/6#discussion_r4726920232) verifies `400 missing_price_includes_vat` for both omitted and null amount-basis flags. The contract verifier and all seven tooling tests passed with the refreshed fixture digest.

The JS-01 acceptance baseline used OpenAPI SHA-256 `5158c7c19479d3e6db0e5617b249c7520177778dbabed8a8975c17319275f065`. On 2026-11-28 the canonical public OpenAPI was verified at `968ad8804d7ef5a1192548015b31c90a3fc14b6a08c677708f51fc7ef52ecc95`. The [updated pin](../contract/manifest.json) changes only the 403 response for locking or marking a Union OSS period as filed. Both sandbox denial fixtures verify the required detail. The operation set and replay policy match the prior pin.

npm package publication requires namespace resolution and a separate decision.

### 2026-11-30 public CORE description synchronization

The [published OpenAPI](https://vat-engine.app/openapi.yaml) returned HTTP 200 and matched the approved
SHA-256 `d77c47d69b3bc81b1e169265e12b0d3304e8cef40865b2f0f90432242326e127`. Exact parsed comparison
against `55486627750498566b07bfb09941ffaea5772fe06657879ce6793c86f8d0502e` found only the three
descriptions on committed supply order, line and correction references. The catalog fingerprints the
revised request schema. All 55 operations, 14 SDK modules, public types, numeric metadata, access
policies and replay rules are unchanged. Generated TypeScript differs only in comments.

Offline verification covered 23 cases, 35 exchanges, all 14 Direct supply-reference vectors and 13
tooling tests. The Node 26.13.1 Direct suite passed 164 tests, lint, type checking, deterministic
generation, and the 35-file packed ESM, CommonJS and TypeScript consumer checks. The durable v1
validator and persisted contract identifier remain byte-identical, including the identity used by
stored envelopes and continuation policies. The durable corpus records the current description-only
OpenAPI digest separately. [Durable corpus](../contract/durable/v1/README.md)

The synchronized pin awaits independent PR review. Gate A and Gate B acceptance remain tied to
the historical archive digests, with separate artifact verification and owner approval needed for
any newly built release archives.

Local PostgreSQL 18.7 enqueue passed 15/15 on Node 26.13.1. The first worker run observed three
HTTPS preflights in a four-start exhaustion assertion. This result is retained for review with the
unchanged worker and its existing timing diagnostics follow-up. The full hosted CI matrix verifies
the synchronization independently.

The PR #30 compatibility guard fixes the durable v1 identity and accepts only the two reviewed
OpenAPI digests above. Both artifacts reproduced the same validator from standalone public files.
A third OpenAPI with a changed server origin passed offline contract assembly and verification with
its refreshed manifest but failed durable generation before writing output. The permanent regression
also rejects rewriting the v1 identity. Local verification passed deterministic generation,
13 contract tooling tests, 165 SDK tests, lint, type checking, and the packed consumer checks.
The guard awaits exact-head CI and independent review.

### npm release preparation

The first proposed public packages are Direct `0.1.0` and the durable pair `0.1.0-alpha.3`.
The [release runbook](NPM_RELEASE.md) documents reproducible archives, the candidate test matrix,
the disabled publisher, and owner actions for npm namespace access. Gate A and Gate B retain
their historical exact-archive acceptance. The candidate source, hashes, and consumer results
are recorded in the release-preparation PR and require independent artifact review.
The documentation review requires release-neutral instructions inside each archive and verified
provenance tied to the exact package, tarball, release commit, protected ref and publishing workflow.
Archive qualification will use the replacement hashes after these corrections.


The owner approved a short-lived credential for the first Direct `0.1.0` release from protected
`main`. The release workflow binds this path to the exact approved archive, checks npm for an
existing package and verifies GitHub provenance. OIDC remains the default. The release PR and
exact main candidate run provide verification evidence. npm documentation links depend on
verified registry availability.
