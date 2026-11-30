# VAT Engine SDK for JavaScript and TypeScript

Use the Direct SDK for server-side public CORE API calls. Gate A accepted the exact
`@vat-engine/sdk@0.1.0-rc.3` archive. Gate B separately accepted opt-in durable delivery for CORE
committed supplies and corrections using the exact `0.1.0-alpha.2` durable and PostgreSQL adapter
archives. The packages remain unpublished.

The [release preparation](https://github.com/VAT-Engine/sdk-js/blob/main/MD/NPM_RELEASE.md) covers Direct `0.1.0` and the matching durable
`0.1.0-alpha.3` candidates. The qualified archives above remain the installation baseline.

[Installation and configuration](https://github.com/VAT-Engine/sdk-js/blob/main/MD/GUIDE.md) · [CORE method reference](https://github.com/VAT-Engine/sdk-js/blob/main/MD/API_REFERENCE.md) ·
[Business workflows](https://github.com/VAT-Engine/sdk-js/blob/main/MD/WORKFLOWS.md) · [Troubleshooting](https://github.com/VAT-Engine/sdk-js/blob/main/MD/TROUBLESHOOTING.md) ·
[Durable Delivery](https://github.com/VAT-Engine/sdk-js/blob/main/packages/durable/README.md) · [Changelog](CHANGELOG.md)

## Install the qualified archive

From a separate application, install a copy of the qualified archive.

```sh
npm install --ignore-scripts /path/to/vat-engine-sdk-0.1.0-rc.3.tgz
```

See [Gate A evidence](https://github.com/VAT-Engine/sdk-js/blob/main/MD/GATE_A_EVIDENCE.md) for its SHA-256. Repacking this checkout after
documentation edits can change the archive's bytes. Qualify each new archive separately.

## Support matrix

| Capability | Qualified support |
| --- | --- |
| Runtime | Server-side Node.js 22.13+ on the 22.x line, Node.js 24.x and Node.js 26.x |
| Module loading | Named ESM imports and synchronous `require()` through the root entry |
| TypeScript | Bundled declarations verified with TypeScript 5.9.3 in `NodeNext` |
| API | 55 operations in the pinned public CORE contract |
| Strict context | Opt-in strict context with qualified local and scoped hosted CORE evidence. |

## Quickstart

Anonymous health checks need no key. For an authenticated read, supply a read-only key from server-side secret storage. A sandbox key selects sandbox data on its issuing deployment. The base URL selects the deployment.

```js
import { createVatClient } from "@vat-engine/sdk";

const client = createVatClient();
const health = await client.system.health({ deadlineMs: 5000 });

const apiKey = process.env.VAT_ENGINE_API_KEY;
if (!apiKey) throw new Error("Assign a server-side VAT Engine read-only key");
const authenticated = createVatClient({ apiKey });
const { data, metadata } = await authenticated.transactions.list({ query: { limit: 10 } });
```

Keep secret keys in a trusted server process. Share the HTTP status and stable SDK error kind when reporting an issue. [Security policy](https://github.com/VAT-Engine/sdk-js/blob/main/SECURITY.md)

## Financial precision

The package exposes `toInt64(value)`, which returns a `bigint` from a signed 64-bit `bigint` or safe integer `number`. Pass larger inputs as `bigint` literals to retain every digit. Node.js 22.13+, 24.x and 26.x support the same entry point with either `import` or `require()`.

Preserve string amounts and decimal fields as strings when documented. The SDK preserves omitted fields, explicit `null` and `false`. For application JSON that contains a `bigint`, convert it to a decimal string at your application boundary, with a schema that expressly accepts strings. The SDK encodes declared API int64 fields as JSON numbers on the wire. [Precision and correction examples](https://github.com/VAT-Engine/sdk-js/blob/main/MD/WORKFLOWS.md#financial-precision)

## HTTP transport

```js
import { createHttpTransport } from "@vat-engine/sdk";

const transport = createHttpTransport();
const health = await transport.request("GET /health");
```

The transport accepts exact method and path templates from the pinned CORE contract. It defaults to `https://api.vat-engine.app` and accepts an explicitly configured HTTPS deployment, including a base path. For local HTTP tests, pass `allowInsecureLoopback: true` and use `127.0.0.1` or `[::1]`. Use server-side configuration for `apiKey`. It is attached only to operations that declare API-key authentication. The low-level transport invokes Fetch once per SDK call and blocks HTTP redirects.

`timeoutMs` covers the Fetch invocation through the response body. `deadlineMs` covers the whole call, including request preparation. Both default to 30 seconds, and a request may pass an `AbortSignal`. Set `maxResponseBytes` as a constructor option on `createVatClient()` or `createHttpTransport()`. The limit applies after HTTP decompression and accepts positive integer byte counts up to 128 MiB. The default is 16 MiB.

`VatTransportError` exposes a stable `kind` and the received HTTP status when available. Call `getServerError()` or `getResponseMetadata()` when the application needs the server-provided fields. These fields may contain sensitive information. The error message, stack, inspection and JSON serialization omit them. An injected Fetch implementation must honor manual redirects and maintain TLS verification.

## Context protection and retries

Use `createVatClient()` for the context-aware client. `getAuthContext()` explicitly reads the authenticated context. Ordinary mode leaves scope, environment and assertion decisions to the API. A valid key for an unintended account can still authorize writes in ordinary mode.

To opt in to strict context protection, supply `strictContext: { baseUrl, contextId, environment }` from independent, trusted enrollment. The binding includes the exact deployment base path. Supply the candidate API key separately. The SDK checks the candidate with the context endpoint before each protected dispatch, compares its context, environment and scope, then supplies `X-VAT-Expected-Context` automatically. Leave that header out of call options in strict mode. A failed preflight sends zero business requests. The separate assertion is evaluated by the API when it receives a request. The accepted Gate A evidence records SDK-side zero dispatch and backend-side zero business effects independently for the tested CORE scenarios.

`rotateApiKey()` selects a candidate for subsequent calls. Strict mode verifies that candidate before protected use. In-flight calls keep their original key, destination, semantic headers and exact body bytes. `revokeApiKey()` cancels active local use of current and previous keys and clears the current key. Server-side revocation is a separate action.

The client makes up to three attempts within one overall deadline. It retries only reviewed read operations and conditionally replayable writes on network failures, attempt timeouts, or HTTP 408, 429, 502, 503 and 504. Backoff uses exponential jitter with a 100 ms initial ceiling and 2 s cap by default. A valid `Retry-After` is honored when it fits the remaining deadline and any applicable replay window. A mutation cannot start a retry more than 30 seconds into the invocation. This client limit is independent of the API's retention policy. Pass `retry: false` for a single business attempt.

- VAT calculation replay requires an explicit transaction date and valid idempotency key. The original source attribution, including omission, and exact request body stay fixed.
- Supply replay requires fixed identity, revision and original-sale binding for corrections. Both supplier establishment and dispatch must be explicit so Source Profile defaults cannot change an uncommitted submission on replay.
- Registration, claim and other mutations have a single automatic attempt. Review the original request if `UnknownOutcomeError` is returned. The previous attempt may have been processed.

The circuit breaker opens after five failed logical calls by default. After a 30-second cooldown it admits one recovery call at a time. Breaker state is isolated to the client destination and credential generation. Rate limits and business errors do not count as infrastructure failures.

## CORE methods

```js
import { createVatClient } from "@vat-engine/sdk";

const client = createVatClient();
const { data, metadata } = await client.system.health();
```

Call options use the declared `path`, `query`, `headers` and `body` groups. TypeScript consumers can import `ApiInput<"module.method">` and `ApiResult<"module.method">`. Each result retains HTTP metadata. Use its `kind` to distinguish structured JSON from raw bytes on operations that offer both. [Complete CORE method reference](https://github.com/VAT-Engine/sdk-js/blob/main/MD/API_REFERENCE.md)

`information.previewVat` requests an informational preview. `vat.calculateAndPersist` persists a calculation through the API. `supplies.commit` submits committed supply evidence, and the filing methods distinguish preparation, locking and recording a filed period. Supply references are trimmed using backend-compatible whitespace rules and checked against the 160-byte UTF-8 limit. A correction requires an event reference and an original sale UUID.

Call `auth.startAgentRegistration` and `auth.claimAgentApiKey` explicitly. Treat registration tokens and claimed keys as sensitive data. Claiming a key leaves credential rotation under caller control.

Each high-level SDK attempt invokes Fetch once. During read-only operations, native Fetch can recover from a misdirected request (HTTP 421) by dispatching the same captured request on a new connection. This can happen with `retry: false`. The SDK attempt count excludes connection recovery and strict context preflights. Native mutations and credential claims use a one-shot body for each permitted attempt, including writes with an empty body, to prevent that recovery from replaying them. Injected Fetch adapters are trusted to preserve these dispatch semantics. [Fetch connection recovery](https://fetch.spec.whatwg.org/#http-network-or-cache-fetch)

## Cursor pagination

```js
const client = createVatClient({ apiKey: process.env.VAT_ENGINE_API_KEY });
const controller = new AbortController();

for await (const transaction of client.transactions.iterate({
  query: { country: "DE", limit: 100 },
  signal: controller.signal,
})) {
  await processTransaction(transaction);
}
```

Use `transactions.pages`, `supplies.pages` or `customerVat.eventPages` for typed pages with response metadata. Use `transactions.iterate`, `supplies.iterate` or `customerVat.iterateEvents` for individual records. The direct list methods still accept manual cursors. To resume explicitly, pass a valid `query.cursor` from the same account and filters. Cursors are server-issued and some become invalid when the issuing API process changes.

An iterator captures the initial filters, destination and credential generation at creation and starts its network work on demand. In ordinary mode it reads the starting context from the API and includes that assertion on every page. Strict mode uses the trusted binding and verifies it before each page. Key rotation or revocation stops the iterator with `pagination_context_changed`, including while a page is in flight or records are buffered. Start a fresh scan explicitly after a credential change.

For transactions, an omitted or null `next_cursor` ends the scan. Supplies require null and customer VAT events require omission. Empty pages with a valid continuation still advance. An invalid or repeated cursor raises `invalid_cursor`. `maxPages` bounds cursor history and defaults to 10,000. Continuing past the limit raises `pagination_limit`. `deadlineMs` applies to each context or page request. Pass a signal such as `AbortSignal.timeout(60_000)` to bound the entire scan. Breaking early closes the iterator without fetching another page.

## Export downloads

Use your server-side `apiKey` to configure a client for downloads.

```ts
import { createVatClient, prepareDownload } from "@vat-engine/sdk";

const exportClient = createVatClient({ apiKey, maxResponseBytes: 8 * 1024 * 1024 });
const csv = await exportClient.transactions.export({
  query: { from: "2026-01-01", to: "2026-01-31" },
  deadlineMs: 30_000,
});
const csvData: Uint8Array = csv.data;
const { bytes, filename, sha256Hex } = await prepareDownload(csv);
// Send or store the bytes in an application-controlled destination.
```

Binary and CSV responses expose `kind: "bytes"` and `data: Uint8Array`. Pass the original SDK response to `prepareDownload()` to obtain the prepared download's `bytes`, including the original bytes of structured JSON exports. The helper returns a SHA-256 digest and byte size for every download. Treat the filename as a suggestion and choose the local destination yourself. To verify an immutable locked artifact, use the digest and size from the matching export record.

```js
const response = await client.reports.downloadLockedUnionOssExport({ path: { exportID: record.id } });
const artifact = await prepareDownload(response, {
  expectedSha256Hex: record.sha256_hex,
  expectedByteLength: record.byte_size,
});
```

An integrity mismatch raises `integrity_mismatch`. The SDK returns a sanitized basename suggestion and falls back to a media-appropriate name for unsafe input. Choose the output directory and collision policy in the application. The helper performs no file writes. It works with the HTTP body limit and holds a bounded byte snapshot in memory. [Content-Disposition filename guidance](https://www.rfc-editor.org/rfc/rfc6266#section-4.3)

## Diagnostics

Configure the optional `onDiagnostic(event)` observer to record SDK attempts, preflights, retries, outcomes and circuit transitions. Events contain the operation template and fixed metadata such as attempt count, status or error kind. The observer receives no keys, URLs, context identifiers, header values, cursor values or payloads. The SDK emits diagnostics only when configured. Use `getResponseMetadata()` explicitly when investigating a request and handle those values as potentially sensitive.

The `circuit_transition` event reports `from` and `to` when a call opens a circuit, starts a recovery probe, or closes or reopens the circuit after a probe. A request rejected by an already open circuit produces the usual `circuit_open` failure. Anonymous calls and each credential generation have independent circuits. The operation is the contract template for the call that caused the transition. The event carries no credential or circuit identifier.

## Upgrade

Review the changelog and the pinned contract for each candidate version. Install the new tarball in a clean test project and exercise the integration on your supported Node versions. Keep the previous qualified tarball and consumer lockfile to roll back. Reconcile any `UnknownOutcomeError` against the original invocation before attempting another write. [Changelog](CHANGELOG.md)

## Build and verify

Use npm 11.20.0 with a supported Node.js version and the public checkout. The local tests use OpenSSL to generate an ephemeral certificate for TLS rejection testing.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run check:generated
npm run lint
npm test
npm run check:pack
```

`npm run generate` rebuilds the TypeScript models, numeric conversion metadata, CORE method reference and its TypeScript examples from the pinned public OpenAPI. The pack check compares a clean compilation, verifies the archive allowlist and tests JavaScript and TypeScript consumers against a local tarball.
