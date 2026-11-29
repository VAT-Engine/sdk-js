# JS-07 Gate A release candidate evidence

The owner accepted the independent candidate implementation review on 2026-11-28 for SDK `5bbcb82cbcc6eae1eade48e81d4bded4ff563ecf`. No new P0, P1 or P2 findings were reported. All 11 GitHub checks passed. CodeQL reported no new alerts and the completed scoped runtime scan reported no findings. That review covered `0.1.0-rc.1`. Gate A acceptance was pending at that point. [Candidate review](https://github.com/VAT-Engine/sdk-js/pull/15) · [Checks at the reviewed commit](https://github.com/VAT-Engine/sdk-js/pull/15/checks?head_sha=5bbcb82cbcc6eae1eade48e81d4bded4ff563ecf) · [Merged runtime baseline](https://github.com/VAT-Engine/sdk-js/commit/aa4936b137d74c250f683f38953792e7e3b601dc)

## Historical 0.1.0-rc.1 qualification

| Area | Evidence |
| --- | --- |
| API and compatibility | Deterministic generation verifies 55 method/path identities and all 273 numeric declarations. The offline contract verifier resolved 959 local references and checked 22 synthetic cases, 33 exchanges and 14 supply-reference cases. All seven Python tooling tests passed. The JS contract tests match each public method to its request and documented success/error media and status. [Contract bundle](../contract/README.md) · [Operation reference](API_REFERENCE.md) |
| Financial precision | The shared corpus and JS tests cover signed int64 bounds, unsafe inputs, negative values, string amounts and revisions, nullable ECB double, omission, explicit null and false, additive numeric tokens and preserved original export bytes. [Precision tests](../test/exact-json.test.mjs) |
| Immutable request and retry safety | Controlled HTTP and fault injection check calculation and supply lost-response replay using captured key, destination, semantic headers and body. Permanent failures, unsafe or unauthorised replay, cancellation, revoke, Retry-After, SDK deadlines, unknown outcomes and native Fetch HTTP 421 behavior are covered. [Context and retry tests](../test/vat-client.test.mjs) · [Transport tests](../test/http-transport.test.mjs) · [Public API tests](../test/core-api.test.mjs) |
| Prolonged outages and concurrency | Repeated wall-clock loopback tests at the reviewed SDK revision completed in 120.464 s and 240.883 s on Node 26.13.1. Each used 32 concurrent calls per burst, one half-open probe per cooldown and three initial SDK attempts. Total HTTP requests including recovery and the following healthy read were 8 and 12. The cold-start test admits 32 simultaneous requests with the default threshold. Five logical failures use three attempts each and open the circuit. The remaining 27 stale calls finish during half-open with no extra attempts or state transition. One successful probe restores service, with 44 HTTP dispatches in total. A stalled body hit the original 350 ms deadline with one HTTP dispatch and a released connection. [Outage tests](../test/gate-a.test.mjs) |
| Public builds and distribution | Clean archive installs on Node 22.13.0, 22.23.5, 24.0.0, 24.22.3, 26.0.0 and 26.13.1 passed 160 tests per runtime, generation, lint, type checks, reproducible compilation and 35-file package verification. The tarball installed offline in distinct JavaScript and TypeScript consumer projects. ESM and CommonJS entry points, NodeNext types, a single root export, exact archive contents and synthetic exclusion canaries passed. Runtime dependencies are zero. [Package checks](../scripts/check-package.mjs) |
| Security | The scoped runtime source review found no reportable issue in the reviewed transport, credential, replay, parsing, diagnostics, pagination and download boundaries. It used a single reviewer. npm audit found zero vulnerabilities. npm verified 127 registry signatures and 35 available attestations. GitHub reported zero open secret scanning, code scanning and Dependabot alerts in the baseline. Public mirror review covered 14 advertised refs, 35 reachable commits and 141 unique blobs against private-artifact path and credential patterns with zero matches. PR CI uses read-only permissions and SHA-pinned actions. Main and release-tag rulesets are active. [Security policy](../SECURITY.md) · [Verify workflow](../.github/workflows/verify.yml) |
| Consumer guidance and OSS readiness | README documents supported runtimes, tarball setup, sandbox key selection, precise financial types, typed errors, idempotency, pagination, downloads and rollback. The generated reference covers all pinned methods. Changelog, private vulnerability reporting, contributor guidance, code of conduct and issue/PR templates are ready for review. [README](../README.md) · [Changelog](../CHANGELOG.md) · [Contributing](../CONTRIBUTING.md) |

The tarballs built from the minimum Node 22 and current Node 26 clean archives with `umask 022` were byte-for-byte identical. SHA-256 for `vat-engine-sdk-0.1.0-rc.1.tgz` was `85aaff3578aed8535959c966780a2ddbd9327e152db85124c2b9efb54c682403`. A restrictive file mask produced the same 35 file payloads with different archive modes and digest. The automated consumer verification is complete. Independent application consumer acceptance remained outstanding for RC.1.

Set the file mask before extracting a clean Git archive. The two outage tests can run in separate processes.

```sh
umask 022
npm ci --ignore-scripts --no-audit --no-fund
npm run build
VAT_SDK_WALL_CLOCK_OUTAGE=1 node --test --test-name-pattern='Gate A 120s' test/gate-a.test.mjs
VAT_SDK_WALL_CLOCK_OUTAGE=1 node --test --test-name-pattern='Gate A 240s' test/gate-a.test.mjs
npm run check:pack
npm pack --ignore-scripts
sha256sum vat-engine-sdk-0.1.0-rc.1.tgz
```

### Original public contract

Before the filing-error release, the production public OpenAPI matched the `rc.1` pin `5158c7c19479d3e6db0e5617b249c7520177778dbabed8a8975c17319275f065`. The original hosted read-only and disposable PostgreSQL evidence used the earlier filing handler.

### Original hosted evidence

The private qualification manifest with SHA-256 `8da896e93ad7056e330544c9bea7811817abaabf68c13ba227477902b559406a` binds the 2026-11-28 DEVELOP read-only and disposable PostgreSQL runs to the exact backend revisions, SDK tarball, public contract digest, invocations and retained results. Its SDK anchors are reviewed head `5bbcb82cbcc6eae1eade48e81d4bded4ff563ecf` and qualification head `1def9edcd983adc405de330334b6557b619307b8`. The DEVELOP health samples establish the read-only run's build identity. The local database run has its own source revision. [Candidate #15](https://github.com/VAT-Engine/sdk-js/pull/15) · [Qualification #16](https://github.com/VAT-Engine/sdk-js/pull/16)

Develop passed 11 paced read-only SDK checks from the installed reviewed tarball using authorized test credentials. The build commit matched in health probes before and after the run. These checks covered anonymous health, authenticated context with no-store and environment metadata, sandbox read-only/calculation/full scopes, and operational full-scope discovery. Supply list and detail returned `403 operational_key_required` with the allowed sandbox scope and `403 insufficient_scope` with calculate-only. The server returned `400 invalid_expected_context` for a malformed assertion and `403 auth_context_mismatch` for a mismatched assertion before scope enforcement. Anonymous production health passed.

The local SDK loopback checks verified zero business dispatches after failed preflight, credential rotation, a distinct authenticated account and data environment, and a server assertion rejection after local preflight. Independently, the backend sandbox harness passed against disposable PostgreSQL 18.7 over loopback. A rotated same-context key created a source as a positive control. Rejected mutations using a second operational account and an alternate sandbox context left all 17 compared business-state and job ledgers identical, including economic reprocessing jobs.

Subsequent DEVELOP qualification verified strict preflight, account and environment isolation, credential rotation, and positive calculation and supply replay. An initial PostgreSQL snapshot difference remains recorded. A separate repeat of the server rejection matrix matched all 33 observed ledger digests both immediately and after asynchronous observation. The owner accepted that evidence for the tested revisions and scenarios.

The hosted acceptance receipt references the qualification manifest. It requires the exact SDK, API and contract identities, authorized scopes and rotation controls, SDK dispatch counters, backend before/after effects and successful business and job controls.

## Historical 0.1.0-rc.2 qualification

On 2026-11-28 the canonical CORE artifact returned HTTP 200 with SHA-256 `968ad8804d7ef5a1192548015b31c90a3fc14b6a08c677708f51fc7ef52ecc95`. The comparison found two updated filing operations and one added response component. The operation set, existing schemas, replay policy and numeric mappings are unchanged. Both fixtures now assert HTTP 403, `sandbox_filing_unavailable` and the required detail. [Canonical OpenAPI](https://vat-engine.app/openapi.yaml) · [Verified manifest](../contract/manifest.json)

Two offline bundle assemblies matched byte for byte. The offline verifier covered 55 operations, 964 local references, 22 cases, 33 exchanges and 14 supply reference cases. All seven tooling tests and 160 SDK tests passed on Node 26.13.1. Lint, type checks, deterministic generation, the 35-file package check and packed ESM, CommonJS and TypeScript consumers passed.

The reviewed head `092ba55119784df6783c32dedea1240e745ffc59` and merged main `86e2a70de709000c1789622d38c7311f3418221f` share tree `f45944d4a72aaa2bee4e47beb2b6b5a81f5c7903`. The merged Verify and CodeQL workflows passed. A clean build from merged main reproduced the accepted `vat-engine-sdk-0.1.0-rc.2.tgz` byte for byte with SHA-256 `8ce961ee0b7c184510b80199ca2908c96ac334eb648bb5a633d8bf5b7dce2ca1`. [SDK #18](https://github.com/VAT-Engine/sdk-js/pull/18) · [Merged Verify workflow](https://github.com/VAT-Engine/sdk-js/actions/runs/46198865388) · [Merged CodeQL workflow](https://github.com/VAT-Engine/sdk-js/actions/runs/46198865742)

The packed `rc.2` candidate blocked both sandbox filing requests in strict preflight. Separate direct calls on DEVELOP returned the required 403 code and detail. All 33 full ledger digests matched immediately. The delayed observation showed three `checked_at` refreshes on existing Customer VAT rows. Scoped row hashes verified that all other fields and row identities matched. The retained raw snapshots include those timestamps. The prior idle control observed the same type of refresh without SDK traffic. Filing and economic-processing ledgers matched throughout.

### Approved JS-07 hosted acceptance scope

The owner approved a CORE-only hosted positive control for Gate A on 2026-11-29. The pinned CORE API supports persisted calculation and committed supply with ordinary Customer VAT processing. The governed economic job and job-item creation requires an authorized internal review of an eligible connector order, outside the public CORE contract. External commerce integration work is outside the current scope of Gate A and Gate B. Governed job creation remains untested on hosted DEVELOP.

The accepted positive evidence records one persisted calculation after replay, one committed supply after an identical duplicate replay, and its linked result and history. The separate rejection evidence continues to require zero outgoing mutations after failed strict preflight and zero persisted business, economic job or job-item effects after backend rejection. The scoped before and after observations, delayed checks and timestamp reconciliation remain part of qualification.

### Independent application review of RC.2

A separate reviewer installed the exact `rc.2` tarball in a clean standalone project with lifecycle scripts disabled. ESM, CommonJS and strict NodeNext types passed. Eight consumer loopback cases passed on each of Node 22.22.0, 24.19.0 and 26.13.1. The hosted sandbox read-only workflow verified the independently bound context and successfully listed transactions on DEVELOP.

Independent review identified a confirmed P2 Gate A blocker. Locked Union OSS export records declare their identifier as `int64`, while the download path parameter is an integer without that format. The backend accepts positive signed 64-bit identifiers. RC.2 rejects values above JavaScript's safe integer range before dispatch under the pinned contract. The owner rejected RC.2 as the final candidate and retained it as historical qualification evidence. [RC.2 download example](https://github.com/VAT-Engine/sdk-js/blob/86e2a70de709000c1789622d38c7311f3418221f/README.md#export-downloads) · [RC.2 pin](https://github.com/VAT-Engine/sdk-js/blob/86e2a70de709000c1789622d38c7311f3418221f/contract/openapi.yaml)

The owner retained the approved CORE-only scope and required the corrected canonical OpenAPI, a separately synchronized RC.3, independent review of the changed download scenario and final owner approval. Registry namespace ownership and first publication approval remain separate. A future release requires a release-only trusted publisher. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)

## 0.1.0-rc.3 qualification

On 2026-11-29 the canonical CORE artifact returned HTTP 200 with SHA-256 `55486627750498566b07bfb09941ffaea5772fe06657879ce6793c86f8d0502e`. Production health and readiness passed on the reviewed deployment. Anonymous requests to Auth Context and the protected locked export route returned the expected authentication error. DEVELOP read-only tests on the corrected release accepted two exact positive IDs above the safe integer range through to artifact lookup and rejected overflow, zero and negative IDs. [Canonical OpenAPI](https://vat-engine.app/openapi.yaml) · [Verified manifest](../contract/manifest.json)

The operation set remains at 55. The locked Union OSS export download parameter has the only wire change. It is a signed `int64` with a minimum of 1 and maximum of 9223372036854775807. The response schema, auth policy, replay policy and media handling retain the reviewed behavior. Two offline assemblies matched byte for byte. The synthetic corpus covers 23 cases, 35 exchanges, 964 local references and 14 supply reference cases.

The record-to-download regression passes the returned `bigint` directly, asserts the exact URL and credential at dispatch, checks tenant denial, verifies the original artifact against record digest and length, and rejects invalid identifiers before dispatch. Previously accepted hosted calculation, supply replay and context-rejection evidence apply to their unchanged operations. The independent RC.3 consumer review exercised the final archive on Node 22.22.0, 24.19.0 and 26.13.1. Clean installs, ESM, CommonJS, strict NodeNext and five synthetic application cases per runtime passed.

Local verification on Node 26.13.1 passed 162 SDK tests, seven contract tooling tests, deterministic generation, lint, type checking, and the 35-file package allowlist with packed ESM, CommonJS and TypeScript consumers. The candidate archive SHA-256 is `e0ecfacd050d6a31269756e704bcc60562f23c9f42a2656b86b4bb457c76ec38`. The independent review verified this digest. All 11 PR checks passed on the exact candidate head.

## Final owner acceptance

On 2026-11-29 the owner approved JS-07 and CORE-only Gate A for `@vat-engine/sdk@0.1.0-rc.3`, subject to merged-main tree, workflow and archive verification. All three conditions passed. The accepted PR head is `c6b11f1ad32d5c5b9cd7e7ac795e4e25174e43c5`. Its squash merge `4399bf44030a45318579857f18ac6645a6e7751a` has the identical Git tree `ccb47e8a8af80a0b4f1aa2e01b17a68f6d7e0ccc`. [SDK PR #20](https://github.com/VAT-Engine/sdk-js/pull/20) · [Accepted merge](https://github.com/VAT-Engine/sdk-js/commit/4399bf44030a45318579857f18ac6645a6e7751a)

Merged-main Verify and CodeQL passed on that commit. All ten reported jobs succeeded across the pinned contract, six supported Node package configurations and three CodeQL analyses. A clean public-only build of merged main reproduced the exact independently reviewed archive with SHA-256 `e0ecfacd050d6a31269756e704bcc60562f23c9f42a2656b86b4bb457c76ec38`. [Merged Verify](https://github.com/VAT-Engine/sdk-js/actions/runs/46254455342) · [Merged CodeQL](https://github.com/VAT-Engine/sdk-js/actions/runs/46254455085)

The accepted scope retains the CORE calculation and committed supply replay controls, strict account and environment checks, rotation, zero dispatched mutations after failed SDK preflight, and zero persisted business, economic job and job-item effects after server rejection. Historical evidence preserves the original observations. The locked export precision blocker is resolved. npm publication requires separate approval. Gate B and JS-08 remain planned.
