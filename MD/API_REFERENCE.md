# CORE method reference

Generated from the pinned public CORE contract, operation catalog and JS method map. Run `npm run generate` from the SDK checkout.

All 55 methods in 14 modules. The examples use synthetic inputs and an existing `VatClient`. Replace example identifiers with records from the same account, data environment and deployment. A valid request shape still requires the stated business evidence and authority.

Per-call controls are `signal`, `timeoutMs` and `deadlineMs`. Set `maxResponseBytes` as a constructor option on `createVatClient()` or `createHttpTransport()`. The limit applies after HTTP decompression and accepts positive integer byte counts up to 128 MiB. The default is 16 MiB. Configure `retry` on `createVatClient()`.

Strict context protection supplies `X-VAT-Expected-Context` automatically for protected requests. Leave that header out of call options in strict mode.

Binary and CSV responses expose `kind: "bytes"` and `data: Uint8Array`. Structured JSON responses expose `kind: "json"` and typed `data`. Pass the original attachment response to `prepareDownload()` to obtain its original artifact in the prepared download's `bytes` property.

Response `metadata` carries HTTP status, request ID, data environment, rate limits, Retry-After and selected content headers when available. HTTP failures raise `VatTransportError`. Uncertain writes can raise `UnknownOutcomeError`.

[Setup and security](GUIDE.md) · [Business examples and prerequisites](WORKFLOWS.md) · [OpenAPI schemas](../contract/openapi.yaml) · [Operation catalog](../contract/operations.json)

- [auth](#auth) · 3 methods
- [classification](#classification) · 1 methods
- [compliance](#compliance) · 3 methods
- [customerVat](#customervat) · 12 methods
- [information](#information) · 3 methods
- [registrations](#registrations) · 3 methods
- [reports](#reports) · 11 methods
- [sme](#sme) · 2 methods
- [sources](#sources) · 4 methods
- [supplies](#supplies) · 3 methods
- [system](#system) · 2 methods
- [taxClasses](#taxclasses) · 2 methods
- [transactions](#transactions) · 4 methods
- [vat](#vat) · 2 methods

## auth

### `auth.claimAgentApiKey`

**Route:** `POST /agent/auth/claim`

Retrieve a sandbox agent key after approval.

Retrieve the key using the short-lived claim token. Retried claims return the same active key while the token is valid.

- Authentication: Registration claim token. Scopes: none.
- Data environments: no data-environment requirement.
- Effect: Discloses the approved sandbox credential to a valid claim token.
- Retry classification: `claim_polling`. Server context assertion: unavailable.
- Types: `ApiInput<"auth.claimAgentApiKey">` and `ApiResult<"auth.claimAgentApiKey">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `body` | Required | `object` | application/json |
| `body.claim_token` | Required | `string` | See linked schema. |

```ts
const result = await client.auth.claimAgentApiKey({
  "body": {
    "claim_token": "REPLACE_WITH_APPROVED_CLAIM_TOKEN",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Approved credential. Send it in X-API-Key for subsequent HTTPS requests. | `application/json` `object` · `credential_type` (`"api_key"`), `api_key` (`string`), `environment` (`"sandbox"`), `scopes` (`array of "calculate-only"`), `expires_at` (`string / date-time`) | `Cache-Control` |
| `400` | Invalid or expired claim token. | — | — |
| `403` | The account holder rejected the registration. | — | — |
| `409` | Approval is pending or the registration has closed. | `application/json` `ErrorResponse` | `Retry-After` |
| `421` | HTTPS required. | — | — |
| `429` | Request rate limit exceeded. | — | — |
| `500` | Claim is temporarily unavailable. | — | — |

### `auth.getContext`

**Route:** `GET /v1/auth/context`

Verify the authenticated API key's account and data environment.

Available to all four customer scopes. Discovery grants no VAT treatment or filing authority.

- Authentication: API key. Scopes: `full`, `read-only`, `calculate-only`, `classification-resolve`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"auth.getContext">` and `ApiResult<"auth.getContext">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |

```ts
const result = await client.auth.getContext({});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Authenticated data context and assigned scopes. | `application/json` `AuthContext` · `context_id` (`AuthContextID`), `environment` (`"sandbox" / "production"`), `scopes` (`array of string`) | `Cache-Control`, `X-Request-ID`, `X-VAT-Environment` |
| `400` | Malformed or repeated context assertion. | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `401` | Missing or invalid API key. | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `421` | HTTPS required. | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `429` | Applicable key or IP rate limit exceeded. | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment`, `Retry-After` |
| `503` | Key data environment unavailable. | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |

### `auth.startAgentRegistration`

**Route:** `POST /agent/auth`

Request approval for a sandbox agent key.

Start an anonymous registration for the customer’s public Account ID. The request appears in the account holder’s API Keys inventory.

- Authentication: Anonymous. Scopes: none.
- Data environments: no data-environment requirement.
- Effect: Creates a pending sandbox key approval request.
- Retry classification: `registration_no_retry`. Server context assertion: unavailable.
- Types: `ApiInput<"auth.startAgentRegistration">` and `ApiResult<"auth.startAgentRegistration">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `body` | Required | `object` | application/json |
| `body.type` | Required | `"anonymous"` | See linked schema. |
| `body.requested_credential_type` | Required | `"api_key"` | See linked schema. |
| `body.account_id` | Required | `string / uuid` | Public Account ID shared by the account holder. |
| `body.agent_name` | Required | `string` | Name displayed for the account holder to review. |

```ts
const result = await client.auth.startAgentRegistration({
  "body": {
    "type": "anonymous",
    "requested_credential_type": "api_key",
    "agent_name": "Example client",
    "account_id": "00000000-0000-4000-8000-000000000001",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `202` | Pending registration. Share the registration ID so the account holder can match the request in API Keys. Keep the claim token private. | `application/json` `object` · `registration_id` (`string / uuid`), `claim_token` (`string`), `verification_uri` (`string / uri`), `expires_in` (`integer`), `interval` (`integer`), `environment` (`"sandbox"`), `scopes` (`array of "calculate-only"`) | `Cache-Control` |
| `400` | Invalid or unsupported registration request. | — | — |
| `404` | Account is unavailable. | — | — |
| `421` | HTTPS required. | — | — |
| `429` | Request rate limit or account pending request limit exceeded. | — | — |
| `500` | Registration is temporarily unavailable. | — | — |

## classification

### `classification.lookupCode`

**Route:** `GET /v1/classification-codes/{scheme}/{code}`

Look up an exact CN or CPA code in official source data.

Uses the retained official catalog covering the requested date and edition. The date defaults to the current UTC date. This lookup reports catalog facts. Use the informational VAT resolver to evaluate source rates and conditions.

- Authentication: Anonymous. Scopes: none.
- Data environments: no data-environment requirement.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: unavailable.
- Types: `ApiInput<"classification.lookupCode">` and `ApiResult<"classification.lookupCode">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `path.scheme` | Required | `"cn" / "cpa"` | See linked schema. |
| `path.code` | Required | `string` | See linked schema. |
| `query.catalog_version` | Optional | `string` | See linked schema. |
| `query.legal_date` | Optional | `string / date` | Date used to select the catalog edition. Defaults to the current UTC date. |

```ts
const result = await client.classification.lookupCode({
  "path": {
    "code": "49019900",
    "scheme": "cn",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Exact catalog node and public official-source provenance | `application/json` `ClassificationInformationalCode` · `schema_version` (`"classification-information/v1"`), `scheme` (`"cn" / "cpa"`), `exact_code` (`string`), `display_code` (`string`), `official_description` (`string`), `is_leaf` (`boolean`), `catalog` (`ClassificationCatalogBinding`), `knowledge_time` (`string / date-time`), `source_sha256` (`string`), `source_retrieved_at` (`string / date-time`) | `Cache-Control` |
| `400` | Invalid scheme, code, catalog version, legal date, or query | `application/json` `ErrorResponse` | — |
| `404` | No retained official catalog covers the requested scheme, date and edition, or the selected catalog lacks the code. | `application/json` `ErrorResponse` | — |
| `409` | Multiple retained official catalogs cover the request. Specify the edition. | `application/json` `ErrorResponse` | — |
| `429` | Distributed classification limit exceeded | — | — |
| `503` | Classification service or distributed limiter unavailable | — | — |

## compliance

### `compliance.checkThreshold`

**Route:** `POST /v1/vat/threshold-check`

Threshold Check.

Check a VAT threshold. Behavior depends on the threshold type:
- **OSS**: Selects the approved immutable Article 59c policy for the supplier's
  establishment Member State and evaluates candidate net turnover for both the current and
  preceding calendar years at the authenticated source-event cutoff. Zero/exempt and
  review-pending candidates remain in coverage. Missing classification, statutory scope,
  source time, establishment, or governed currency evidence returns 422 rather than a
  partial exceeded/remaining result. Daily ECB reporting FX is not legal threshold evidence.
- **IOSS**: Validates a single consignment amount against the €150 threshold (Art. 369l).
  No transaction aggregation is performed.

Requires a V2 API key with `full` or `read-only` scope.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Evaluates reported threshold evidence.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"compliance.checkThreshold">` and `ApiResult<"compliance.checkThreshold">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `body` | Required | `ThresholdCheckRequest` | application/json |
| `body.threshold_type` | Required | `"oss" / "ioss"` | Threshold type. Determines check behavior. |
| `body.from` | Optional | `string / date` | Start date (OSS only). If supplied, must be 1 January of the cutoff year. |
| `body.to` | Optional | `string / date` | Inclusive UTC cutoff date (OSS only). Cannot be in the future; defaults to the current instant. |
| `body.amount_minor` | Optional | `bigint or safe integer number` | Consignment value in EUR minor units (IOSS only). Required when threshold_type is "ioss". |

```ts
const result = await client.compliance.checkThreshold({
  "body": {
    "threshold_type": "ioss",
    "amount_minor": 14999,
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Threshold check result | `application/json` `ThresholdCheckResponse` · `threshold_type` (`"oss" / "ioss"`), `threshold_minor` (`bigint`), `currency` (`string`), `currency_scale` (`integer`), `current_minor` (`bigint`), `source_event_count` (`bigint`), `remaining_minor` (`bigint`), `percentage_used` (`integer`), `exceeded` (`boolean`), `warning` (`boolean`), `previous_year_minor` (`bigint`, optional), `previous_year_event_count` (`bigint`, optional), `current_comparison` (`"unknown" / "at_or_below" / "above"`, optional), `previous_comparison` (`"unknown" / "at_or_below" / "above"`, optional), `evidence_status` (`"resolved" / "incomplete_evidence"`, optional), `article_59c_applicability_status` (`"applicable" / "not_applicable" / "incomplete_evidence" / "conflicting_evidence"`, optional), `threshold_evidence_status` (`"complete" / "incomplete" / "conflicting" / "not_applicable"`, optional), `filing_readiness` (`"ready" / "not_ready" / "unknown" / "unsupported" / "blocked_by_treatment" / "not_required"`, optional), `current_year_candidate_event_count` (`bigint`, optional), `preceding_year_candidate_event_count` (`bigint`, optional), `current_year_excluded_event_count` (`bigint`, optional), `preceding_year_excluded_event_count` (`bigint`, optional), `current_year_blocking_event_count` (`bigint`, optional), `preceding_year_blocking_event_count` (`bigint`, optional), `current_year_coverage` (`array of Article59cCoverageGroup`, optional), `preceding_year_coverage` (`array of Article59cCoverageGroup`, optional), `current_year_crossing` (`Article59cCrossingEvidence`, optional), `preceding_year_crossing` (`Article59cCrossingEvidence`, optional), `historical_crossing_proven` (`boolean`), `treatment_triggers` (`array of Article59cTreatmentTrigger`, optional), `primary_treatment_driver` (`string`, optional), `legal_effective_date` (`string / date`, optional), `establishment_country` (`string`, optional), `policy_version` (`string`, optional), `policy_digest` (`string`, optional), `release_version` (`string`, optional), `release_digest` (`string`, optional), `cutoff_at` (`string / date-time`, optional), `issues` (`array of string`, optional), `eur_only` (`boolean`, optional), `converted_currencies` (`array of string`, optional), `unconverted_currencies` (`array of string`, optional), `disclaimer` (`string`, optional) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Invalid request | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | Threshold not found for the given type | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `422` | Governed Article 59c evidence is incomplete or conflicting (OSS only) | `application/json` `Article59cEvidenceIncompleteResponse` | `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `compliance.getThresholdStatus`

**Route:** `GET /v1/compliance/threshold-status`

Compliance Threshold Status.

Returns governed Article 59c threshold evidence for the current and preceding calendar
years in the approved establishment currency. Incomplete evidence produces an empty
`checks` array and bounded issue codes; it never produces an understated legal-looking
comparison. Threshold evidence remains separate from sole-establishment, taxation-option,
registration, and filing-readiness conditions.
IOSS is per-consignment and not included — use POST /v1/vat/threshold-check for IOSS validation.

Requires a V2 API key with `full` or `read-only` scope.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"compliance.getThresholdStatus">` and `ApiResult<"compliance.getThresholdStatus">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |

```ts
const result = await client.compliance.getThresholdStatus({});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Compliance status | `application/json` `ComplianceStatusResponse` · `checks` (`array of ThresholdCheckResponse`), `period` (`object`), `eur_only` (`boolean`), `converted_currencies` (`array of string`, optional), `unconverted_currencies` (`array of string`, optional), `disclaimer` (`string`), `evidence_status` (`"resolved" / "incomplete_evidence" / "conflicting_evidence" / "not_applicable"`), `article_59c_applicability_status` (`"applicable" / "not_applicable" / "incomplete_evidence" / "conflicting_evidence"`), `threshold_evidence_status` (`"complete" / "incomplete" / "conflicting" / "not_applicable"`), `filing_readiness` (`"ready" / "not_ready" / "unknown" / "unsupported" / "blocked_by_treatment" / "not_required"`), `current_year_candidate_event_count` (`bigint`), `preceding_year_candidate_event_count` (`bigint`), `current_year_excluded_event_count` (`bigint`), `preceding_year_excluded_event_count` (`bigint`), `current_year_blocking_event_count` (`bigint`), `preceding_year_blocking_event_count` (`bigint`), `current_year_coverage` (`array of Article59cCoverageGroup`), `preceding_year_coverage` (`array of Article59cCoverageGroup`), `historical_crossing_proven` (`boolean`), `treatment_triggers` (`array of Article59cTreatmentTrigger`), `primary_treatment_driver` (`string`), `legal_effective_date` (`string / date`), `issues` (`array of string`, optional) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Malformed or repeated context assertion. | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `compliance.listVatThresholds`

**Route:** `GET /v1/vat/thresholds`

List VAT Thresholds.

Retrieve EU VAT thresholds (OSS and IOSS). Public endpoint — no authentication required.
Results are cached for 1 hour.

- Authentication: Anonymous. Scopes: none.
- Data environments: no data-environment requirement.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: unavailable.
- Types: `ApiInput<"compliance.listVatThresholds">` and `ApiResult<"compliance.listVatThresholds">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `query.type` | Optional | `"oss" / "ioss"` | Filter by threshold type. |
| `query.country` | Optional | `string` | ISO 3166-1 alpha-2 country code filter (e.g. EU, DE). |
| `query.date` | Optional | `string` | Reference date (YYYY-MM-DD). Returns thresholds effective as of this date. |

```ts
const result = await client.compliance.listVatThresholds({
  "query": {
    "country": "DE",
    "date": "2026-01-02",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Threshold list | `application/json` `ThresholdListResponse` · `thresholds` (`array of ThresholdItem`) | `X-Request-ID` |
| `400` | Invalid request parameters | `application/json` `ErrorResponse` | — |
| `500` | Internal server error | `application/json` `ErrorResponse` | — |

## customerVat

### `customerVat.declareClassification`

**Route:** `POST /v1/information/customer-vat/classification`

Declare an informational product classification.

Account scope comes only from authenticated server context, never from the request body.
Requires full API scope for writes.
Retains customer declarations and provenance without granting filing authority or changing locked periods.

- Authentication: API key. Scopes: `full`.
- Data environments: operational, sandbox.
- Effect: Saves a customer classification declaration.
- Retry classification: `mutation_no_retry`. Server context assertion: supported.
- Types: `ApiInput<"customerVat.declareClassification">` and `ApiResult<"customerVat.declareClassification">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `body` | Required | `CustomerVATClassificationRequest` | application/json |
| `body.event_id` | Required | `string / uuid` | See linked schema. |
| `body.scheme` | Required | `"cn" / "cpa"` | See linked schema. |
| `body.code` | Required | `string` | Full eight-digit CN or six-digit CPA item code. |
| `body.catalog_version` | Optional | `string` | See linked schema. |

```ts
const result = await client.customerVat.declareClassification({
  "body": {
    "scheme": "cn",
    "code": "49019900",
    "event_id": "00000000-0000-4000-8000-000000000001",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Operational VAT evaluation after saving the classification. | `application/json` `CustomerVATResult` · `display` (`CustomerVATDisplay`), `event` (`CustomerVATEvent`), `state` (`"queued" / "review" / "calculated" / "locked" / "no_charge"`), `issue` (`string`), `scope` (`CustomerVATScope`), `information` (`CustomerVATInformation`), `calculation` (`CustomerVATCalculation`, optional), `rule_id` (`string`, optional), `rule_revision` (`integer`, optional), `input_digest` (`string`), `original_calculation_digest` (`string`, optional), `original_review_event_id` (`string`, optional), `informational_only` (`"true"`), `filing_ready` (`"false"`), `source_alternatives` (`CustomerVATInformation`, optional), `source_rule_revision` (`integer`, optional), `provisional_product_revision` (`integer`, optional), `shopify_classification` (`CustomerVATHistoricalShopifyClassification`, optional), `catalog_classification` (`CustomerVATCatalogClassification`, optional), `operational_review` (`CustomerVATOperationalReview`, optional), `classification_candidates` (`array of CustomerVATClassificationCandidate`, optional), `store_default` (`"true"`, optional), `provisional` (`"true"`, optional) | `X-VAT-Environment` |
| `400` | Invalid fields, dates or confirmations. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Authentication required. | — | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | Owned record not found. | — | `X-VAT-Environment` |
| `409` | Changed evidence, revision conflict or locked economic period. | — | `X-VAT-Environment` |
| `422` | No usable catalog classification for the requested scope. | — | `X-VAT-Environment` |
| `429` | Rate limit exceeded. | — | `X-VAT-Environment` |
| `503` | Source or operational reader temporarily unavailable. | — | `X-VAT-Environment` |

### `customerVat.getArticle59cTurnover`

**Route:** `GET /v1/information/customer-vat/article59c`

Inspect account-wide annual Article 59c turnover.

Requires full or read-only API scope. The account comes from authentication.
Returns observed current and preceding-year turnover, four quarterly subdivisions,
historical threshold crossings, customer declarations and explicit coverage issues.
Monitoring is independent of OSS registration. Progress is supplied when customer
coverage and source evidence support it. The result is informational_only with
filing_ready=false. It grants no filing authority and changes no economic records.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"customerVat.getArticle59cTurnover">` and `ApiResult<"customerVat.getArticle59cTurnover">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.year` | Required | `integer` | Canonical calendar-year integer from 2000 through the current UTC year plus one. A future year returns an unknown comparison. |

```ts
const result = await client.customerVat.getArticle59cTurnover({
  "query": {
    "year": 2026,
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Annual Article 59c monitoring with customer declarations and coverage. | `application/json` `CustomerAnnualArticle59c` · `schema_version` (`"customer-article59c-annual/v1"`), `year` (`integer`), `as_of` (`string / date`), `year_status` (`"in_progress" / "completed" / "future"`), `informational_only` (`"true"`), `simulated` (`"true"`, optional), `filing_ready` (`"false"`), `article_59c` (`CustomerArticle59c`), `applicability_reason` (`"multiple_establishments" / "establishment_outside_eu"`, optional), `previous_comparison` (`"unknown" / "at_or_below" / "above" / "not_applicable"`), `previous_year_scenario` (`CustomerPreviousYearScenario`, optional), `progress_percent` (`string or null`), `observed_progress_percent` (`string or null`), `remaining_amount_minor` (`string or null`), `exceeded_amount_minor` (`string or null`), `coverage_status` (`"incomplete" / "complete_customer_data"`), `customer_declarations` (`CustomerOSSDeclarations or null`), `customer_declarations_revision` (`integer`), `quarters` (`array of CustomerArticle59cQuarter`), `qualifying_countries` (`array of string`), `recent_qualifying_activity` (`array of CustomerOSSActivity`), `observed_imported_amounts` (`array of CustomerObservedImported`), `issues` (`array of CustomerOSSIssue`), `disclaimer` (`string`) | `X-VAT-Environment` |
| `400` | Invalid or unsupported calendar year. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Authentication required. | — | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `429` | Rate limit exceeded. | — | `X-VAT-Environment` |
| `503` | Source or operational reader temporarily unavailable. | — | `X-VAT-Environment` |

### `customerVat.getAttention`

**Route:** `GET /v1/information/customer-vat/attention`

Count unresolved current customer VAT imports.

Account-owned operational review count, capped at 100 with has_more. Completed informational calculations do not require a governed Mapping approval.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"customerVat.getAttention">` and `ApiResult<"customerVat.getAttention">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |

```ts
const result = await client.customerVat.getAttention({});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Count of unresolved events in the current account. | `application/json` `CustomerVATAttentionResponse` · `pending_count` (`integer`), `has_more` (`boolean`) | `X-VAT-Environment` |
| `400` | Malformed or repeated context assertion. | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `401` | Authentication required. | — | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `503` | Operational reader unavailable. | — | `X-VAT-Environment` |

### `customerVat.getIossPreview`

**Route:** `GET /v1/information/customer-vat/ioss`

Inspect or export an informational IOSS month preview.

Account scope comes only from authenticated server context, never from the request body.
Requires full or read-only API scope.
Retains customer declarations and provenance without granting filing authority or changing locked periods.
No registration number is required. Includes eligible destination VAT and linked corrections; establishes no filing or customs treatment.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"customerVat.getIossPreview">` and `ApiResult<"customerVat.getIossPreview">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.period` | Required | `string` | See linked schema. |
| `query.format` | Optional | `"csv" / "json"` | See linked schema. |

```ts
const result = await client.customerVat.getIossPreview({
  "query": {
    "format": "json",
    "period": "2026-01",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Monthly IOSS preview as JSON or CSV, according to the format parameter. | `application/json` `CustomerIOSSReport` · `schema_version` (`"customer-operational-ioss/v1"`), `period` (`string`), `as_of` (`string / date`), `period_open` (`boolean`), `report_mode` (`"registration_independent_preview" / "simulated"`), `informational_only` (`"true"`), `filing_ready` (`"false"`), `submitted` (`"false"`), `issues` (`array of CustomerOSSIssue`), `currency` (`string`), `rows` (`array of CustomerIOSSRow`), `warnings` (`array of OSSQuarterlySummaryWarning`), `source_event_count` (`integer`), `included_source_event_count` (`integer`), `excluded_source_event_count` (`integer`), `simulated` (`"true"`, optional)<br>`text/csv` `Uint8Array` | `X-VAT-Environment`, `Content-Disposition` |
| `400` | Invalid fields, dates or confirmations. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Authentication required. | — | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | Owned record not found. | — | `X-VAT-Environment` |
| `409` | Changed evidence, revision conflict or locked economic period. | — | `X-VAT-Environment` |
| `422` | No usable catalog classification for the requested scope. | — | `X-VAT-Environment` |
| `429` | Rate limit exceeded. | — | `X-VAT-Environment` |
| `503` | Source or operational reader temporarily unavailable. | — | `X-VAT-Environment` |

### `customerVat.getOssPreview`

**Route:** `GET /v1/information/customer-vat/oss`

Inspect or export operational Union OSS calculations.

Account scope comes only from authenticated server context, never from the request body.
Requires full or read-only API scope.
Retains customer declarations and provenance without granting filing authority or changing locked periods.
customer_declarations_revision is the account-wide save revision; customer_declarations contains values for the requested year.
Missing or ambiguous registration produces a registration_independent_preview in EUR, subject to the same destination-place-of-supply checks.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"customerVat.getOssPreview">` and `ApiResult<"customerVat.getOssPreview">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.period` | Required | `string` | See linked schema. |
| `query.format` | Optional | `"csv" / "json"` | See linked schema. |

```ts
const result = await client.customerVat.getOssPreview({
  "query": {
    "format": "json",
    "period": "2026-Q1",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Operational Union OSS preview as JSON or CSV, according to the format parameter. | `application/json` `CustomerOSSReport` · `schema_version` (`"customer-operational-oss/v1"`), `period` (`string`), `as_of` (`string / date`), `period_open` (`boolean`), `informational_only` (`"true"`), `simulated` (`"true"`, optional), `filing_ready` (`"false"`), `submitted` (`"false"`), `source_coverage` (`CustomerOSSSourceCoverage`, optional), `coverage_status` (`"incomplete" / "complete_customer_data"`), `customer_declarations` (`CustomerOSSDeclarations or null`), `customer_declarations_revision` (`integer`), `article_59c` (`CustomerArticle59c`), `recent_qualifying_activity` (`array of CustomerOSSActivity`), `qualifying_countries` (`array of string`), `issues` (`array of CustomerOSSIssue`), `report_mode` (`"operational" / "registration_independent_preview"`), `provisional_event_count` (`integer`), `provisional_amounts` (`array of CustomerProvisionalAmount`), `registration_status` (`"active" / "required" / "ambiguous" / "details_incomplete"`), `return_status` (`"not_locked" / "locked" / "filed"`), `quarters` (`array of CustomerArticle59cQuarter`, optional), `observed_imported_amounts` (`array of CustomerObservedImported`, optional), `operational_estimate` (`CustomerOperationalEstimate`, optional), `union_oss_supply_outcomes` (`array of CustomerOSSScopeCount`, optional), `union_oss_filing_review` (`CustomerOSSFilingReview`, optional), `oss_preparation` (`CustomerOSSPreparation`, optional), `disclaimer` (`string`), `summary` (`CustomerUnionOSSSummary or null`)<br>`text/csv` `Uint8Array` | `X-VAT-Environment`, `Content-Disposition` |
| `400` | Invalid fields, dates or confirmations. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Authentication required. | — | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | Owned record not found. | — | `X-VAT-Environment` |
| `409` | Changed evidence, revision conflict or locked economic period. | — | `X-VAT-Environment` |
| `422` | No usable catalog classification for the requested scope. | — | `X-VAT-Environment` |
| `429` | Rate limit exceeded. | — | `X-VAT-Environment` |
| `503` | Source or operational reader temporarily unavailable. | — | `X-VAT-Environment` |

### `customerVat.listEvents`

**Route:** `GET /v1/information/customer-vat/events`

List customer operational VAT results.

Account scope comes only from authenticated server context, never from the request body.
Requires full or read-only API scope.
Retains customer declarations and provenance without granting filing authority or changing locked periods.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"customerVat.listEvents">` and `ApiResult<"customerVat.listEvents">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.event_id` | Optional | `string / uuid` | See linked schema. |
| `query.pending_only` | Optional | `boolean` | Filter queued and review events before the 200-result limit. |
| `query.country` | Optional | `string` | Filter by destination country. |
| `query.period` | Optional | `string` | Filter by a supported Union OSS quarter. |
| `query.limit` | Optional | `integer` | Maximum events per page. |
| `query.cursor` | Optional | `string` | Opaque next_cursor from the preceding events response. Retain the same account and filters. |

```ts
const result = await client.customerVat.listEvents({
  "query": {
    "limit": 5,
    "pending_only": false,
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Page of current customer VAT evaluations. | `application/json` `CustomerVATEventsResponse` · `events` (`array of CustomerVATResult`), `informational_only` (`"true"`), `filing_ready` (`"false"`), `filters` (`object`, optional), `next_cursor` (`string`, optional) | `X-VAT-Environment` |
| `400` | Invalid fields, dates or confirmations. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Authentication required. | — | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | Owned record not found. | — | `X-VAT-Environment` |
| `409` | Changed evidence, revision conflict or locked economic period. | — | `X-VAT-Environment` |
| `422` | No usable catalog classification for the requested scope. | — | `X-VAT-Environment` |
| `429` | Rate limit exceeded. | — | `X-VAT-Environment` |
| `503` | Source or operational reader temporarily unavailable. | — | `X-VAT-Environment` |

### `customerVat.listRules`

**Route:** `GET /v1/information/customer-vat/rules`

List current customer product VAT choices.

Account scope comes only from authenticated server context, never from the request body.
Requires full or read-only API scope.
Retains customer declarations and provenance without granting filing authority or changing locked periods.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"customerVat.listRules">` and `ApiResult<"customerVat.listRules">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |

```ts
const result = await client.customerVat.listRules({});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Current saved product VAT rules and their revisions. | `application/json` `CustomerVATRulesResponse` · `rules` (`array of CustomerVATRule`) | `X-VAT-Environment` |
| `400` | Invalid fields, dates or confirmations. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Authentication required. | — | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | Owned record not found. | — | `X-VAT-Environment` |
| `409` | Changed evidence, revision conflict or locked economic period. | — | `X-VAT-Environment` |
| `422` | No usable catalog classification for the requested scope. | — | `X-VAT-Environment` |
| `429` | Rate limit exceeded. | — | `X-VAT-Environment` |
| `503` | Source or operational reader temporarily unavailable. | — | `X-VAT-Environment` |

### `customerVat.reprocess`

**Route:** `POST /v1/information/customer-vat/reprocess`

Reprocess an unlocked customer transaction.

Account scope comes only from authenticated server context, never from the request body.
Requires full API scope for writes.
Retains customer declarations and provenance without granting filing authority or changing locked periods.

- Authentication: API key. Scopes: `full`.
- Data environments: operational, sandbox.
- Effect: Reprocesses an unlocked customer transaction.
- Retry classification: `mutation_no_retry`. Server context assertion: supported.
- Types: `ApiInput<"customerVat.reprocess">` and `ApiResult<"customerVat.reprocess">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `body` | Required | `CustomerVATEventRequest` | application/json |
| `body.event_id` | Required | `string / uuid` | See linked schema. |

```ts
const result = await client.customerVat.reprocess({
  "body": {
    "event_id": "00000000-0000-4000-8000-000000000001",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Operational VAT evaluation after reprocessing the event. | `application/json` `CustomerVATResult` · `display` (`CustomerVATDisplay`), `event` (`CustomerVATEvent`), `state` (`"queued" / "review" / "calculated" / "locked" / "no_charge"`), `issue` (`string`), `scope` (`CustomerVATScope`), `information` (`CustomerVATInformation`), `calculation` (`CustomerVATCalculation`, optional), `rule_id` (`string`, optional), `rule_revision` (`integer`, optional), `input_digest` (`string`), `original_calculation_digest` (`string`, optional), `original_review_event_id` (`string`, optional), `informational_only` (`"true"`), `filing_ready` (`"false"`), `source_alternatives` (`CustomerVATInformation`, optional), `source_rule_revision` (`integer`, optional), `provisional_product_revision` (`integer`, optional), `shopify_classification` (`CustomerVATHistoricalShopifyClassification`, optional), `catalog_classification` (`CustomerVATCatalogClassification`, optional), `operational_review` (`CustomerVATOperationalReview`, optional), `classification_candidates` (`array of CustomerVATClassificationCandidate`, optional), `store_default` (`"true"`, optional), `provisional` (`"true"`, optional) | `X-VAT-Environment` |
| `400` | Invalid fields, dates or confirmations. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Authentication required. | — | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | Owned record not found. | — | `X-VAT-Environment` |
| `409` | Changed evidence, revision conflict or locked economic period. | — | `X-VAT-Environment` |
| `422` | No usable catalog classification for the requested scope. | — | `X-VAT-Environment` |
| `429` | Rate limit exceeded. | — | `X-VAT-Environment` |
| `503` | Source or operational reader temporarily unavailable. | — | `X-VAT-Environment` |

### `customerVat.retireRule`

**Route:** `POST /v1/information/customer-vat/retire`

Retire a customer-owned product rule.

Account scope comes only from authenticated server context, never from the request body.
Requires full API scope for writes.
Retains customer declarations and provenance without granting filing authority or changing locked periods.

- Authentication: API key. Scopes: `full`.
- Data environments: operational, sandbox.
- Effect: Retires a customer-owned product rule.
- Retry classification: `mutation_no_retry`. Server context assertion: supported.
- Types: `ApiInput<"customerVat.retireRule">` and `ApiResult<"customerVat.retireRule">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `body` | Required | `CustomerVATRetireRequest` | application/json |
| `body.rule_id` | Required | `string / uuid` | See linked schema. |
| `body.expected_revision` | Required | `integer` | See linked schema. |

```ts
const result = await client.customerVat.retireRule({
  "body": {
    "expected_revision": 1,
    "rule_id": "00000000-0000-4000-8000-000000000001",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Customer VAT rule retired. | `application/json` `CustomerVATRetireResponse` · `retired` (`"true"`) | `X-VAT-Environment` |
| `400` | Invalid fields, dates or confirmations. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Authentication required. | — | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | Owned record not found. | — | `X-VAT-Environment` |
| `409` | Changed evidence, revision conflict or locked economic period. | — | `X-VAT-Environment` |
| `422` | No usable catalog classification for the requested scope. | — | `X-VAT-Environment` |
| `429` | Rate limit exceeded. | — | `X-VAT-Environment` |
| `503` | Source or operational reader temporarily unavailable. | — | `X-VAT-Environment` |

### `customerVat.saveOssContext`

**Route:** `POST /v1/information/customer-vat/oss-context`

Save customer OSS establishment and coverage declarations.

Account scope comes only from authenticated server context, never from the request body.
Requires full API scope for writes.
Retains customer declarations and provenance without granting filing authority or changing locked periods.

- Authentication: API key. Scopes: `full`.
- Data environments: operational, sandbox.
- Effect: Saves customer OSS context declarations.
- Retry classification: `mutation_no_retry`. Server context assertion: supported.
- Types: `ApiInput<"customerVat.saveOssContext">` and `ApiResult<"customerVat.saveOssContext">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `body` | Required | `CustomerOSSContextRequest` | application/json |
| `body.revision` | Optional | `integer` | See linked schema. |
| `body.establishment_country` | Required | `string` | See linked schema. |
| `body.sole_establishment` | Required | `boolean` | See linked schema. |
| `body.coverage_through` | Required | `string / date` | Reconciled coverage date or assumptions reference date when source coverage is incomplete. Cannot be in the future. |
| `body.source_coverage_declared` | Optional | `boolean` | Set to false if coverage_through is only a reference date. |
| `body.previous_year_complete` | Required | `boolean` | See linked schema. |
| `body.previous_year_assumption` | Optional | `object` | Optional full preceding-year net estimate if source history is incomplete. Compared separately without changing imported totals, reporting eligibility, or coverage. |
| `body.previous_year_assumption.currency` | Required | `string` | Currency of the retained preceding-year threshold for the declared sole establishment. |
| `body.previous_year_assumption.net_amount` | Required | `string` | See linked schema. |
| `body.destination_taxation_option_from` | Optional | `string / date` | Actual effective date of an existing customer-declared election, not an election performed by this API. |

```ts
const result = await client.customerVat.saveOssContext({
  "body": {
    "establishment_country": "DE",
    "sole_establishment": true,
    "coverage_through": "2026-03-31",
    "previous_year_complete": false,
    "revision": 0,
    "source_coverage_declared": true,
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Customer declarations saved. | `application/json` `CustomerOSSContextSaveResponse` · `saved` (`"true"`), `customer_declared` (`"true"`) | `X-VAT-Environment` |
| `400` | Invalid fields, dates or confirmations. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Authentication required. | — | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | Owned record not found. | — | `X-VAT-Environment` |
| `409` | Changed evidence, revision conflict or locked economic period. | — | `X-VAT-Environment` |
| `422` | No usable catalog classification for the requested scope. | — | `X-VAT-Environment` |
| `429` | Rate limit exceeded. | — | `X-VAT-Environment` |
| `503` | Source or operational reader temporarily unavailable. | — | `X-VAT-Environment` |

### `customerVat.saveProvisionalRate`

**Route:** `POST /v1/information/customer-vat/provisional-rate`

Save an explicit provisional VAT rate for an owned unclassified sale.

Reuse the customer rate in the same store, product, destination and supply context while classification is missing. Requires full scope with API key authentication.

- Authentication: API key. Scopes: `full`.
- Data environments: operational, sandbox.
- Effect: Saves a customer provisional rate.
- Retry classification: `mutation_no_retry`. Server context assertion: supported.
- Types: `ApiInput<"customerVat.saveProvisionalRate">` and `ApiResult<"customerVat.saveProvisionalRate">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `body` | Required | `object` | application/json |
| `body.event_id` | Required | `string / uuid` | See linked schema. |
| `body.expected_revision` | Required | `integer` | See linked schema. |
| `body.rate_bps` | Required | `integer` | See linked schema. |
| `body.reason` | Required | `string` | See linked schema. |
| `body.effective_to` | Optional | `string / date` | See linked schema. |

```ts
const result = await client.customerVat.saveProvisionalRate({
  "body": {
    "expected_revision": 0,
    "rate_bps": 1900,
    "reason": "Synthetic provisional-rate test",
    "event_id": "00000000-0000-4000-8000-000000000001",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Operational VAT evaluation after saving the provisional rate. | `application/json` `CustomerVATResult` · `display` (`CustomerVATDisplay`), `event` (`CustomerVATEvent`), `state` (`"queued" / "review" / "calculated" / "locked" / "no_charge"`), `issue` (`string`), `scope` (`CustomerVATScope`), `information` (`CustomerVATInformation`), `calculation` (`CustomerVATCalculation`, optional), `rule_id` (`string`, optional), `rule_revision` (`integer`, optional), `input_digest` (`string`), `original_calculation_digest` (`string`, optional), `original_review_event_id` (`string`, optional), `informational_only` (`"true"`), `filing_ready` (`"false"`), `source_alternatives` (`CustomerVATInformation`, optional), `source_rule_revision` (`integer`, optional), `provisional_product_revision` (`integer`, optional), `shopify_classification` (`CustomerVATHistoricalShopifyClassification`, optional), `catalog_classification` (`CustomerVATCatalogClassification`, optional), `operational_review` (`CustomerVATOperationalReview`, optional), `classification_candidates` (`array of CustomerVATClassificationCandidate`, optional), `store_default` (`"true"`, optional), `provisional` (`"true"`, optional) | `X-VAT-Environment` |
| `400` | Invalid rate, reason or dates. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Authentication required. | — | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | Owned event not found. | — | `X-VAT-Environment` |
| `409` | Stale revision, ineligible context or locked period. | — | `X-VAT-Environment` |
| `429` | Rate limit exceeded. | — | `X-VAT-Environment` |
| `503` | Operational processing temporarily unavailable. | — | `X-VAT-Environment` |

### `customerVat.selectSourceOption`

**Route:** `POST /v1/information/customer-vat/select`

Save a customer-owned source-option choice.

Account scope comes only from authenticated server context, never from the request body.
Requires full API scope for writes.
Retains customer declarations and provenance without granting filing authority or changing locked periods.

- Authentication: API key. Scopes: `full`.
- Data environments: operational, sandbox.
- Effect: Saves a customer-owned source-option choice.
- Retry classification: `mutation_no_retry`. Server context assertion: supported.
- Types: `ApiInput<"customerVat.selectSourceOption">` and `ApiResult<"customerVat.selectSourceOption">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `body` | Required | `CustomerVATSelectionRequest` | application/json |
| `body.event_id` | Required | `string / uuid` | See linked schema. |
| `body.option_id` | Required | `string` | See linked schema. |
| `body.expected_revision` | Optional | `integer` | See linked schema. |
| `body.confirmed_conditions` | Required | `"true"` | See linked schema. |
| `body.circumstances` | Required | `object` | Customer declarations, never verified product or transaction facts. |
| `body.effective_to` | Optional | `string / date` | See linked schema. |

```ts
const result = await client.customerVat.selectSourceOption({
  "body": {
    "confirmed_conditions": true,
    "circumstances": {
      "intended_use": "synthetic example",
    },
    "event_id": "00000000-0000-4000-8000-000000000001",
    "option_id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "expected_revision": 0,
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Operational VAT evaluation after saving the selected option. | `application/json` `CustomerVATResult` · `display` (`CustomerVATDisplay`), `event` (`CustomerVATEvent`), `state` (`"queued" / "review" / "calculated" / "locked" / "no_charge"`), `issue` (`string`), `scope` (`CustomerVATScope`), `information` (`CustomerVATInformation`), `calculation` (`CustomerVATCalculation`, optional), `rule_id` (`string`, optional), `rule_revision` (`integer`, optional), `input_digest` (`string`), `original_calculation_digest` (`string`, optional), `original_review_event_id` (`string`, optional), `informational_only` (`"true"`), `filing_ready` (`"false"`), `source_alternatives` (`CustomerVATInformation`, optional), `source_rule_revision` (`integer`, optional), `provisional_product_revision` (`integer`, optional), `shopify_classification` (`CustomerVATHistoricalShopifyClassification`, optional), `catalog_classification` (`CustomerVATCatalogClassification`, optional), `operational_review` (`CustomerVATOperationalReview`, optional), `classification_candidates` (`array of CustomerVATClassificationCandidate`, optional), `store_default` (`"true"`, optional), `provisional` (`"true"`, optional) | `X-VAT-Environment` |
| `400` | Invalid fields, dates or confirmations. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Authentication required. | — | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | Owned record not found. | — | `X-VAT-Environment` |
| `409` | Changed evidence, revision conflict or locked economic period. | — | `X-VAT-Environment` |
| `422` | No usable catalog classification for the requested scope. | — | `X-VAT-Environment` |
| `429` | Rate limit exceeded. | — | `X-VAT-Environment` |
| `503` | Source or operational reader temporarily unavailable. | — | `X-VAT-Environment` |

## information

### `information.lookupVat`

**Route:** `GET /v1/information/vat`

Inspect source-attributed informational VAT options.

Read-only informational lookup, separate from governed classification and filing authority.
Requires full or read-only API scope. Full CN (8 digit) or CPA (6 digit) item codes only.
Latest unfiltered country capture is selected unless an immutable snapshot is pinned.
Source request coverage and reported dates are never promoted to a legal-effective interval.
All relevant numeric and nonnumeric alternatives are retained; no standard fallback.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"information.lookupVat">` and `ApiResult<"information.lookupVat">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.country` | Required | `string` | EU ISO country; GR and TEDB alias EL are accepted. |
| `query.scheme` | Required | `"cn" / "cpa"` | See linked schema. |
| `query.code` | Required | `string` | Full item code; conventional CN spaces or CPA dots accepted. |
| `query.date` | Required | `string / date` | Transaction calendar date in UTC. |
| `query.catalog_version` | Optional | `string` | See linked schema. |
| `query.snapshot_id` | Optional | `string` | Retained upstream source snapshot pin. |

```ts
const result = await client.information.lookupVat({
  "query": {
    "code": "49019900",
    "country": "DE",
    "date": "2026-01-02",
    "scheme": "cn",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Informational options or explicit unavailability; never filing authority. | `application/json` `InformationalVATResult` · `schema_version` (`"vat-information/v1"`), `status` (`"resolved" / "conditional" / "multiple_options" / "unavailable"`), `query` (`InformationalVATQuery`), `informational_only` (`"true"`), `filing_ready` (`"false"`), `legal_applicability` (`"not_established"`), `disclaimer` (`string`), `source_assumptions` (`array of string`), `warnings` (`array of string`), `classification` (`object or null`), `source` (`object or null`), `options` (`array of object`) | `X-VAT-Environment` |
| `400` | Invalid, duplicate or unknown query parameters. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Authentication required. | — | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `429` | Rate limit exceeded. | — | `X-VAT-Environment` |
| `503` | Source reader unavailable. | — | `X-VAT-Environment` |

### `information.previewVat`

**Route:** `POST /v1/information/vat/calculate`

Calculate an ephemeral conditional VAT preview.

Uses an exact numeric option from the informational lookup and the existing checked money engine.
Requires full or read-only scope. No ledger, governed decision, approval or filing write occurs.
An explicit option is required, including when alternatives exist. Nonnumeric treatments never
imply a zero rate. Source uncertainty and unverified declarations remain visible after arithmetic.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Calculates an ephemeral conditional preview.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"information.previewVat">` and `ApiResult<"information.previewVat">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `body` | Required | `InformationalVATCalculationRequest` | application/json |
| `body.query` | Required | `InformationalVATQuery` | See linked schema. |
| `body.query.country` | Required | `string` | See linked schema. |
| `body.query.scheme` | Required | `"cn" / "cpa"` | See linked schema. |
| `body.query.code` | Required | `string` | See linked schema. |
| `body.query.date` | Required | `string / date` | See linked schema. |
| `body.query.catalog_version` | Optional | `string` | See linked schema. |
| `body.query.snapshot_id` | Optional | `string` | See linked schema. |
| `body.option_id` | Required | `string` | See linked schema. |
| `body.amount_minor` | Required | `bigint or safe integer number` | See linked schema. |
| `body.currency` | Required | `string` | Supported ISO 4217 currency with defined minor units. |
| `body.price_includes_vat` | Required | `boolean` | See linked schema. |
| `body.declared_attributes` | Optional | `object` | Customer declarations only; never verified facts or automatic condition clearance. |

```ts
const result = await client.information.previewVat({
  "body": {
    "amount_minor": 10000,
    "currency": "EUR",
    "price_includes_vat": false,
    "option_id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "query": {
      "country": "DE",
      "scheme": "cn",
      "code": "49019900",
      "date": "2026-01-02",
    },
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Conditional arithmetic with retained source provenance, not a saved transaction. | `application/json` `InformationalVATResult & object` · `schema_version` (`"vat-information/v1"`), `status` (`"resolved" / "conditional" / "multiple_options" / "unavailable"`), `query` (`InformationalVATQuery`), `informational_only` (`"true"`), `filing_ready` (`"false"`), `legal_applicability` (`"not_established"`), `disclaimer` (`string`), `source_assumptions` (`array of string`), `warnings` (`array of string`), `classification` (`object or null`), `source` (`object or null`), `options` (`array of object`), `calculation` (`InformationalVATCalculation`) | `X-VAT-Environment` |
| `400` | Invalid, missing or overflowing monetary input; unknown JSON fields. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Authentication required. | — | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `413` | Request exceeds 16384 bytes. | — | `X-VAT-Environment` |
| `422` | No current exact numeric source option; no calculation persisted. | — | `X-VAT-Environment` |
| `429` | Rate limit exceeded. | — | `X-VAT-Environment` |
| `503` | Source reader unavailable. | — | `X-VAT-Environment` |

### `information.resolveTaxClass`

**Route:** `POST /v1/information/tax-class/resolve`

Resolve source VAT options for an exact CN or CPA code.

Uses the same informational resolver as GET /v1/information/vat. Requires full, read-only, or classification-resolve scope. Returns source options and their conditions without assigning an authoritative tax class.

- Authentication: API key. Scopes: `full`, `read-only`, `classification-resolve`.
- Data environments: operational, sandbox.
- Effect: Resolves source information for the exact code.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"information.resolveTaxClass">` and `ApiResult<"information.resolveTaxClass">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `body` | Required | `InformationalVATQuery` | application/json |
| `body.country` | Required | `string` | See linked schema. |
| `body.scheme` | Required | `"cn" / "cpa"` | See linked schema. |
| `body.code` | Required | `string` | See linked schema. |
| `body.date` | Required | `string / date` | See linked schema. |
| `body.catalog_version` | Optional | `string` | See linked schema. |
| `body.snapshot_id` | Optional | `string` | See linked schema. |

```ts
const result = await client.information.resolveTaxClass({
  "body": {
    "country": "DE",
    "scheme": "cn",
    "code": "49019900",
    "date": "2026-01-02",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Source options or explicit informational unavailability. | `application/json` `InformationalVATResult` · `schema_version` (`"vat-information/v1"`), `status` (`"resolved" / "conditional" / "multiple_options" / "unavailable"`), `query` (`InformationalVATQuery`), `informational_only` (`"true"`), `filing_ready` (`"false"`), `legal_applicability` (`"not_established"`), `disclaimer` (`string`), `source_assumptions` (`array of string`), `warnings` (`array of string`), `classification` (`object or null`), `source` (`object or null`), `options` (`array of object`) | `X-VAT-Environment` |
| `400` | Invalid or unknown request fields. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Authentication required. | — | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `413` | Request exceeds 16384 bytes. | — | `X-VAT-Environment` |
| `429` | Rate limit exceeded. | — | `X-VAT-Environment` |
| `503` | Source reader unavailable. | — | `X-VAT-Environment` |

## registrations

### `registrations.create`

**Route:** `POST /v1/tax-registrations`

Create OSS / IOSS Tax Registration.

Creates a scheme registration for the authenticated account. The backend
rejects overlapping non-excluded effective windows within the same
scheme. Submit the full scheme-specific identifier. The response only
exposes its masked form and a details-completeness flag. Use
`status=excluded` for stale or duplicate overlapping rows; `status=ended`
requires `effective_to`. Requires a V2 API key with `full` scope.

- Authentication: API key. Scopes: `full`.
- Data environments: operational, sandbox.
- Effect: Creates an account tax registration.
- Retry classification: `mutation_no_retry`. Server context assertion: supported.
- Types: `ApiInput<"registrations.create">` and `ApiResult<"registrations.create">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `body` | Required | `CreateTaxRegistrationRequest` | application/json |
| `body.scheme_type` | Required | `"union_oss" / "non_union_oss" / "ioss"` | See linked schema. |
| `body.member_state_identification` | Required | `"AT" / "BE" / "BG" / "CY" / "CZ" / "DE" / "DK" / "EE" / "EL" / "ES" / "FI" / "FR" / "HR" / "HU" / "IE" / "IT" / "LT" / "LU" / "LV" / "MT" / "NL" / "PL" / "PT" / "RO" / "SE" / "SI" / "SK"` | EU Member State code used as the Member State of identification for the scheme. |
| `body.registration_identifier` | Required | `string` | Full identifier issued for the scheme. Union OSS uses the VAT identification number of the selected Member State, Non-Union OSS uses EU followed by nine digits, and IOSS uses IM followed by nine digits. Format checks establish customer-declared evidence. |
| `body.effective_from` | Required | `string / date` | See linked schema. |
| `body.effective_to` | Optional | `string / date or null` | See linked schema. |
| `body.status` | Required | `"active" / "pending" / "ended" / "excluded"` | Registration lifecycle state. `ended` requires `effective_to`; `excluded` is for rows that should not count toward coverage. |

```ts
const result = await client.registrations.create({
  "body": {
    "scheme_type": "union_oss",
    "registration_identifier": "DE999999999",
    "member_state_identification": "DE",
    "effective_from": "2026-01-01",
    "status": "pending",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `201` | Tax registration created | `application/json` `TaxRegistration` · `id` (`bigint`), `scheme_type` (`"union_oss" / "non_union_oss" / "ioss"`), `member_state_identification` (`"AT" / "BE" / "BG" / "CY" / "CZ" / "DE" / "DK" / "EE" / "EL" / "ES" / "FI" / "FR" / "HR" / "HU" / "IE" / "IT" / "LT" / "LU" / "LV" / "MT" / "NL" / "PL" / "PT" / "RO" / "SE" / "SI" / "SK"`), `identifier_type` (`"vat_identification_number" / "non_union_oss_identifier" / "ioss_identifier"`), `identifier_masked` (`string`, optional), `details_complete` (`boolean`), `vat_registration_number_masked` (`string`, optional), `effective_from` (`string / date`), `effective_to` (`string / date or null`, optional), `status` (`"active" / "pending" / "ended" / "excluded"`), `created_at` (`string / date-time`), `updated_at` (`string / date-time`) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Invalid request body or field value | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `409` | Overlapping registration window for the selected scheme | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `registrations.list`

**Route:** `GET /v1/tax-registrations`

List OSS / IOSS Tax Registrations.

Returns OSS and IOSS registration metadata for the authenticated account.
Records are account-scoped and ordered by most recent effective window.
Only masked identifiers are exposed. Requires a V2 API key with `full`
or `read-only` scope.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"registrations.list">` and `ApiResult<"registrations.list">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |

```ts
const result = await client.registrations.list({});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Tax registrations for the authenticated account | `application/json` `TaxRegistrationsResponse` · `items` (`array of TaxRegistration`) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Malformed or repeated context assertion. | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `registrations.update`

**Route:** `PATCH /v1/tax-registrations/{id}`

Update OSS / IOSS Tax Registration.

Updates registration metadata for the authenticated account. Scheme type
is immutable in this version. Omit `registration_identifier` to keep
the existing evidence, or supply the full replacement identifier.
Send an empty string for `effective_to` to clear the end date. `status=ended` requires `effective_to`; use
`status=excluded` when retiring a stale or duplicate overlapping row.
Requires a V2 API key with `full` scope.

- Authentication: API key. Scopes: `full`.
- Data environments: operational, sandbox.
- Effect: Updates an account tax registration.
- Retry classification: `mutation_no_retry`. Server context assertion: supported.
- Types: `ApiInput<"registrations.update">` and `ApiResult<"registrations.update">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `path.id` | Required | `bigint or safe integer number` | Numeric tax registration ID. |
| `body` | Required | `UpdateTaxRegistrationRequest` | application/json |
| `body.member_state_identification` | Optional | `"AT" / "BE" / "BG" / "CY" / "CZ" / "DE" / "DK" / "EE" / "EL" / "ES" / "FI" / "FR" / "HR" / "HU" / "IE" / "IT" / "LT" / "LU" / "LV" / "MT" / "NL" / "PL" / "PT" / "RO" / "SE" / "SI" / "SK"` | Omit this property to preserve the current Member State of identification. |
| `body.registration_identifier` | Optional | `string` | Full identifier issued for the scheme. Union OSS uses the VAT identification number of the selected Member State, Non-Union OSS uses EU followed by nine digits, and IOSS uses IM followed by nine digits. Format checks establish customer-declared evidence. |
| `body.effective_from` | Optional | `string / date` | See linked schema. |
| `body.effective_to` | Optional | `string or null` | Send an empty string to clear the stored end date. |
| `body.status` | Optional | `"active" / "pending" / "ended" / "excluded"` | Registration lifecycle state. `ended` requires `effective_to`; `excluded` retires stale or duplicate rows without inventing a closing date. |
| `body.marketplace_deemed_supplier` | Optional | `boolean` | See linked schema. |
| `body.active` | Optional | `boolean` | See linked schema. |

```ts
const result = await client.registrations.update({
  "body": {
    "status": "pending",
  },
  "path": {
    "id": 1,
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Tax registration updated | `application/json` `TaxRegistration` · `id` (`bigint`), `scheme_type` (`"union_oss" / "non_union_oss" / "ioss"`), `member_state_identification` (`"AT" / "BE" / "BG" / "CY" / "CZ" / "DE" / "DK" / "EE" / "EL" / "ES" / "FI" / "FR" / "HR" / "HU" / "IE" / "IT" / "LT" / "LU" / "LV" / "MT" / "NL" / "PL" / "PT" / "RO" / "SE" / "SI" / "SK"`), `identifier_type` (`"vat_identification_number" / "non_union_oss_identifier" / "ioss_identifier"`), `identifier_masked` (`string`, optional), `details_complete` (`boolean`), `vat_registration_number_masked` (`string`, optional), `effective_from` (`string / date`), `effective_to` (`string / date or null`, optional), `status` (`"active" / "pending" / "ended" / "excluded"`), `created_at` (`string / date-time`), `updated_at` (`string / date-time`) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Invalid tax registration ID or request body | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | Tax registration not found for the authenticated account | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `409` | Overlapping registration window for the selected scheme | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

## reports

### `reports.downloadLockedUnionOssExport`

**Route:** `GET /v1/reports/locked-return-periods/union-oss/exports/{exportID}`

Download Locked Union OSS Export Artifact.

Downloads an immutable export artifact generated when a Union OSS quarter was locked.

Export artifacts are account-scoped, immutable, and can be downloaded after a period is locked or
marked filed. The response returns the stored artifact bytes with the original filename.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"reports.downloadLockedUnionOssExport">` and `ApiResult<"reports.downloadLockedUnionOssExport">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `path.exportID` | Required | `bigint or safe integer number` | Positive signed 64-bit locked export identifier. |

```ts
const result = await client.reports.downloadLockedUnionOssExport({
  "path": {
    "exportID": 9007199254740993n,
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Locked export artifact download | `application/json` `Uint8Array`<br>`text/csv` `Uint8Array` | `X-Request-ID`, `Content-Disposition`, `X-VAT-Environment` |
| `400` | Invalid export identifier | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | Locked return export was not found | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `reports.exportUnionOssCountryVatBreakdown`

**Route:** `GET /v1/reports/country-vat-breakdown/export`

Union OSS Country VAT Breakdown Export.

Downloads the current Union OSS country VAT breakdown preview as an accountant-facing package.

The export reuses the same preview logic as `/v1/reports/country-vat-breakdown` and is intended
for accountant review of the current quarter preview, not for filing-state persistence.

Format behavior:
- `format=json` returns a manifest plus an export-specific report payload with major-unit amount strings, `vat_rate_pct` fields, country correction rows, and payable balances.
- `format=csv` returns one line per country/regrouped return row or country correction row with manifest metadata repeated on each row.
- When a quarter has no included rows, the CSV still contains a deterministic manifest-only nil-return row with empty detail columns.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"reports.exportUnionOssCountryVatBreakdown">` and `ApiResult<"reports.exportUnionOssCountryVatBreakdown">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.period` | Required | `string` | Quarter key in `YYYY-Qn` format. |
| `query.format` | Required | `"csv" / "json"` | Export format. |

```ts
const result = await client.reports.exportUnionOssCountryVatBreakdown({
  "query": {
    "format": "csv",
    "period": "2026-Q1",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Country VAT breakdown export package | `application/json` `OSSCountryVATBreakdownExportResponse` · `manifest` (`OSSReportExportManifest`), `breakdown` (`OSSCountryVATBreakdownExportBreakdown`)<br>`text/csv` `Uint8Array` | `X-Request-ID`, `Content-Disposition`, `X-VAT-Environment` |
| `400` | Missing or invalid quarter/format parameter | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `409` | Export blocked by missing/ambiguous registration or missing required ECB rates | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `422` | Export exceeds the current preview event cap | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `reports.exportUnionOssQuarterlySummary`

**Route:** `GET /v1/reports/oss-quarterly-summary/export`

Union OSS Quarterly Summary Export.

Downloads the current Union OSS quarterly summary preview as an accountant-facing package.

The European Commission states that Union OSS returns are submitted quarterly in the Member
State of identification and remain additional to domestic VAT returns. This endpoint does
not create or lock a filed return; it exports the current preview state for accountant
review.

Format behavior:
- `format=json` returns a manifest plus an export-specific report payload with major-unit amount strings, `vat_rate_pct` fields, later-period correction rows, and per-state payable balances.
- `format=csv` returns one line per Union OSS return row or correction row with manifest metadata repeated on each row.
- When a quarter has no included rows, the CSV still contains a deterministic manifest-only nil-return row with empty detail columns.
- Reuses the same registration-eligibility, warning, exclusion, and quarter-end ECB conversion rules as the preview endpoint.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"reports.exportUnionOssQuarterlySummary">` and `ApiResult<"reports.exportUnionOssQuarterlySummary">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.period` | Required | `string` | Quarter key in `YYYY-Qn` format. |
| `query.format` | Required | `"csv" / "json"` | Export format. |

```ts
const result = await client.reports.exportUnionOssQuarterlySummary({
  "query": {
    "format": "csv",
    "period": "2026-Q1",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Quarterly summary export package | `application/json` `OSSQuarterlySummaryExportResponse` · `manifest` (`OSSReportExportManifest`), `summary` (`OSSQuarterlySummaryExportSummary`)<br>`text/csv` `Uint8Array` | `X-Request-ID`, `Content-Disposition`, `X-VAT-Environment` |
| `400` | Missing or invalid quarter/format parameter | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `409` | Export blocked by missing/ambiguous registration or missing required ECB rates | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `422` | Export exceeds the current preview event cap | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `reports.getFilingPrepWorkspace`

**Route:** `GET /v1/reports/filing-prep`

OSS / IOSS Filing Prep Workspace.

Returns an account-scoped OSS / IOSS filing-prep workspace for a selected quarter.

This endpoint does not create, lock, or submit a return. Instead, it combines the
quarter deadline, registration coverage checks, Union OSS preview readiness, and the
current IOSS monthly summaries into one response that a dashboard can use as a filing
workspace.

Response behavior:
- Reuses the same Union OSS preview rules, warning categories, nil-return logic, and per-state payable-balance logic when a quarter is previewable.
- Encodes expected business blockers, such as missing registration coverage, overlapping registrations, or missing exchange rates, into explicit readiness states instead of returning 409/422 preview blockers.
- Builds month-by-month IOSS summaries from committed imported-goods supply events, including exclusion counts and nil-return candidates for covered months.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"reports.getFilingPrepWorkspace">` and `ApiResult<"reports.getFilingPrepWorkspace">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.period` | Required | `string` | Quarter key in `YYYY-Qn` format. |

```ts
const result = await client.reports.getFilingPrepWorkspace({
  "query": {
    "period": "2026-Q1",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Filing-prep workspace for the selected quarter | `application/json` `OSSFilingPrepResponse` · `report_kind` (`string`), `generated_at` (`string / date-time`), `period_key` (`string`), `period_start` (`string / date`), `period_end` (`string / date`), `filing_due_date` (`string / date`), `official_basis` (`array of string`), `registrations` (`OSSFilingPrepRegistrationsSummary`), `union_oss` (`OSSFilingPrepUnion`), `ioss` (`OSSFilingPrepIOSS`) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Missing or invalid quarter parameter | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `reports.getMultiJurisdictionPreview`

**Route:** `GET /v1/reports/multi-jurisdiction`

OSS / IOSS Multi-jurisdiction Preview.

Returns a read-only OSS/IOSS filing exposure preview for a selected Union OSS quarter.

The European Commission states that OSS return details are split by Member State of
consumption, that Union and non-Union OSS return periods are calendar quarters, and that
the import scheme uses calendar months. This endpoint uses the existing Union OSS
quarterly preview as the source of reportable jurisdiction totals, then adds month-by-month
IOSS summaries for imported-goods events inside the selected quarter.

Response behavior:
- Requires the same single overlapping `active` or `ended` `union_oss` registration as the existing Union OSS preview endpoints.
- Reuses the same Union OSS inclusion, exclusion, warning, correction, and quarter-end ECB conversion rules as the summary and country-breakdown endpoints.
- Groups included Union OSS lines by Member State of consumption and returns the preserved sections `2a`, `2b`, `2c`, and `2d` for each country, with report-line counts that include later-period correction rows.
- Generates IOSS month summaries from committed imported-goods events, applying the EUR 150 intrinsic-value ceiling, excise exclusion, registration-window checks, and month-end ECB conversion for return totals.
- Does not create, lock, submit, or persist a filed return.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"reports.getMultiJurisdictionPreview">` and `ApiResult<"reports.getMultiJurisdictionPreview">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.period` | Required | `string` | Quarter key in `YYYY-Qn` format. |

```ts
const result = await client.reports.getMultiJurisdictionPreview({
  "query": {
    "period": "2026-Q1",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Multi-jurisdiction filing exposure preview | `application/json` `OSSMultiJurisdictionReportResponse` · `report_kind` (`string`), `generated_at` (`string / date-time`), `period_key` (`string`), `period_start` (`string / date`), `period_end` (`string / date`), `union_oss` (`OSSMultiJurisdictionUnionOSS`), `ioss` (`OSSMultiJurisdictionIOSS`), `jurisdictions` (`array of OSSMultiJurisdictionExposure`), `warnings` (`array of OSSQuarterlySummaryWarning`, optional), `official_basis` (`array of string`) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Missing or invalid quarter parameter | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `409` | Report blocked by missing/ambiguous registration or missing required ECB rates | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `422` | Report exceeds the current preview event cap | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `reports.getUnionOssAccountantReport`

**Route:** `GET /v1/reports/oss-accountant-report`

Union OSS Accountant-Friendly Report.

Returns a combined accountant-readable Union OSS quarter view for review before filing.

The European Commission states that Union OSS returns are quarterly, nil returns still matter
when an active registration has no supplies in the period, and OSS records must remain available
electronically for audit. This endpoint does not create, lock, or submit a filed return; it
formats the current quarter preview for accountant review.

Response behavior:
- Reuses the same registration-eligibility, warning, exclusion, and quarter-end ECB conversion rules as the preview endpoints.
- Uses major-unit decimal strings and `vat_rate_pct` values throughout the summary and country regrouping sections.
- Carries later-period correction rows and per-country payable balances alongside the current return lines.
- Adds a filing context with the quarter due date plus a conservative nil-return candidate hint that is only true when zero source events were recorded for the quarter.
- Keeps quarters with excluded or review-needed events out of the nil-return path until an accountant resolves the exclusions.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"reports.getUnionOssAccountantReport">` and `ApiResult<"reports.getUnionOssAccountantReport">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.period` | Required | `string` | Quarter key in `YYYY-Qn` format. |

```ts
const result = await client.reports.getUnionOssAccountantReport({
  "query": {
    "period": "2026-Q1",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Accountant-friendly Union OSS quarter view | `application/json` `OSSAccountantReportResponse` · `manifest` (`OSSReportExportManifest`), `filing_context` (`OSSAccountantReportFilingContext`), `summary` (`OSSQuarterlySummaryExportSummary`), `country_breakdown` (`OSSCountryVATBreakdownExportBreakdown`) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Missing or invalid quarter parameter | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `409` | Report blocked by missing/ambiguous registration or missing required ECB rates | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `422` | Report exceeds the current preview event cap | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `reports.getUnionOssCountryVatBreakdown`

**Route:** `GET /v1/reports/country-vat-breakdown`

Union OSS Country VAT Breakdown Preview.

Builds a read-only Union OSS country VAT breakdown preview from filing-grade `vat_supply_events`.

The result is grouped first by Member State of consumption and then by the Union OSS return structure:
- `2a` services supplied from the Member State of identification
- `2b` goods dispatched or transported from the Member State of identification
- `2c` services supplied from fixed establishments in another Member State
- `2d` goods dispatched or transported from another Member State

Requirements and current limits:
- Requires exactly one overlapping `active` or `ended` `union_oss` registration for the requested quarter.
- Reuses the same inclusion, exclusion, and quarter-end ECB conversion rules as the Union OSS quarterly summary preview.
- Excludes source events whose `classification_status` is not `classified`, zero-rated, exempt, new-means-of-transport, and assembly/installation supplies.
- Keeps separate line rows when more than one actual VAT rate applies within the same standard/reduced return grouping.
- Refunds, cancellations, credit notes, and adjustments are included only when they can be linked to the original filed supply event, and earlier-quarter corrections are exposed as country-level correction rows.
- Payable VAT is calculated per Member State of consumption, and negative per-state balances are excluded from the cross-country grand total.
- Unsupported supply kinds, including `imported_goods` rows reserved for the IOSS flow, are surfaced through warnings/exclusions instead of being dropped silently.
- Current implementation is a preview endpoint and does not persist return periods, filing states, or evidence drill-down pages yet.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"reports.getUnionOssCountryVatBreakdown">` and `ApiResult<"reports.getUnionOssCountryVatBreakdown">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.period` | Required | `string` | Quarter key in `YYYY-Qn` format. |

```ts
const result = await client.reports.getUnionOssCountryVatBreakdown({
  "query": {
    "period": "2026-Q1",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Country VAT breakdown preview | `application/json` `OSSCountryVATBreakdownResponse` · `scheme_type` (`"union_oss"`), `period_key` (`string`), `period_start` (`string / date`), `period_end` (`string / date`), `member_state_identification` (`string`), `return_currency` (`string`), `totals` (`OSSQuarterlySummaryTotals`), `warnings` (`array of OSSQuarterlySummaryWarning`, optional), `countries` (`array of OSSCountryVATBreakdownCountry`), `total_source_event_count` (`integer`), `included_source_event_count` (`integer`), `excluded_source_event_count` (`integer`) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Missing or invalid quarter parameter | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `409` | Country VAT breakdown blocked by missing/ambiguous registration or missing required ECB rates | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `422` | Country VAT breakdown exceeds the current preview event cap | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `reports.getUnionOssQuarterlySummary`

**Route:** `GET /v1/reports/oss-quarterly-summary`

Union OSS Quarterly Summary Preview.

Builds a read-only Union OSS quarterly summary preview from filing-grade `vat_supply_events`.

The result is grouped according to the Union OSS return structure:
- `2a` services supplied from the Member State of identification
- `2b` goods dispatched or transported from the Member State of identification
- `2c` services supplied from fixed establishments in another Member State
- `2d` goods dispatched or transported from another Member State

Requirements and current limits:
- Requires exactly one overlapping `active` or `ended` `union_oss` registration for the requested quarter.
- Excludes source events whose `classification_status` is not `classified`, zero-rated, exempt, new-means-of-transport, and assembly/installation supplies.
- Keeps separate rows when more than one actual VAT rate applies within the same standard/reduced return grouping.
- Uses ECB rates from the last day of the quarter when conversion is required, including the return currency of the Member State of identification.
- Refunds, cancellations, credit notes, and adjustments are included only when they can be linked to the original filed supply event. Same-quarter corrections net into the current return rows; earlier-quarter corrections are emitted as later-period correction rows.
- Payable VAT is calculated per Member State of consumption, and a negative balance in one Member State does not offset VAT payable in another Member State.
- Current implementation is a preview endpoint and does not persist return periods or filing states.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"reports.getUnionOssQuarterlySummary">` and `ApiResult<"reports.getUnionOssQuarterlySummary">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.period` | Required | `string` | Quarter key in `YYYY-Qn` format. |

```ts
const result = await client.reports.getUnionOssQuarterlySummary({
  "query": {
    "period": "2026-Q1",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Quarterly summary preview | `application/json` `OSSQuarterlySummaryResponse` · `scheme_type` (`"union_oss"`), `period_key` (`string`), `period_start` (`string / date`), `period_end` (`string / date`), `member_state_identification` (`string`), `return_currency` (`string`), `totals` (`OSSQuarterlySummaryTotals`), `warnings` (`array of OSSQuarterlySummaryWarning`, optional), `rows` (`array of OSSQuarterlySummaryRow`), `corrections` (`array of OSSQuarterlySummaryCorrection`, optional), `balances` (`array of OSSQuarterlySummaryBalance`, optional), `total_source_event_count` (`integer`), `included_source_event_count` (`integer`), `excluded_source_event_count` (`integer`) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Missing or invalid quarter parameter | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `409` | Quarterly summary blocked by missing/ambiguous registration or missing required ECB rates | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `422` | Quarterly summary exceeds the current preview event cap | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `reports.listLockedUnionOssReturnPeriods`

**Route:** `GET /v1/reports/locked-return-periods/union-oss`

List Locked Union OSS Return Periods.

Returns the most recent persisted Union OSS locked return periods for the authenticated account.

Locked return periods are immutable filing snapshots created from the accountant preview at the
time of locking. When the optional `period` query parameter matches an existing locked quarter,
the response also includes that quarter's immutable export artifacts.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"reports.listLockedUnionOssReturnPeriods">` and `ApiResult<"reports.listLockedUnionOssReturnPeriods">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.period` | Optional | `string` | Optional quarter key in `YYYY-Qn` format used to load the current locked quarter details and exports. |

```ts
const result = await client.reports.listLockedUnionOssReturnPeriods({});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Locked Union OSS return periods | `application/json` `UnionOSSLockedReturnPeriodListResponse` · `scheme_type` (`"union_oss"`), `items` (`array of UnionOSSLockedReturnPeriodResponse`), `current_period` (`UnionOSSLockedReturnPeriodResponse`, optional) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Invalid quarter parameter | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `reports.lockUnionOssReturnPeriod`

**Route:** `POST /v1/reports/locked-return-periods/union-oss`

Lock Union OSS Return Period.

Persists an immutable Union OSS quarter snapshot for the authenticated account.

The lock operation freezes the current accountant preview, stores filing metadata for the quarter,
and creates immutable JSON and CSV export artifacts for later download. Repeating the operation for
the same quarter returns a conflict instead of replacing the existing snapshot.

- Authentication: API key. Scopes: `full`.
- Data environments: operational.
- Effect: Locks a Union OSS return period and produces retained artifacts.
- Retry classification: `mutation_no_retry`. Server context assertion: supported.
- Types: `ApiInput<"reports.lockUnionOssReturnPeriod">` and `ApiResult<"reports.lockUnionOssReturnPeriod">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.period` | Required | `string` | Quarter key in `YYYY-Qn` format. |

```ts
const result = await client.reports.lockUnionOssReturnPeriod({
  "query": {
    "period": "2026-Q1",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `201` | Locked Union OSS return period created | `application/json` `UnionOSSLockedReturnPeriodResponse` · `id` (`bigint`), `scheme_type` (`"union_oss"`), `period_kind` (`"quarter"`), `period_key` (`string`), `period_start` (`string / date`), `period_end` (`string / date`), `due_date` (`string / date`), `member_state_identification` (`string`), `return_currency` (`string`), `status` (`"locked" / "filed"`), `filing_status` (`string`), `filing_status_detail` (`string`), `nil_return_eligible` (`boolean`), `total_source_event_count` (`integer`), `included_source_event_count` (`integer`), `excluded_source_event_count` (`integer`), `warning_count` (`integer`), `jurisdiction_count` (`integer`), `taxable_amount_minor` (`bigint`), `vat_amount_minor` (`bigint`), `locked_at` (`string / date-time`), `filed_at` (`string / date-time or null`, optional), `export_count` (`integer`), `latest_export_at` (`string / date-time or null`, optional), `exports` (`array of UnionOSSLockedReturnExportResponse`, optional) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Missing or invalid quarter parameter | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope, the context assertion does not match, or the key is a sandbox key. | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `409` | A locked return period already exists for the requested quarter | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `422` | Locking blocked by report-preview validation rules | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `reports.markUnionOssReturnPeriodFiled`

**Route:** `POST /v1/reports/locked-return-periods/union-oss/filed`

Mark Locked Union OSS Return Period Filed.

Marks an existing locked Union OSS return period as filed.

The first filed transition records the filed timestamp and audit metadata. Repeat requests keep the
original filing audit fields and return the persisted quarter snapshot rather than regenerating exports.

- Authentication: API key. Scopes: `full`.
- Data environments: operational.
- Effect: Records a filing status and does not transmit a return.
- Retry classification: `mutation_no_retry`. Server context assertion: supported.
- Types: `ApiInput<"reports.markUnionOssReturnPeriodFiled">` and `ApiResult<"reports.markUnionOssReturnPeriodFiled">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.period` | Required | `string` | Quarter key in `YYYY-Qn` format. |

```ts
const result = await client.reports.markUnionOssReturnPeriodFiled({
  "query": {
    "period": "2026-Q1",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Locked Union OSS return period marked as filed | `application/json` `UnionOSSLockedReturnPeriodResponse` · `id` (`bigint`), `scheme_type` (`"union_oss"`), `period_kind` (`"quarter"`), `period_key` (`string`), `period_start` (`string / date`), `period_end` (`string / date`), `due_date` (`string / date`), `member_state_identification` (`string`), `return_currency` (`string`), `status` (`"locked" / "filed"`), `filing_status` (`string`), `filing_status_detail` (`string`), `nil_return_eligible` (`boolean`), `total_source_event_count` (`integer`), `included_source_event_count` (`integer`), `excluded_source_event_count` (`integer`), `warning_count` (`integer`), `jurisdiction_count` (`integer`), `taxable_amount_minor` (`bigint`), `vat_amount_minor` (`bigint`), `locked_at` (`string / date-time`), `filed_at` (`string / date-time or null`, optional), `export_count` (`integer`), `latest_export_at` (`string / date-time or null`, optional), `exports` (`array of UnionOSSLockedReturnExportResponse`, optional) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Missing or invalid quarter parameter | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope, the context assertion does not match, or the key is a sandbox key. | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | No locked return period exists for the requested quarter | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

## sme

### `sme.checkEligibility`

**Route:** `POST /v1/vat/sme-eligibility`

SME Eligibility Check.

Check domestic SME VAT exemption eligibility (Art. 284 VAT Directive) based on
annual turnover and country. Does not evaluate the EU cross-border SME scheme (Art. 284a).
Public endpoint — no authentication required (IP rate-limited).

Compares the supplied annual domestic turnover (in national currency minor units) against the
TEDB-sourced national exemption threshold for the given country. Returns eligibility status,
threshold amounts, policy details, and any sector-specific sub-thresholds.

- Authentication: Anonymous. Scopes: none.
- Data environments: no data-environment requirement.
- Effect: Evaluates eligibility against available source data.
- Retry classification: `read_candidate`. Server context assertion: unavailable.
- Types: `ApiInput<"sme.checkEligibility">` and `ApiResult<"sme.checkEligibility">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `body` | Required | `SmeEligibilityRequest` | application/json |
| `body.country` | Required | `string` | ISO 3166-1 alpha-2 country code (TEDB uses EL for Greece) |
| `body.annual_turnover_nac` | Required | `bigint or safe integer number` | Annual turnover in minor units of the national currency |
| `body.currency` | Required | `string` | ISO 4217 currency code matching the country's national currency on reference_date |
| `body.reference_date` | Optional | `string / date` | Optional YYYY-MM-DD date for threshold lookup. Defaults to today. |

```ts
const result = await client.sme.checkEligibility({
  "body": {
    "country": "PL",
    "annual_turnover_nac": 0,
    "currency": "PLN",
    "reference_date": "2026-01-02",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Eligibility check result | `application/json` `SmeEligibilityResponse` · `country` (`string`), `currency` (`string`), `annual_turnover_nac` (`bigint`), `reference_date` (`string / date`), `exemption_threshold_nac` (`number / double or null`, optional), `exemption_threshold_eur` (`number / double or null`, optional), `ecb_rate_eur` (`number / double or null`, optional), `ecb_rate_date` (`string / date or null`, optional), `eligible_for_exemption` (`boolean or null`), `eligibility_status` (`"eligible" / "ineligible" / "indeterminate"`), `exceeded_by_nac` (`bigint or null`), `scheme_type` (`string`), `policy` (`SmeEligibilityPolicy`), `sectorals` (`array of SmeEligibilitySectoral`), `data_situation_on` (`string / date`), `disclaimer` (`string`) | `X-Request-ID` |
| `400` | Invalid request parameters | `application/json` `ErrorResponse` | — |
| `404` | No SME threshold data for the given country | `application/json` `ErrorResponse` | — |
| `422` | Currency mismatch for the given country | `application/json` `ErrorResponse` | — |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | — |
| `500` | Internal server error | `application/json` `ErrorResponse` | — |

### `sme.listThresholds`

**Route:** `GET /v1/vat/sme-thresholds`

List SME Thresholds.

Retrieve EU SME scheme exemption thresholds sourced from the official EU TEDB
SMERetrievalService SOAP API.

Returns the most recent threshold record per `(country, tax_name, threshold_type)` key
as of the requested `date`. When a country has multiple schemes or tax names, each
appears as a separate item in the response.

**Amounts**: All monetary amounts are in whole currency units (EUR or the national
currency identified by `nationalCurrency`). Null indicates the field is not published
for that country/scheme combination.

**Country codes**: TEDB uses `EL` for Greece (instead of the ISO 3166-1 `GR`).

**Query Parameters:**
- `country` (optional): ISO alpha-2 country code filter (e.g. `DE`, `EL` for Greece).
- `date` (optional): YYYY-MM-DD. Defaults to today UTC. Returns the most recent threshold
  per key with `situation_on ≤ date`.
- `taxName` (optional): Case-insensitive exact match on the `taxName` field (e.g. `VAT`).
- `tax_name` (optional, deprecated): legacy snake_case alias for `taxName`.

- Authentication: Anonymous. Scopes: none.
- Data environments: no data-environment requirement.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: unavailable.
- Types: `ApiInput<"sme.listThresholds">` and `ApiResult<"sme.listThresholds">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `query.country` | Optional | `string` | ISO 3166-1 alpha-2 country code filter. TEDB uses "EL" for Greece. |
| `query.date` | Optional | `string` | Reference date (YYYY-MM-DD). Returns the most recent threshold per key with `situation_on ≤ date`. Defaults to today UTC if omitted. |
| `query.taxName` | Optional | `string` | Case-insensitive exact match on the TEDB tax name (e.g. "VAT"). |
| `query.tax_name` | Optional | `string` | Legacy snake_case alias for `taxName`. |

```ts
const result = await client.sme.listThresholds({
  "query": {
    "country": "PL",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | SME threshold list | `application/json` `SmeThresholdsListResponse` · `thresholds` (`array of SmeThresholdItem`) | `X-Request-ID` |
| `400` | Invalid request parameters | `application/json` `ErrorResponse` | `X-Request-ID` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-Request-ID` |

## sources

### `sources.create`

**Route:** `POST /v1/sources`

Create Source Profile.

Creates a managed source profile for the authenticated account. The
`source_key` should match the stable raw `source_id` value used in VAT
calculation or future import flows. Optional `aliases` let multiple
observed raw source IDs resolve to the same managed profile. Requires a
V2 API key with `full` scope.

- Authentication: API key. Scopes: `full`.
- Data environments: operational, sandbox.
- Effect: Creates an account source profile.
- Retry classification: `mutation_no_retry`. Server context assertion: supported.
- Types: `ApiInput<"sources.create">` and `ApiResult<"sources.create">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `body` | Required | `CreateSourceProfileRequest` | application/json |
| `body.source_key` | Required | `string` | See linked schema. |
| `body.aliases` | Optional | `array of string` | Optional alternate raw source IDs that should resolve to this profile. |
| `body.display_name` | Required | `string` | See linked schema. |
| `body.channel_type` | Required | `"owned_store" / "marketplace" / "subscription" / "pos" / "wholesale" / "test" / "other"` | See linked schema. |
| `body.platform` | Optional | `string or null` | See linked schema. |
| `body.default_country` | Optional | `string or null` | See linked schema. |
| `body.default_currency` | Optional | `string or null` | See linked schema. |
| `body.supplier_establishment_country` | Optional | `string or null` | See linked schema. |
| `body.dispatch_country` | Optional | `string or null` | See linked schema. |
| `body.dispatched_without_supplier_installation_from` | Optional | `string / date or null` | Optional effective date of the supplier's dispatch declaration. |
| `body.marketplace_deemed_supplier` | Optional | `boolean` | See linked schema. |
| `body.active` | Optional | `boolean` | See linked schema. |

```ts
const result = await client.sources.create({
  "body": {
    "source_key": "sdk-example",
    "display_name": "Example client synthetic",
    "channel_type": "test",
    "default_currency": "EUR",
    "active": true,
    "marketplace_deemed_supplier": false,
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `201` | Source profile created | `application/json` `SourceProfile` · `id` (`bigint`), `source_key` (`string`), `aliases` (`array of string`), `display_name` (`string`), `channel_type` (`"owned_store" / "marketplace" / "subscription" / "pos" / "wholesale" / "test" / "other"`), `platform` (`string or null`, optional), `default_country` (`string or null`, optional), `default_currency` (`string or null`, optional), `supplier_establishment_country` (`string or null`, optional), `dispatch_country` (`string or null`, optional), `dispatched_without_supplier_installation_from` (`string / date`, optional), `marketplace_deemed_supplier` (`boolean`), `active` (`boolean`), `created_at` (`string / date-time`), `updated_at` (`string / date-time`) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Invalid request body or field value | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `409` | Duplicate source key or active-profile cap reached | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `sources.list`

**Route:** `GET /v1/sources`

List Source Profiles.

Returns source profiles for the authenticated account together with the
current active-profile count and cap. Requires a V2 API key with `full`
or `read-only` scope.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"sources.list">` and `ApiResult<"sources.list">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |

```ts
const result = await client.sources.list({});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Source profiles for the authenticated account | `application/json` `SourceProfilesResponse` · `items` (`array of SourceProfile`), `activeCount` (`integer`), `maxProfiles` (`integer`) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Malformed or repeated context assertion. | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `sources.listUnknown`

**Route:** `GET /v1/sources/unknown`

List Unknown Source Tags.

Lists raw `source_id` values observed in transactions for the
authenticated account that are not yet mapped to a source profile.
Requires a V2 API key with `full` or `read-only` scope.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"sources.listUnknown">` and `ApiResult<"sources.listUnknown">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.limit` | Optional | `integer` | Maximum number of unknown source tags to return. |

```ts
const result = await client.sources.listUnknown({
  "query": {
    "limit": 10,
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Unmapped source tags for the authenticated account | `application/json` `UnknownSourcesResponse` · `items` (`array of UnknownSource`) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Invalid limit value | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `sources.update`

**Route:** `PATCH /v1/sources/{id}`

Update Source Profile.

Updates source-profile metadata or archive state for the authenticated
account. `source_key` is intentionally immutable in this version, but
aliases can be replaced in full on each update.
Send an empty string for optional string fields to clear them; `null`
or omission leaves the existing value unchanged.
Requires a V2 API key with `full` scope.

- Authentication: API key. Scopes: `full`.
- Data environments: operational, sandbox.
- Effect: Updates an account source profile.
- Retry classification: `mutation_no_retry`. Server context assertion: supported.
- Types: `ApiInput<"sources.update">` and `ApiResult<"sources.update">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `path.id` | Required | `bigint or safe integer number` | Numeric source profile ID. |
| `body` | Required | `UpdateSourceProfileRequest` | application/json |
| `body.aliases` | Optional | `array of string` | Replace the full alias list for this source profile. Send an empty array to clear aliases. |
| `body.display_name` | Optional | `string` | See linked schema. |
| `body.channel_type` | Optional | `"owned_store" / "marketplace" / "subscription" / "pos" / "wholesale" / "test" / "other"` | See linked schema. |
| `body.platform` | Optional | `string or null` | Send an empty string to clear the stored platform label. |
| `body.default_country` | Optional | `string or null` | Send an empty string to clear the stored default country. |
| `body.default_currency` | Optional | `string or null` | Send an empty string to clear the stored default currency. |
| `body.supplier_establishment_country` | Optional | `string or null` | Send an empty string to clear the stored supplier establishment country. |
| `body.dispatch_country` | Optional | `string or null` | Send an empty string to clear the stored dispatch country. |
| `body.dispatched_without_supplier_installation_from` | Optional | `string or null` | Send an empty string to clear the dispatch declaration date. |
| `body.marketplace_deemed_supplier` | Optional | `boolean` | See linked schema. |
| `body.active` | Optional | `boolean` | See linked schema. |

```ts
const result = await client.sources.update({
  "body": {
    "display_name": "Example client (updated)",
    "aliases": [
      "example-test",
    ],
  },
  "path": {
    "id": 1,
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Source profile updated | `application/json` `SourceProfile` · `id` (`bigint`), `source_key` (`string`), `aliases` (`array of string`), `display_name` (`string`), `channel_type` (`"owned_store" / "marketplace" / "subscription" / "pos" / "wholesale" / "test" / "other"`), `platform` (`string or null`, optional), `default_country` (`string or null`, optional), `default_currency` (`string or null`, optional), `supplier_establishment_country` (`string or null`, optional), `dispatch_country` (`string or null`, optional), `dispatched_without_supplier_installation_from` (`string / date`, optional), `marketplace_deemed_supplier` (`boolean`), `active` (`boolean`), `created_at` (`string / date-time`), `updated_at` (`string / date-time`) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Invalid source profile ID or request body | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | Source profile not found for the authenticated account | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `409` | Active-profile cap reached while reactivating the profile | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

## supplies

### `supplies.commit`

**Route:** `POST /v1/supplies`

Commit a sale or correction.

Persists customer-submitted operational evidence and queues informational VAT processing for
Transaction Ledger, Filing Prep, and reporting. Requires an operational key with full scope.
A sandbox key cannot write here. This operation does not submit a return, verify the factual
declaration independently, or create an API calculation audit entry.
Sale identity is source profile, external order and line. Corrections add a stable
external_event_id and an original sale UUID belonging to the same source. A byte-independent
replay of the same normalized facts and version returns the same ID. Use a higher
version to append a revision in an open period. Reusing a version with different
facts or sending a previously unused lower version returns 409.

- Authentication: API key. Scopes: `full`.
- Data environments: operational.
- Effect: Commits a supply revision and queues processing.
- Retry classification: `supply_conditional`. Server context assertion: supported.
- Types: `ApiInput<"supplies.commit">` and `ApiResult<"supplies.commit">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `body` | Required | `CommittedSupplyInput` | application/json |
| `body.source_profile_id` | Required | `string` | Decimal ID of an active Source Profile owned by this account. |
| `body.original_supply_event_id` | Optional | `string / uuid` | Required for corrections. Omit for sales. |
| `body.event` | Required | `CommittedSupplyEventInput` | See linked schema. |
| `body.event.external_order_id` | Required | `string` | Stable order reference. Trim leading and trailing Unicode whitespace using Go strings.TrimSpace rules. The normalized value must be nonempty and at most 160 UTF-8 bytes. |
| `body.event.external_line_id` | Required | `string` | Stable line reference. Trim leading and trailing Unicode whitespace using Go strings.TrimSpace rules. The normalized value must be nonempty and at most 160 UTF-8 bytes. |
| `body.event.external_event_id` | Optional | `string` | Stable correction reference. Trim leading and trailing Unicode whitespace using Go strings.TrimSpace rules. A refund or correction requires a nonempty normalized value of at most 160 UTF-8 bytes. Omit for a sale. |
| `body.event.event_type` | Required | `"sale" / "refund" / "cancellation" / "credit_note" / "adjustment"` | See linked schema. |
| `body.event.event_version` | Required | `bigint or safe integer number` | See linked schema. |
| `body.event.supply_date` | Required | `string / date` | See linked schema. |
| `body.event.supply_occurred_at` | Optional | `string / date-time` | Customer-declared instant on the UTC supply date. Needed for operational Article 59c evidence. |
| `body.event.declared_payment_accepted_at` | Optional | `string / date-time` | Customer-declared actual payment acceptance for an imported-goods sale. Must match the UTC supply date. |
| `body.event.customer_type` | Optional | `"b2c" / "b2b" / "unknown"` | See linked schema. |
| `body.event.supply_kind` | Required | `"goods" / "tbe_service" / "service" / "imported_goods"` | See linked schema. |
| `body.event.currency` | Required | `string` | See linked schema. |
| `body.event.currency_scale` | Required | `integer` | See linked schema. |
| `body.event.taxable_amount_minor` | Required | `bigint or safe integer number` | See linked schema. |
| `body.event.source_vat_amount_minor` | Optional | `bigint or safe integer number` | VAT reported by the source. When omitted gross and taxable amounts must be equal. |
| `body.event.gross_amount_minor` | Required | `bigint or safe integer number` | Taxable amount plus source VAT when reported. |
| `body.event.prices_include_tax` | Optional | `boolean` | Price basis used by the source. Provide an explicit value for automatic VAT calculation. |
| `body.event.member_state_consumption` | Optional | `string` | Actual EU destination. Missing destination requires review. |
| `body.event.supplier_establishment_country` | Optional | `string` | See linked schema. |
| `body.event.dispatch_country` | Optional | `string` | See linked schema. |
| `body.event.fixed_establishment_country` | Optional | `string` | See linked schema. |
| `body.event.arrival_country` | Optional | `string` | See linked schema. |
| `body.event.import_origin_country` | Optional | `string` | See linked schema. |
| `body.event.marketplace_deemed_supplier` | Optional | `boolean` | See linked schema. |
| `body.event.excise_goods` | Optional | `boolean` | Provide an explicit value for an IOSS preview. |
| `body.event.is_new_means_of_transport` | Optional | `boolean` | Explicit fact needed for Union OSS preparation on goods. |
| `body.event.is_assembly_or_installation` | Optional | `boolean` | Explicit fact needed for Union OSS preparation on goods. |
| `body.event.consignment_intrinsic_value_minor` | Optional | `bigint or safe integer number` | See linked schema. |
| `body.event.consignment_currency` | Optional | `string` | See linked schema. |
| `body.event.consignment_currency_scale` | Optional | `integer` | See linked schema. |
| `body.event.product_reference` | Optional | `string` | Optional stable identifier for matching saved rate choices within this Source Profile. |
| `body.event.variant_reference` | Optional | `string` | See linked schema. |
| `body.event.classification` | Optional | `object` | Optional exact catalogue declaration for a sale. Refunds and corrections inherit classification from the original sale. |
| `body.event.classification.scheme` | Required | `"cn" / "cpa"` | See linked schema. |
| `body.event.classification.code` | Required | `string` | See linked schema. |
| `body.event.classification.catalog_version` | Optional | `string` | See linked schema. |
| `body.event.classification_reason` | Optional | `string` | Customer explanation only. Zero-consideration sales require an explanation and supporting evidence. |
| `body.event.evidence` | Optional | `object` | Optional supporting JSON object up to 16 KiB. Reserved system facts supplied within it have no effect. |
| `body.event.observed_tax_lines` | Optional | `array of object` | Customer-submitted observations. They do not establish official treatment or independently verified upstream identity. |
| `body.event.observed_tax_lines[].kind` | Required | `"vat" / "duty" / "fee" / "unknown"` | See linked schema. |
| `body.event.observed_tax_lines[].origin` | Required | `"platform_calculated" / "merchant_supplied" / "marketplace_supplied" / "external_tax_service" / "unknown"` | See linked schema. |
| `body.event.observed_tax_lines[].jurisdiction_country` | Optional | `string` | See linked schema. |
| `body.event.observed_tax_lines[].rate_bps` | Optional | `integer` | See linked schema. |
| `body.event.observed_tax_lines[].amount_minor` | Optional | `bigint or safe integer number` | See linked schema. |
| `body.event.observed_tax_lines[].merchant_liable` | Optional | `boolean` | See linked schema. |
| `body.event.observed_tax_lines[].source_title` | Optional | `string` | See linked schema. |
| `body.event.observed_tax_lines[].source_provider` | Optional | `string` | See linked schema. |
| `body.event.observed_tax_lines[].derived` | Optional | `boolean` | See linked schema. |
| `body.event.customs_declaration_items` | Optional | `array of object` | Customer-submitted item groupings for reference. They never establish authenticated customs completeness or relief. |
| `body.event.customs_declaration_items[].declaration_line_reference` | Optional | `string` | See linked schema. |
| `body.event.customs_declaration_items[].tariff_classification` | Required | `string` | See linked schema. |
| `body.event.customs_declaration_items[].description` | Required | `string` | See linked schema. |
| `body.event.customs_declaration_items[].origin_country` | Optional | `string` | See linked schema. |

```ts
const result = await client.supplies.commit({
  "body": {
    "source_profile_id": "1",
    "event": {
      "external_order_id": "example-order-01",
      "external_line_id": "line-1",
      "event_type": "sale",
      "event_version": 1,
      "supply_date": "2026-01-02",
      "supply_kind": "service",
      "customer_type": "b2c",
      "currency": "EUR",
      "currency_scale": 2,
      "taxable_amount_minor": 10000,
      "source_vat_amount_minor": 550,
      "gross_amount_minor": 10550,
      "prices_include_tax": false,
      "supplier_establishment_country": "DE",
      "dispatch_country": "DE",
    },
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Exact retry. Returns the retained event ID without appending a revision or enqueueing new work. | `application/json` `CommittedSupplyReceipt` · `id` (`string / uuid`), `result` (`"imported" / "duplicate"`), `source_profile_id` (`string`), `source_id` (`string`), `event_type` (`"sale" / "refund" / "cancellation" / "credit_note" / "adjustment"`), `event_version` (`string`), `supply_date` (`string / date`), `provenance` (`"api_committed_supply/v1"`) | `X-VAT-Environment`, `Location` |
| `201` | A new immutable supply revision was committed. | `application/json` `CommittedSupplyReceipt` · `id` (`string / uuid`), `result` (`"imported" / "duplicate"`), `source_profile_id` (`string`), `source_id` (`string`), `event_type` (`"sale" / "refund" / "cancellation" / "credit_note" / "adjustment"`), `event_version` (`string`), `supply_date` (`string / date`), `provenance` (`"api_committed_supply/v1"`) | `X-VAT-Environment`, `Location` |
| `400` | Invalid request body, identity, values, or query filters. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | An active API key is required. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | An operational key with the required scope and matching optional context is required. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `404` | The requested source or original sale is unavailable in this account. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `409` | The identity or revision conflicts with retained evidence, or the reporting period is locked or filed. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `413` | The request exceeds 64 KiB. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `422` | No retained catalog leaf satisfies the supplied exact classification and date. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | The API or write-specific limit was exceeded. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `500` | The request could not be completed. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `503` | A rate-limiting or authentication dependency was unavailable. | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `supplies.get`

**Route:** `GET /v1/supplies/{id}`

Get one committed supply revision.

Returns a retained revision owned by the authenticated account. Use an operational full or read-only key. Foreign and absent IDs are indistinguishable.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"supplies.get">` and `ApiResult<"supplies.get">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `path.id` | Required | `string / uuid` | See linked schema. |

```ts
const result = await client.supplies.get({
  "path": {
    "id": "00000000-0000-4000-8000-000000000001",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Committed supply with any current VAT Engine treatment. | `application/json` `CommittedSupplyRecord` · `id` (`string / uuid`), `provenance` (`"api_committed_supply/v1"`), `source_profile_id` (`string`), `source_profile_display_name` (`string or null`, optional), `source_id` (`string`), `source_vat_reported` (`boolean`), `external_order_id` (`string`), `external_line_id` (`string`), `external_event_id` (`string or null`, optional), `original_supply_event_id` (`string / uuid or null`, optional), `event_type` (`"sale" / "refund" / "cancellation" / "credit_note" / "adjustment"`), `event_version` (`string`), `supply_date` (`string / date`), `customer_type` (`string`, optional), `supply_kind` (`string`, optional), `member_state_consumption` (`string`, optional), `supplier_establishment_country` (`string or null`, optional), `dispatch_country` (`string or null`, optional), `arrival_country` (`string or null`, optional), `prices_include_tax` (`boolean`, optional), `rate_category` (`string`, optional), `vat_rate_bps` (`integer`, optional), `currency` (`string`), `currency_scale` (`integer`), `taxable_amount_minor` (`string`), `vat_amount_minor` (`string`), `gross_amount_minor` (`string`), `classification_status` (`string`, optional), `classification_reason` (`string`, optional), `vat_processing_status` (`"queued" / "review" / "calculated" / "locked" / "no_charge"`, optional), `vat_engine_treatment` (`object`, optional), `created_at` (`string / date-time`, optional), `updated_at` (`string / date-time`, optional) | `X-VAT-Environment` |
| `400` | Invalid request body, identity, values, or query filters. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | An active API key is required. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | An operational key with the required scope and matching optional context is required. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `404` | No API-committed supply with this ID is visible to this account. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | The API or write-specific limit was exceeded. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `500` | The request could not be completed. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `503` | A rate-limiting or authentication dependency was unavailable. | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `supplies.list`

**Route:** `GET /v1/supplies`

List committed supply revisions.

Returns this account's API-committed revisions, newest first. Use an operational full or read-only key. Reporting uses the current revision for each economic event. These rows are separate from /v1/transactions.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"supplies.list">` and `ApiResult<"supplies.list">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.event_id` | Optional | `string / uuid` | See linked schema. |
| `query.order_id` | Optional | `string` | See linked schema. |
| `query.source_profile_id` | Optional | `string` | See linked schema. |
| `query.source_id` | Optional | `string` | Alternative to source_profile_id. |
| `query.from` | Optional | `string / date` | Inclusive UTC calendar date. |
| `query.to` | Optional | `string / date` | Inclusive UTC calendar date. |
| `query.country` | Optional | `string` | See linked schema. |
| `query.currency` | Optional | `string` | See linked schema. |
| `query.classification_status` | Optional | `"classified" / "excluded" / "needs_review"` | Retained input status. |
| `query.rate_category` | Optional | `"standard" / "reduced" / "super_reduced" / "zero" / "parking" / "exempt" / "unknown"` | Retained input category. |
| `query.cursor` | Optional | `string / uuid` | See linked schema. |
| `query.limit` | Optional | `integer` | See linked schema. |

```ts
const result = await client.supplies.list({
  "query": {
    "limit": 5,
    "order_id": "example-order-01",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Account-owned API supply revisions. | `application/json` `object` · `items` (`array of CommittedSupplyRecord`), `next_cursor` (`string / uuid or null`) | `X-VAT-Environment` |
| `400` | Invalid request body, identity, values, or query filters. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | An active API key is required. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | An operational key with the required scope and matching optional context is required. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | The API or write-specific limit was exceeded. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `500` | The request could not be completed. | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `503` | A rate-limiting or authentication dependency was unavailable. | `application/json` `ErrorResponse` | `X-VAT-Environment` |

## system

### `system.health`

**Route:** `GET /health`

Health check (liveness probe).

Returns 200 when the API process can answer the liveness probe.

- Authentication: Anonymous. Scopes: none.
- Data environments: no data-environment requirement.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: unavailable.
- Types: `ApiInput<"system.health">` and `ApiResult<"system.health">`.

This operation has no API parameters or request body.

```ts
const result = await client.system.health({});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Service is alive | `application/json` `object` · `status` (`string`, optional), `build_commit` (`string`, optional) | `X-Request-ID` |

### `system.ready`

**Route:** `GET /ready`

Readiness check.

Returns 200 when the API is accepting traffic and its readiness checks pass.

- Authentication: Anonymous. Scopes: none.
- Data environments: no data-environment requirement.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: unavailable.
- Types: `ApiInput<"system.ready">` and `ApiResult<"system.ready">`.

This operation has no API parameters or request body.

```ts
const result = await client.system.ready({});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Service is ready | `application/json` `object` · `status` (`string`, optional) | `X-Request-ID` |
| `503` | A readiness check failed or the service is draining. | `application/json` `object` | `X-Request-ID` |

## taxClasses

### `taxClasses.get`

**Route:** `GET /v1/tax-classes/{id}`

Get Tax Class Detail.

Retrieve one tax class with country-rate rows selected from recorded/imported windows at a
specific date. Current live change windows are not yet guaranteed legal applicability.

- Authentication: Anonymous. Scopes: none.
- Data environments: no data-environment requirement.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: unavailable.
- Types: `ApiInput<"taxClasses.get">` and `ApiResult<"taxClasses.get">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `path.id` | Required | `string` | See linked schema. |
| `query.country` | Optional | `string` | See linked schema. |
| `query.at` | Optional | `string` | See linked schema. |

```ts
const result = await client.taxClasses.get({
  "path": {
    "id": "standard",
  },
  "query": {
    "country": "DE",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Tax class detail | `application/json` `TaxClassDetailResponse` · `id` (`string`), `name` (`string`), `description` (`string`), `source` (`string`), `group_slug` (`string`), `group_name` (`string`), `tags` (`array of string`), `rates` (`array of TaxClassCountryRate`) | `X-Request-ID` |
| `400` | Invalid request parameters | `application/json` `ErrorResponse` | — |
| `404` | Tax class not found | `application/json` `ErrorResponse` | — |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | — |
| `500` | Internal server error | `application/json` `ErrorResponse` | — |

### `taxClasses.list`

**Route:** `GET /v1/tax-classes`

List Tax Classes.

List curated tax classes with optional filtering by group, tag, and search query.

**Query Parameters:**
- `group` (optional): Group slug (e.g. `books_publications`)
- `tag` (optional): Tag slug (e.g. `publications`)
- `q` (optional): Search query matched against id, name, description
- `country` (optional): ISO alpha-2 country code to include preview rate
- `at` (optional): Recorded-window lookup date (RFC3339 or YYYY-MM-DD). Defaults to current UTC time.

- Authentication: Anonymous. Scopes: none.
- Data environments: no data-environment requirement.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: unavailable.
- Types: `ApiInput<"taxClasses.list">` and `ApiResult<"taxClasses.list">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `query.group` | Optional | `string` | See linked schema. |
| `query.tag` | Optional | `string` | See linked schema. |
| `query.q` | Optional | `string` | See linked schema. |
| `query.country` | Optional | `string` | See linked schema. |
| `query.at` | Optional | `string` | See linked schema. |

```ts
const result = await client.taxClasses.list({
  "query": {
    "country": "DE",
    "q": "book",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Tax class list | `application/json` `TaxClassListResponse` · `items` (`array of TaxClassListItem`) | `X-Request-ID` |
| `400` | Invalid request parameters | `application/json` `ErrorResponse` | — |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | — |
| `500` | Internal server error | `application/json` `ErrorResponse` | — |

## transactions

### `transactions.aggregate`

**Route:** `GET /v1/transactions/aggregated`

Aggregated Transactions.

Returns aggregated transaction totals grouped by country, tax class, or month.
Amounts are reported in EUR cents; non-EUR transactions are converted with ECB
reference rates where available. Requires a V2 API key with `full` or `read-only` scope.
Returns HTTP 409 `summary_amount_overflow` if a total exceeds the signed
64-bit minor-unit reporting range. Narrow the date range or filters; no
partial or wrapped totals are returned.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"transactions.aggregate">` and `ApiResult<"transactions.aggregate">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.from` | Optional | `string` | Start date (YYYY-MM-DD). Defaults to Jan 1 of current year. |
| `query.to` | Optional | `string` | End date (YYYY-MM-DD). Defaults to today. |
| `query.group_by` | Optional | `"country" / "tax_class" / "month"` | Grouping dimension. |
| `query.country` | Optional | `string` | ISO 3166-1 alpha-2 country code filter. |
| `query.source_id` | Optional | `string` | Filter by the raw source/store/channel tag captured from X-Source-ID. Mutually exclusive with `source_profile_id`. |
| `query.source_profile_id` | Optional | `bigint or safe integer number` | Filter by managed source profile ID, resolving the profile source key and any configured aliases. Mutually exclusive with `source_id`. |
| `query.currency` | Optional | `string` | ISO 4217 currency code filter. |
| `query.api_key_id` | Optional | `bigint or safe integer number` | Filter by the API key ID that created the transaction. |

```ts
const result = await client.transactions.aggregate({
  "query": {
    "from": "2026-01-01",
    "to": "2026-01-31",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Aggregated results | `application/json` `AggregateResponse` · `group_by` (`"country" / "tax_class" / "month"`), `period` (`object`), `rows` (`array of AggregateRow`), `eur_only` (`boolean`, optional), `converted_currencies` (`array of string`, optional), `unconverted_currencies` (`array of string`, optional), `disclaimer` (`string`, optional) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Invalid parameters | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `409` | Aggregated amounts exceed the supported reporting range | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `transactions.export`

**Route:** `GET /v1/transactions/export`

Export Transactions (CSV).

Download transaction data as CSV. Maximum date range: 367 days.
Requires a V2 API key with `full` or `read-only` scope.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"transactions.export">` and `ApiResult<"transactions.export">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.from` | Required | `string` | Start date (YYYY-MM-DD). Inclusive. Required. |
| `query.to` | Required | `string` | End date (YYYY-MM-DD). Inclusive. Required. |
| `query.country` | Optional | `string` | ISO 3166-1 alpha-2 country code filter. |
| `query.currency` | Optional | `string` | ISO 4217 currency code filter. |
| `query.tax_class_id` | Optional | `string` | Filter by tax class ID. |
| `query.source_id` | Optional | `string` | Filter by the raw source/store/channel tag captured from X-Source-ID. Mutually exclusive with `source_profile_id`. |
| `query.source_profile_id` | Optional | `bigint or safe integer number` | Filter by managed source profile ID, resolving the profile source key and any configured aliases. Mutually exclusive with `source_id`. |
| `query.api_key_id` | Optional | `bigint or safe integer number` | Filter by the API key ID that created the transaction. |
| `query.export_version` | Optional | `"1" / "2"` | Version 1 preserves the existing columns. Version 2 adds calculation and rate-evidence provenance. |

```ts
const result = await client.transactions.export({
  "query": {
    "from": "2026-01-01",
    "to": "2026-01-31",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | CSV file download | `text/csv; charset=utf-8` `Uint8Array` | `X-Request-ID`, `Content-Disposition`, `X-VAT-Environment` |
| `400` | Missing or invalid date range | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `transactions.get`

**Route:** `GET /v1/transactions/{id}`

Get Transaction Calculation Evidence.

Returns one tenant-owned API calculation audit record. The permanent identity invariant is
`calculation_id === id`. Historical transactions without Phase C evidence are labelled
`legacy_unverifiable`; shadow expected-treatment evidence is separate and cannot upgrade
this recorded-calculation status.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"transactions.get">` and `ApiResult<"transactions.get">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `path.id` | Required | `string / uuid` | See linked schema. |

```ts
const result = await client.transactions.get({
  "path": {
    "id": "00000000-0000-4000-8000-000000000001",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Tenant-owned transaction and immutable calculation provenance | `application/json` `TransactionDetailResponse` · `id` (`string / uuid`), `calculation_id` (`string / uuid`), `transaction` (`TransactionItem`), `rate_provenance` (`RateProvenance`), `calculation_provenance` (`CalculationProvenance`) | `X-VAT-Environment` |
| `400` | Malformed transaction UUID (`invalid_transaction_id`) | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | Transaction is nonexistent or not owned by the authenticated tenant | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `500` | Stored calculation evidence is unavailable or corrupt | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `transactions.list`

**Route:** `GET /v1/transactions`

List Transactions.

Query VAT transaction history for the authenticated account.
Requires a V2 API key with `full` or `read-only` scope.
Uses cursor-based pagination.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"transactions.list">` and `ApiResult<"transactions.list">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.from` | Optional | `string` | Start date (YYYY-MM-DD). Inclusive. |
| `query.to` | Optional | `string` | End date (YYYY-MM-DD). Inclusive. |
| `query.country` | Optional | `string` | ISO 3166-1 alpha-2 country code filter. |
| `query.currency` | Optional | `string` | ISO 4217 currency code filter. |
| `query.tax_class_id` | Optional | `string` | Filter by tax class ID. |
| `query.source_id` | Optional | `string` | Filter by the raw source/store/channel tag captured from X-Source-ID. Mutually exclusive with `source_profile_id`. |
| `query.source_profile_id` | Optional | `bigint or safe integer number` | Filter by managed source profile ID, resolving the profile source key and any configured aliases. Mutually exclusive with `source_id`. |
| `query.cursor` | Optional | `string` | Pagination cursor from a previous response's `next_cursor`. The value is opaque (HMAC-signed) — do not parse, modify, or construct it on the client. Cursors are only valid for the current API process and may be invalidated on backend restart. |
| `query.limit` | Optional | `integer` | Number of transactions per page (1–500). |
| `query.api_key_id` | Optional | `bigint or safe integer number` | Filter by the API key ID that created the transaction. |

```ts
const result = await client.transactions.list({
  "query": {
    "country": "DE",
    "limit": 5,
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Transaction list | `application/json` `TransactionListResponse` · `transactions` (`array of TransactionItem`), `next_cursor` (`string or null`, optional) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Invalid query parameters | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `401` | Unauthorized | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-VAT-Environment` |

## vat

### `vat.calculateAndPersist`

**Route:** `POST /v1/vat/calculate`

Calculate VAT.

Calculates net, VAT, and gross amounts from a VAT-inclusive or VAT-exclusive input.

**Amount basis and compatibility field**: `gross_amount_minor` is the established input
field name and is retained for API compatibility. When `price_includes_vat` is `true`, the
field is a gross input and VAT is extracted. When `false`, the field is a net input and VAT
is added. Send `price_includes_vat` explicitly for every request, including `false` for a
net input; omitted or `null` values are rejected.

**Rounding**: Calculations use integer minor units and round the VAT fraction half up.
For inclusive input, VAT is rounded first and net is derived as gross minus VAT. For
exclusive input, VAT is rounded first and gross is derived as net plus VAT. Responses
always satisfy `gross_amount_minor = net_amount_minor + vat_amount_minor`.

**Validation**: Input amounts must be non-negative. Resolved rates must be from 0% through
1000% inclusive. A rate outside that range or an exclusive result that would overflow a
signed 64-bit monetary amount returns `400 invalid_request`.

**Monetary Amounts**: All monetary values are expressed in minor units (cents for EUR/USD):
- 10000 = €100.00
- 119000 = €1,190.00

**VAT Rates**: Expressed in basis points (1 bp = 0.01%):
- 700 bps = 7%
- 1900 bps = 19%

**Ownership and evidence**: With API-key v2 enabled, authentication is required and a
successful call atomically stores the transaction and calculation evidence. The returned
`calculation_id` is the existing transaction UUID. If API-key v2 is disabled, compatibility
mode permits an unowned calculation but persists no transaction, evidence, or idempotency
mapping; `calculation_id` is null and replay is ineligible.

**Transaction Date**: Optional field that defaults to current UTC time if omitted.
Accepts RFC3339 (e.g., "2024-03-15T14:30:00Z") or YYYY-MM-DD (e.g., "2024-03-15") format.
Date-only input resolves to midnight UTC. The resolved timestamp is always returned.
`transaction_date` is required when `Idempotency-Key` is supplied.

**Idempotency**: An optional `Idempotency-Key` is tenant- and endpoint-scoped. An identical
canonical request and normalized `X-Source-ID` return the original calculation; reuse with
a different request body or source attribution returns `409 idempotency_conflict`. The raw
key is never stored. Idempotency requires authentication.

**Cache**: Results are cached in Redis for improved performance.

- Authentication: API key. Scopes: `full`, `calculate-only`.
- Data environments: operational, sandbox.
- Effect: Persists an authenticated calculation and its evidence.
- Retry classification: `calculation_conditional`. Server context assertion: supported.
- Types: `ApiInput<"vat.calculateAndPersist">` and `ApiResult<"vat.calculateAndPersist">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `headers.X-Source-ID` | Optional | `string` | Optional stable headless storefront or custom checkout tag captured for transaction reporting and bound into idempotent request identity. Does not affect VAT calculation. Invalid values return `400 invalid_source_id`. Do not include personal data or secrets. |
| `headers.Idempotency-Key` | Optional | `string` | Optional visible-ASCII retry key for authenticated calls. Requires an explicit transaction_date. |
| `body` | Required | `VatCalculateRequest` | application/json |
| `body.country` | Required | `string` | ISO 3166-1 alpha-2 country code |
| `body.currency` | Required | `string` | ISO 4217 currency code |
| `body.tax_class_id` | Required | `string` | Tax class identifier (e.g., "standard", "reduced", "books") |
| `body.gross_amount_minor` | Required | `bigint or safe integer number` | Input amount in minor units. This compatibility field is gross when `price_includes_vat` is `true` and net when it is `false`. This required field must contain an explicit integer; omitted and `null` values are invalid. Send `0` for a zero amount. |
| `body.price_includes_vat` | Required | `boolean` | Amount basis selector. `true` extracts VAT from the gross input; `false` adds VAT to the net input. This required field must be sent explicitly; omitted and `null` values are invalid. |
| `body.transaction_date` | Optional | `string` | Optional transaction date. Defaults to current UTC time if omitted. Accepts RFC3339 (e.g., "2024-03-15T14:30:00Z") or YYYY-MM-DD (e.g., "2024-03-15") format. Future dates are allowed (useful for pre-orders and advance bookings). |

```ts
const result = await client.vat.calculateAndPersist({
  "body": {
    "country": "DE",
    "currency": "EUR",
    "tax_class_id": "standard",
    "gross_amount_minor": 10000,
    "price_includes_vat": false,
    "transaction_date": "2026-01-02",
  },
  "headers": {
    "Idempotency-Key": "example-calc-01",
    "X-Source-ID": "sdk-example",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | Successful VAT calculation | `application/json` `VatCalculateResponse` · `calculation_id` (`string / uuid or null`), `country` (`string`), `currency` (`string`), `vat_rate_bps` (`bigint`), `gross_amount_minor` (`bigint`), `net_amount_minor` (`bigint`), `vat_amount_minor` (`bigint`), `transaction_date` (`string / date-time`), `rate_provenance` (`RateProvenance`), `calculation_provenance` (`CalculationProvenance`) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Invalid request | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `401` | Unauthorized – missing or invalid API key | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | No usable rate for the country, tax class, and date (`rate_not_found`). | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `409` | Idempotency key conflict or ambiguous rate evidence | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `503` | A service required to process the request is temporarily unavailable. | `application/json` `ErrorResponse` | `X-VAT-Environment` |

### `vat.getRate`

**Route:** `GET /v1/vat/rates`

Lookup Recorded VAT Rate.

Retrieve the recorded VAT-rate row selected for a specific country, tax class, and date.
Current live TEDB change windows can reflect apply time and are not yet guaranteed to prove
the legal applicability interval or exact upstream snapshot.

**Use cases:**
- Debug VAT rate configuration
- Preview rates before calculation
- Inspect recorded rate lookup windows
- Display rates to customers in advance

**Query Parameters:**
- `country` (required): ISO 3166-1 alpha-2 country code (`GR` for Greece)
- `tax_class_id` (required): Tax class identifier
- `at` (optional): Recorded-window lookup date (RFC3339 or YYYY-MM-DD format). Defaults to current UTC time.

**Cache:** Results are cached in Redis for improved performance.

- Authentication: API key. Scopes: `full`, `read-only`.
- Data environments: operational, sandbox.
- Effect: Returns documented data without a business write.
- Retry classification: `read_candidate`. Server context assertion: supported.
- Types: `ApiInput<"vat.getRate">` and `ApiResult<"vat.getRate">`.

| Input field | Presence | Type | Notes |
| --- | --- | --- | --- |
| `headers.X-VAT-Expected-Context` | Optional | `AuthContextID` | Supply one previously enrolled context ID. After authentication a malformed or repeated header returns 400 invalid_expected_context. A different valid ID returns 403 auth_context_mismatch before any business operation. |
| `query.country` | Required | `string` | ISO 3166-1 alpha-2 country code |
| `query.tax_class_id` | Required | `string` | Tax class identifier (e.g., "standard", "reduced", "books") |
| `query.at` | Optional | `string` | Recorded-window date for rate lookup. Defaults to current UTC time if omitted. Accepts RFC3339 (e.g., "2024-03-15T14:30:00Z") or YYYY-MM-DD (e.g., "2024-03-15") format. The selected window is not yet guaranteed to be a source-supported legal applicability interval. |

```ts
const result = await client.vat.getRate({
  "query": {
    "country": "DE",
    "tax_class_id": "standard",
  },
});
```

| HTTP status | Meaning | Media and result | Contract headers |
| --- | --- | --- | --- |
| `200` | VAT rate found | `application/json` `VatRateResponse` · `country` (`string`), `tax_class_id` (`string`), `rate_bps` (`bigint`), `valid_from` (`string / date-time`), `valid_to` (`string / date-time or null`, optional) | `X-Request-ID`, `X-VAT-Environment` |
| `400` | Invalid request parameters | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `401` | Unauthorized – missing or invalid API key | `application/json` `ErrorResponse` | `X-VAT-Environment` |
| `403` | Forbidden. The key lacks a required scope or the supplied context assertion does not match (auth_context_mismatch). | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `404` | Rate not found | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `409` | Ambiguous rate (data integrity issue) | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
| `429` | Rate limit exceeded | `application/json` `ErrorResponse` | `Retry-After`, `X-VAT-Environment` |
| `500` | Internal server error | `application/json` `ErrorResponse` | `X-Request-ID`, `X-VAT-Environment` |
