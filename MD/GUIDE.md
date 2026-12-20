# Install and configure the JavaScript SDK

Use the SDK from a trusted Node.js server. The Direct package covers the 55 operations in the
pinned CORE API, from rate lookup through committed supplies and reporting. Add Durable Delivery
when an application needs persistent, recoverable delivery of committed sales and corrections.
Direct calls keep their independent, zero-runtime-dependency installation.

## Install the Direct SDK from npm

Use [`@vat-engine/sdk@0.1.0`](https://www.npmjs.com/package/@vat-engine/sdk/v/0.1.0) for server-side CORE calls.

```sh
npm install @vat-engine/sdk@0.1.0
```

## Install qualified archives

| Package | Qualified local archive | Use |
| --- | --- | --- |
| `@vat-engine/sdk` | `vat-engine-sdk-0.1.0-rc.3.tgz` | Direct CORE API calls |
| `@vat-engine/durable` | `vat-engine-durable-0.1.0-alpha.2.tgz` | Enqueue, worker and adapter interfaces |
| `@vat-engine/durable-postgres` | `vat-engine-durable-postgres-0.1.0-alpha.2.tgz` | Application-owned PostgreSQL 18 storage |

The optional durable packages remain unpublished. Use copies of the qualified archives and verify their SHA-256
before installation. See the [Direct evidence](GATE_A_EVIDENCE.md) and [durable evidence](GATE_B_QUALIFICATION.md)
for the accepted identities.

```sh
npm install --ignore-scripts ./vat-engine-sdk-0.1.0-rc.3.tgz
npm install --ignore-scripts ./vat-engine-durable-0.1.0-alpha.2.tgz ./vat-engine-durable-postgres-0.1.0-alpha.2.tgz
```

Install the durable packages together when you need that workflow. The PostgreSQL adapter accepts
an application-provided pool. The app supplies its own database driver. Use Node.js 22.13+ on the
22.x line, 24.x, or 26.x and npm 11. The packages use synchronous ESM entry points. Direct package
declarations were verified with TypeScript 5.9.3 and `NodeNext`.

```js
// health.mjs
import { createVatClient } from "@vat-engine/sdk";

const { metadata } = await createVatClient().system.health({ deadlineMs: 5_000 });
console.log(metadata.status);
```

```js
// health.cjs
const { createVatClient } = require("@vat-engine/sdk");

createVatClient().system.health({ deadlineMs: 5_000 }).then(({ metadata }) => {
  console.log(metadata.status);
}).catch(() => {
  process.exitCode = 1;
});
```

This makes an anonymous request to the default API. For TypeScript, use `ApiInput<"vat.getRate">`,
`ApiResult<"vat.getRate">` and `VatClient` from the same root entry.

## Choose a deployment and credential

Use the default `https://api.vat-engine.app` or supply the exact HTTPS `baseUrl` from your trusted
deployment configuration, including any path prefix. Local HTTP is available only with
`allowInsecureLoopback: true` and an explicit loopback address. Keep transport redirects blocked
and maintain certificate verification when using a custom Fetch implementation.

Create scoped keys through the account's [API-key management guide](https://vat-engine.app/docs/guides/authentication).
The documented scopes are `full`, `read-only`, `calculate-only` and `classification-resolve`.
Use the least scope accepted by the operation. The [CORE reference](API_REFERENCE.md) shows each
method's scopes and environments. The selected key controls the data environment within its
deployment. A binding value of `production` represents operational data, including operational
accounts on a test deployment. Sandbox data stays separate.

Keep API keys and claim tokens in secret storage and inject them only into a trusted server
process. Never put keys in browser code, URL parameters or diagnostic events.

## Configure response limits and call controls

Set `maxResponseBytes` as a constructor option on `createVatClient()` or `createHttpTransport()`.
The limit applies after HTTP decompression and accepts positive integer byte counts up to
128 MiB. The default is 16 MiB. Individual calls accept `signal`, `timeoutMs` and `deadlineMs`.
Configure `retry` on `createVatClient()`.

Binary and CSV responses expose `kind: "bytes"` and `data: Uint8Array`.
Pass the original attachment response to `prepareDownload()` to get the prepared download's
`bytes`. See the [bounded CSV example](../README.md#export-downloads).

## Establish strict context protection

Enroll the exact deployment URL, opaque context ID and environment through an independently
authorized account workflow. Compare with a trusted operator record under your application's
account access controls. `getAuthContext()` can verify a candidate key against that record.
A context returned by the candidate key itself cannot establish the independent trust anchor.

```ts
import { createVatClient } from "@vat-engine/sdk";
import type { TrustedContextBinding } from "@vat-engine/sdk";

export function strictClient(binding: TrustedContextBinding, apiKey: string) {
  return createVatClient({ baseUrl: binding.baseUrl, strictContext: binding, apiKey });
}
```

The SDK rejects mismatched account, environment, denied scope or unverified context before
business dispatch. It supplies `X-VAT-Expected-Context` automatically for protected requests.
Leave that header out of call options in strict mode. The API independently checks the assertion
for supported operations. Without strict mode, an otherwise valid key for an unintended account can still
authorize an operation in that account. Prefer a separate client per bound tenant.

Call `rotateApiKey(replacement)` to select a candidate for future invocations. Strict verification
precedes the next protected use. Active calls keep their original snapshot. A live paginator
stops when the credential generation changes. `revokeApiKey()` clears local use and cancels
active local requests. Revoke a key server-side separately through the account controls.

## Register and claim a sandbox agent key

Call [auth.startAgentRegistration](API_REFERENCE.md#authstartagentregistration) for the intended
account and request type. Wait for the required approval through the authorized workflow. Call
[auth.claimAgentApiKey](API_REFERENCE.md#authclaimagentapikey) with the approved claim token.
Protect the returned key and make a separate, explicit decision to configure it on a client.
The SDK does not poll for approval, claim or rotate automatically. Reconcile any unknown
outcome before repeating a registration or claim.

## Next steps

- [CORE reference](API_REFERENCE.md)
- [Financial precision and business workflows](WORKFLOWS.md)
- [Deadlines, retries, cursors, downloads and diagnostics](../README.md#context-protection-and-retries)
- [Durable delivery](../packages/durable/README.md) and [PostgreSQL adapter](../packages/durable-postgres/README.md)
- [Errors and troubleshooting](TROUBLESHOOTING.md)
