# CORE method reference

Generated from the pinned public CORE contract and the JS method map. Run `npm run generate` after an approved change.

Methods accept the documented `path`, `query`, `headers` and `body` groups. Use `ApiInput<"module.method">` and `ApiResult<"module.method">` to reference the TypeScript types. The API enforces scopes and data environments. The operation catalog lists the exact parameters, accepted scopes, effects, supported media and errors. [OpenAPI](../contract/openapi.yaml) · [Operation catalog](../contract/operations.json)

| SDK method | HTTP operation | Authentication |
| --- | --- | --- |
| `auth.claimAgentApiKey` | `POST /agent/auth/claim` | Registration token |
| `auth.getContext` | `GET /v1/auth/context` | API key |
| `auth.startAgentRegistration` | `POST /agent/auth` | Anonymous |
| `classification.lookupCode` | `GET /v1/classification-codes/{scheme}/{code}` | Anonymous |
| `compliance.checkThreshold` | `POST /v1/vat/threshold-check` | API key |
| `compliance.getThresholdStatus` | `GET /v1/compliance/threshold-status` | API key |
| `compliance.listVatThresholds` | `GET /v1/vat/thresholds` | Anonymous |
| `customerVat.declareClassification` | `POST /v1/information/customer-vat/classification` | API key |
| `customerVat.getArticle59cTurnover` | `GET /v1/information/customer-vat/article59c` | API key |
| `customerVat.getAttention` | `GET /v1/information/customer-vat/attention` | API key |
| `customerVat.getIossPreview` | `GET /v1/information/customer-vat/ioss` | API key |
| `customerVat.getOssPreview` | `GET /v1/information/customer-vat/oss` | API key |
| `customerVat.listEvents` | `GET /v1/information/customer-vat/events` | API key |
| `customerVat.listRules` | `GET /v1/information/customer-vat/rules` | API key |
| `customerVat.reprocess` | `POST /v1/information/customer-vat/reprocess` | API key |
| `customerVat.retireRule` | `POST /v1/information/customer-vat/retire` | API key |
| `customerVat.saveOssContext` | `POST /v1/information/customer-vat/oss-context` | API key |
| `customerVat.saveProvisionalRate` | `POST /v1/information/customer-vat/provisional-rate` | API key |
| `customerVat.selectSourceOption` | `POST /v1/information/customer-vat/select` | API key |
| `information.lookupVat` | `GET /v1/information/vat` | API key |
| `information.previewVat` | `POST /v1/information/vat/calculate` | API key |
| `information.resolveTaxClass` | `POST /v1/information/tax-class/resolve` | API key |
| `registrations.create` | `POST /v1/tax-registrations` | API key |
| `registrations.list` | `GET /v1/tax-registrations` | API key |
| `registrations.update` | `PATCH /v1/tax-registrations/{id}` | API key |
| `reports.downloadLockedUnionOssExport` | `GET /v1/reports/locked-return-periods/union-oss/exports/{exportID}` | API key |
| `reports.exportUnionOssCountryVatBreakdown` | `GET /v1/reports/country-vat-breakdown/export` | API key |
| `reports.exportUnionOssQuarterlySummary` | `GET /v1/reports/oss-quarterly-summary/export` | API key |
| `reports.getFilingPrepWorkspace` | `GET /v1/reports/filing-prep` | API key |
| `reports.getMultiJurisdictionPreview` | `GET /v1/reports/multi-jurisdiction` | API key |
| `reports.getUnionOssAccountantReport` | `GET /v1/reports/oss-accountant-report` | API key |
| `reports.getUnionOssCountryVatBreakdown` | `GET /v1/reports/country-vat-breakdown` | API key |
| `reports.getUnionOssQuarterlySummary` | `GET /v1/reports/oss-quarterly-summary` | API key |
| `reports.listLockedUnionOssReturnPeriods` | `GET /v1/reports/locked-return-periods/union-oss` | API key |
| `reports.lockUnionOssReturnPeriod` | `POST /v1/reports/locked-return-periods/union-oss` | API key |
| `reports.markUnionOssReturnPeriodFiled` | `POST /v1/reports/locked-return-periods/union-oss/filed` | API key |
| `sme.checkEligibility` | `POST /v1/vat/sme-eligibility` | Anonymous |
| `sme.listThresholds` | `GET /v1/vat/sme-thresholds` | Anonymous |
| `sources.create` | `POST /v1/sources` | API key |
| `sources.list` | `GET /v1/sources` | API key |
| `sources.listUnknown` | `GET /v1/sources/unknown` | API key |
| `sources.update` | `PATCH /v1/sources/{id}` | API key |
| `supplies.commit` | `POST /v1/supplies` | API key |
| `supplies.get` | `GET /v1/supplies/{id}` | API key |
| `supplies.list` | `GET /v1/supplies` | API key |
| `system.health` | `GET /health` | Anonymous |
| `system.ready` | `GET /ready` | Anonymous |
| `taxClasses.get` | `GET /v1/tax-classes/{id}` | Anonymous |
| `taxClasses.list` | `GET /v1/tax-classes` | Anonymous |
| `transactions.aggregate` | `GET /v1/transactions/aggregated` | API key |
| `transactions.export` | `GET /v1/transactions/export` | API key |
| `transactions.get` | `GET /v1/transactions/{id}` | API key |
| `transactions.list` | `GET /v1/transactions` | API key |
| `vat.calculateAndPersist` | `POST /v1/vat/calculate` | API key |
| `vat.getRate` | `GET /v1/vat/rates` | API key |

Cursor helpers and attachment preparation are documented with runnable call patterns. [Pagination](../README.md#cursor-pagination) · [Downloads](../README.md#export-downloads)
