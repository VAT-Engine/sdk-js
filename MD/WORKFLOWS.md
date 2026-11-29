# Financial precision and CORE workflows

Use the [55 typed call examples](../examples/core-methods.mts) for method shapes and the
[workflow functions](../examples/workflows.mts) for composition. The examples are synthetic.
They never run on import. Supply your own authorized account, data and dates. Exercise
write examples only in an isolated environment with appropriate authority.

## Financial precision

```ts
import { toInt64 } from "@vat-engine/sdk";

const exportId = toInt64(9_007_199_254_740_993n);
const grossAmountMinor = 10_550n; // EUR 105.50 at currency scale 2.
```

A declared signed int64 field accepts `bigint` or a safe integer `number` and returns `bigint`.
The representation spans `-9223372036854775808n` through `9223372036854775807n`. Individual
fields may narrow that range. For example, an export ID must be positive. Passing the
`number` form of a value above `Number.MAX_SAFE_INTEGER` loses precision before the SDK can
encode it, so the SDK rejects it. Parse exact application decimal text with `BigInt()` if your
own input schema specifies an integer.

Keep documented decimal strings as strings. For example, `source_profile_id` and a supply
receipt's `event_version` are strings. A supply request's `event_version` is an integer.
Use exact decimal arithmetic or source minor units, the applicable ISO 4217 currency scale,
and an explicit application rounding policy for any decimal-to-minor conversion. Preserve
source amounts and do not convert them through floating point. A refund uses negative
amounts for the refunded portion. Gross equals taxable plus source VAT when VAT was reported.
Omit an unreported VAT value. Preserve a reported zero. Likewise, `false`, omission and
documented nullable fields represent distinct facts.

The API trims leading and trailing Unicode whitespace according to Go
`strings.TrimSpace` and limits each reference to 160 UTF-8 bytes. This applies to
`external_order_id`, `external_line_id` and `external_event_id`. Require order and line;
require event for corrections and omit it for sales. Internal whitespace and case are
preserved. For example, each of these fits exactly: 160 ASCII characters, 80 copies of
`é`, or 40 copies of a four-byte character. The SDK normalizes and validates before
dispatch. JavaScript's UTF-16 `length` and built-in `trim()` do not express this rule.
Decode original bytes as valid UTF-8. Keep stable references for repeat admission.

## Rates, source options and calculations

1. Start with `vat.getRate({ query: { country: "DE", tax_class_id: "standard", at: "2026-01-02" } })`
   for an applicable recorded rate. Inspect provenance and the available history.
2. Use `classification.lookupCode` and `information.lookupVat` or `information.resolveTaxClass`
   as declared in the [method reference](API_REFERENCE.md) to inspect exact codes and source options.
   An informational match does not decide legal applicability. Confirm applicable conditions.
3. Use `information.previewVat` for conditional arithmetic with the exact numeric option
   returned for the same query. It does not persist an API calculation or a committed supply.
4. Use `vat.calculateAndPersist` for a persisted calculation. Use an explicit date and matching
   idempotency key if you require the documented Direct replay behavior. Read its evidence through
   `transactions.get`; use `transactions.list`, `aggregate` or `export` for calculation history.

## Source Profiles, sales and corrections

Use `sources.list` to find an active profile in the account. Authorized setup uses
`sources.create` or `sources.update`. Use `registrations.list` to review the applicable
OSS/IOSS registration data. Creating or updating an account registration record is separate
from completing the real registration and its required steps.

A synthetic CORE sale and partial refund can use the following facts when the application has an
active EUR profile and an eligible period. The example figures represent source observations.

| Event | Taxable minor | Source VAT minor | Gross minor |
| --- | ---: | ---: | ---: |
| Sale | 10000 | 550 | 10550 |
| Partial refund | -2000 | -110 | -2110 |

Capture the actual economic identity and facts when recording the sale, including date, time,
country, buyer, supply kind, price basis and currency scale. Use `supplies.commit` to submit the
sale. Persist its returned UUID and revision. A refund points to that UUID through
`original_supply_event_id`. Give the refund its own stable `external_event_id` and retain the
original order and line. Read the receipt with `supplies.get` or inspect `supplies.list`.
A 200 duplicate result can identify an already retained original. Preserve original inputs and
reconcile uncertainty before resending.

## Processing, reporting and exports

After CORE acceptance, inspect `customerVat.listEvents`, `customerVat.getAttention` and
`customerVat.getArticle59cTurnover`. Follow the recorded event and rule revision for any
classification declaration, selected source option, provisional rate or reprocess operation.
Provisional rate selection needs an eligible unlocked event and stable `event.product_reference`
and applicable `event.variant_reference`, plus the expected revision. Retirement requires the
retained rule ID and its current revision.

For operational views use `customerVat.getOssPreview` or `customerVat.getIossPreview` and
the reporting methods for the intended period. `reports.getFilingPrepWorkspace` describes
readiness and blockers. Locking an eligible period and marking it filed require their
own authority and state. CORE recording of a filed period is distinct from submitting
a statutory filing. Both filing mutations reject sandbox requests.

For CSV or structured JSON, retain the original response for `prepareDownload()`.
For an immutable export, obtain the record from `reports.listLockedUnionOssReturnPeriods`.

```ts
const response = await client.reports.downloadLockedUnionOssExport({
  path: { exportID: record.id },
});
const artifact = await prepareDownload(response, {
  expectedSha256Hex: record.sha256_hex,
  expectedByteLength: record.byte_size,
});
```

The ID is already a `bigint`. Pass it directly. Choose your own destination and output
policy and write `artifact.bytes` unchanged.

## Positive responses that need specific prerequisites

The local browser audit verified 49 of 55 positive method scenarios. The six remaining method
examples are synthetic input shapes. Their positive paths require the following conditions.

| Method | Prerequisite and observed restriction |
| --- | --- |
| `classification.lookupCode` | Retained applicable catalog and matching exact code. The local catalog was unavailable. |
| `customerVat.declareClassification` | Owned, eligible event and a matching edition at the event date. No qualifying edition was present. |
| `customerVat.selectSourceOption` | Current source-backed option for the event and revision, confirmed conditions, and any required circumstances. The evidence was unavailable. |
| `information.previewVat` | Retained numeric source option for the same exact query. No qualifying option was present. |
| `reports.markUnionOssReturnPeriodFiled` | Operational authorization and an eligible locked period. The synthetic period remained review-required. |
| `sme.checkEligibility` | Applicable retained national SME data for the country and date. The local PL data set was unavailable. |

The IOSS threshold check returned a positive result using EUR consignment minor units.
The OSS branch requires applicable Article 59c evidence. A missing prerequisite is a
valid API outcome. See [troubleshooting](TROUBLESHOOTING.md).

## Durable sale and partial refund

1. Migrate the application-owned PostgreSQL primary, then enroll the trusted operational
   binding with an opaque credential reference.
2. Capture the same sale intent as above. Enqueue it inside the application transaction or
   forward it from a committed outbox. Capture the dependent refund and enqueue it with
   `saleJobId` from the admission result. The worker resolves the original remote UUID
   from the verified receipt before it freezes the refund request.
3. Start a worker with a server-side secret resolver. Inspect local jobs with
   `queue.getJob(binding.id, jobId)` and binding operations with the adapter. A job can wait
   for its dependency, schedule retry or require attention before CORE accepts it.
4. Drain the worker during shutdown and reconcile unknown outcomes. Leave automatic
   ambiguous replay disabled. A delivered receipt establishes remote acceptance.
   Check Customer VAT processing and filing readiness independently.

[Typed workflow functions](../examples/workflows.mts) ·
[Worker and storage operations](../packages/durable/README.md) ·
[PostgreSQL migration, outbox, recovery and upgrade](../packages/durable-postgres/README.md)
