# Troubleshooting the JavaScript SDK

Record the stable `VatTransportError.kind` and `status` when present. Obtain the request ID
explicitly from `error.getResponseMetadata()?.requestId`. The optional
`error.getServerError()?.code` comes from the API's JSON error field. Handle raw metadata
and error details as sensitive. Sanitize any value before including it in support material.
For deployed monitoring use the [diagnostic observer](../README.md#diagnostics).

| Symptom | Interpretation and action |
| --- | --- |
| `authentication`, HTTP 401 | Verify the exact deployment and authentication mechanism. Check that the key is active. Registration claim uses the approved claim token. |
| `authorization`, HTTP 403 | Compare the credential scope with the [operation entry](API_REFERENCE.md) and check account authority. Use the correct operational or sandbox key. |
| `context_unverified`, `context_mismatch`, `context_scope`, `context_environment` | Resolve the strict preflight result against independently established enrollment. Correct the account, scope or deployment configuration before dispatch. |
| HTTP 403 `auth_context_mismatch` | The API rejected the context assertion. Check the enrolled binding and key rotation history. |
| `invalid_request`, `validation` | Validate required fields, unit scale, int64 versus decimal string, allowed date, and normalized UTF-8 reference bytes. |
| `catalog_unavailable`, `classification_not_available` | Check retained source catalog edition and exact applicable code on the date of the event. |
| `numeric_source_option_required`, `customer_vat_evidence_changed` | Reload the exact current options and event or rule revision. Review conditions and provide explicit circumstances. |
| `article_59c_evidence_incomplete`, `no_sme_data` | Supply the applicable OSS evidence or verify coverage for the national SME date and country. Absence of evidence is an expected restriction. |
| `sandbox_filing_unavailable`, `locked_return_period_not_found` or review-required period | Check operational authority, reporting period, workspace blockers and lock state. Never infer a filing marker from an export. |
| `rate_limit`, `circuit_open`, deadline or transport failure | Respect the advised delay and the operation's replay rules. Keep one controlling retry budget. |
| `unknown_outcome` | Reconcile the original business request and any effect before considering another submission. Persist the original identifiers and captured request separately. |
| `pagination_context_changed`, `invalid_cursor` | Start an explicit new scan with the intended credentials and filters. Preserve only supported cursor checkpoints. |
| `integrity_mismatch` | Do not use the artifact. Verify its matching export record, original response, size and digest. |

## Durable queue and worker

| Local signal | Action |
| --- | --- |
| `local_outcome_unknown` | Repeat the exact same immutable enqueue on the authoritative primary. Resolve application transaction uncertainty from its own transaction identity. |
| `intent_conflict`, `series_conflict`, `ordering_conflict` | Review the retained identity, original sale and economic revision. Keep the first accepted intent and its audit history. |
| `waiting_dependency` | Inspect the original sale job and its verified acceptance. Keep the correction blocked while the receipt is missing. |
| `needs_attention` | Inspect the sanitized reason. Address the actual prerequisite under the application's operator controls. |
| `outcome_unknown` | Match independently authorized remote evidence to binding, job, attempt and frozen digest. Reconcile or use an explicitly authorized one-shot retry only if the evidence and remaining budget support it. |
| `unsupported_record`, `corrupt_record`, `admission_held` | Quarantine through the adapter when appropriate. Preserve rows and receipts. Reconcile the affected binding before an audited hold release. |
| `capacity_exceeded`, `recovery_required` | Review retained-job capacity or complete the restore procedure. Automatic identity and receipt deletion is disabled. |

Durable scope is CORE committed supplies and corrections on a single-primary application-owned
PostgreSQL 18 reference topology. Application recovery cannot assume a backend replay TTL,
exactly-once HTTP dispatch, automatic HA failover or statutory filing authority.
[Operational procedures](../packages/durable-postgres/README.md) · [Qualified scope](GATE_B_QUALIFICATION.md)
