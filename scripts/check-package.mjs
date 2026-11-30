import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { log } from "node:console";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const expected = [
  "CHANGELOG.md", "LICENSE", "README.md", "dist/index.d.ts", "dist/index.js", "dist/int64.d.ts", "dist/int64.js", "package.json",
  "dist/exact-json.js", "dist/wire-schema.d.ts", "dist/generated/wire.js",
  "dist/http-transport.js", "dist/http-transport.d.ts", "dist/http-request.js", "dist/http-request.d.ts",
  "dist/http-response.js", "dist/http-response.d.ts", "dist/http-error.js", "dist/http-error.d.ts",
  "dist/vat-client.js", "dist/vat-client.d.ts", "dist/resilience.js", "dist/resilience.d.ts",
  "dist/core-api.js", "dist/core-api.d.ts", "dist/api-types.d.ts", "dist/generated/api-modules.js",
  "dist/generated/api-modules.d.ts", "dist/generated/operations.d.ts", "dist/supply-references.js",
  "dist/digest.js", "dist/downloads.js", "dist/downloads.d.ts", "dist/pagination.js", "dist/pagination.d.ts",
].sort();
const tsc = join(root, "node_modules/typescript/bin/tsc");
const npm = process.env.npm_execpath;
assert(npm, "Run this check using npm run check:pack");
if (manifest.private !== true) assert.equal(manifest.publishConfig?.access, "public");
assert.equal(Object.keys(manifest.dependencies ?? {}).length, 0);
assert.deepEqual(Object.keys(manifest.exports), ["."]);

const temp = mkdtempSync(join(tmpdir(), "vat-engine-pack-"));
const staging = join(temp, "package");
const jsConsumer = join(temp, "javascript-consumer");
const tsConsumer = join(temp, "typescript-consumer");
const capture = (file, args, cwd) => execFileSync(file, args, { cwd, encoding: "utf8" });
const runNpm = (args, cwd) => capture(process.execPath, [npm, ...args], cwd);

function compareBuild(actual, freshlyBuilt) {
  const files = readdirSync(actual, { recursive: true }).sort();
  assert.deepEqual(files, readdirSync(freshlyBuilt, { recursive: true }).sort());
  for (const path of files.filter((entry) => entry.endsWith(".js") || entry.endsWith(".d.ts"))) {
    assert.deepEqual(readFileSync(join(actual, path)), readFileSync(join(freshlyBuilt, path)), path);
  }
}

function checkPack(result) {
  const [item] = JSON.parse(result);
  assert.deepEqual(item.files.map(({ path }) => path).sort(), expected);
  return item.filename;
}

try {
  mkdirSync(staging);
  const cleanBuild = join(temp, "clean-build");
  capture(process.execPath, [tsc, "-p", "tsconfig.json", "--outDir", cleanBuild], root);
  compareBuild(join(root, "dist"), cleanBuild);

  checkPack(runNpm(["pack", "--ignore-scripts", "--dry-run", "--json"], root));
  for (const path of ["package.json", "CHANGELOG.md", "LICENSE", "README.md", ".npmignore", ".gitignore", "dist", "contract", "MD", "scripts"]) {
    cpSync(join(root, path), join(staging, path), { recursive: true });
  }
  for (const canary of [
    "AGENTS.md", "AGENTS.override.md", ".codex/config.toml", ".codex/memories/MEMORY.md",
    ".agents/config.toml", ".mcp.json", ".vscode/settings.json", ".npmrc", ".env", "dist/AGENTS.md",
  ]) {
    const path = join(staging, canary);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "# Synthetic packaging canary\n");
  }

  checkPack(runNpm(["pack", "--ignore-scripts", "--dry-run", "--json"], staging));
  const tarball = process.argv[2] ? resolve(process.argv[2]) :
    join(staging, checkPack(runNpm(["pack", "--ignore-scripts", "--json"], staging)));
  const tarFiles = capture("tar", ["-tzf", tarball], staging).trim().split(/\r?\n/);
  assert.deepEqual(tarFiles.sort(), expected.map((path) => `package/${path}`).sort());

  for (const consumer of [jsConsumer, tsConsumer]) {
    mkdirSync(consumer);
    writeFileSync(join(consumer, "package.json"), '{"name":"sdk-archive-consumer","private":true}\n');
    runNpm(["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", tarball], consumer);
  }
  writeFileSync(join(jsConsumer, "esm.mjs"), `
import assert from "node:assert/strict";
import { createHttpTransport, createVatClient, toInt64 } from "@vat-engine/sdk";
assert.equal(toInt64(9223372036854775807n), 9223372036854775807n);
assert.throws(() => toInt64(9007199254740992), RangeError);
const client = createHttpTransport({
  fetch: async (url, init) => {
    assert.equal(url, "https://api.vat-engine.app/health");
    assert.equal(init.redirect, "manual");
    return new Response('{"status":"ok"}', { headers: { "Content-Type": "application/json" } });
  },
});
const response = await client.request("GET /health");
assert.equal(response.kind, "json");
assert.equal(response.data.status, "ok");
const contextId = "ctx_" + "a".repeat(64);
const resilient = createVatClient({
  apiKey: "fixture-only-key",
  strictContext: { baseUrl: "https://api.vat-engine.app", contextId, environment: "sandbox" },
  fetch: async (url, init) => {
    assert.equal(url, "https://api.vat-engine.app/v1/auth/context");
    assert.equal(init.headers.get("X-VAT-Expected-Context"), contextId);
    return new Response(JSON.stringify({ context_id: contextId, environment: "sandbox", scopes: ["full"] }), {
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-VAT-Environment": "sandbox" },
    });
  },
});
assert.equal((await resilient.auth.getContext()).data.context_id, contextId);
let dispatched = 0;
const paged = createVatClient({
  apiKey: "fixture-only-key",
  fetch: async (url, init) => {
    dispatched++;
    assert.equal(init.headers.get("X-API-Key"), "fixture-only-key");
    if (url.endsWith("/v1/auth/context")) {
      return new Response(JSON.stringify({ context_id: contextId, environment: "sandbox", scopes: ["full"] }), {
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-VAT-Environment": "sandbox" },
      });
    }
    assert.equal(url, "https://api.vat-engine.app/v1/transactions?limit=1");
    assert.equal(init.headers.get("X-VAT-Expected-Context"), contextId);
    return new Response('{"transactions":[],"next_cursor":null}', { headers: { "Content-Type": "application/json" } });
  },
});
const pages = paged.transactions.pages({ query: { limit: 1 } });
assert.equal(dispatched, 0);
assert.equal((await pages.next()).value.data.next_cursor, null);
assert.equal((await pages.next()).done, true);
assert.equal(dispatched, 2);
`);
  writeFileSync(join(jsConsumer, "cjs.cjs"), `
const assert = require("node:assert/strict");
const sdk = require("@vat-engine/sdk");
assert.equal(sdk.toInt64(42), 42n);
assert.throws(() => require("@vat-engine/sdk/dist/exact-json.js"), { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" });
async function check() {
  const esm = await import("@vat-engine/sdk");
  assert.equal(sdk.toInt64, esm.toInt64);
  assert.equal(sdk.createHttpTransport, esm.createHttpTransport);
  assert.equal(sdk.createVatClient, esm.createVatClient);
  assert.equal(sdk.UnknownOutcomeError, esm.UnknownOutcomeError);
  assert.equal(sdk.prepareDownload, esm.prepareDownload);
  const health = await sdk.createVatClient({
    fetch: async () => new Response('{"status":"ok"}', { headers: { "Content-Type": "application/json" } }),
  }).system.health();
  assert.equal(health.data.status, "ok");
  const client = sdk.createHttpTransport({ fetch: async () => new Response("fixture", { status: 503 }) });
  await assert.rejects(client.request("GET /health"), {
    name: "VatTransportError", kind: "server", status: 503,
  });
  const csv = await sdk.createVatClient({
    apiKey: "fixture-only-key",
    fetch: async () => new Response("abc", {
      headers: { "Content-Type": "text/csv", "Content-Disposition": "attachment; filename=report.csv" },
    }),
  }).transactions.export({ query: { from: "2026-01-01", to: "2026-01-31" } });
  const file = await sdk.prepareDownload(csv, {
    expectedByteLength: 3, expectedSha256Hex: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  });
  assert.equal(file.filename, "report.csv");
  assert.deepEqual([...file.bytes], [97, 98, 99]);
  assert.throws(() => require("@vat-engine/sdk/dist/downloads.js"), { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" });
}
check().catch((error) => {
  process.exitCode = 1;
  console.error(error);
});
`);
  writeFileSync(join(tsConsumer, "esm.mts"), `
import { createHttpTransport, createVatClient, toInt64, type ApiInput, type ApiResult, type ClientDiagnostic, type PaginationOptions,
  type HttpTransportResponse, type Int64Input } from "@vat-engine/sdk";
const value: Int64Input = 9223372036854775807n;
const bigint: bigint = toInt64(value);
const response: Promise<HttpTransportResponse> = createHttpTransport().request("GET /health");
const input: ApiInput<"vat.calculateAndPersist"> = {
  body: { country: "DE", currency: "EUR", tax_class_id: "standard", gross_amount_minor: 99n, price_includes_vat: false },
};
const result: Promise<ApiResult<"vat.calculateAndPersist">> = createVatClient().vat.calculateAndPersist(input);
const options: PaginationOptions<"transactions.list"> = { query: { country: "DE", limit: 10 }, maxPages: 50 };
function onDiagnostic(event: ClientDiagnostic) {
  if (event.phase === "circuit_transition" && event.to === "half-open") {
    const previous: "open" = event.from;
  }
}
const client = createVatClient({ onDiagnostic });
for await (const page of client.transactions.pages(options)) {
  const cursor: string | null | undefined = page.data.next_cursor;
  const status: 200 = page.metadata.status;
}
for await (const item of client.transactions.iterate(options)) {
  const gross: bigint = item.gross_amount_minor;
  // @ts-expect-error Contract amounts on transaction items are exact bigint values.
  const imprecise: number = item.gross_amount_minor;
}
`);
  writeFileSync(join(tsConsumer, "cjs.cts"), `
import sdk = require("@vat-engine/sdk");
const value: sdk.Int64Input = 42;
const bigint: bigint = sdk.toInt64(value);
const params: sdk.HttpRequestOptions = { query: { limit: 1 } };
const response: Promise<sdk.HttpTransportResponse> = sdk.createHttpTransport().request("GET /v1/transactions", params);
const context: Promise<sdk.AuthContext> = sdk.createVatClient({ retry: false }).getAuthContext();
const download: Promise<sdk.ApiResult<"transactions.export">> = sdk.createVatClient().transactions.export({
  query: { from: "2026-01-01", to: "2026-01-31" },
});
async function verifyDownload(client: sdk.VatClient) {
  const prepared: sdk.PreparedDownload = await sdk.prepareDownload(await download);
  const bytes: Uint8Array = prepared.bytes;
  const supplies: AsyncIterable<sdk.ApiResult<"supplies.list">> = client.supplies.pages();
  const events: AsyncIterable<sdk.ApiResult<"customerVat.listEvents">["data"]["events"][number]> =
    client.customerVat.iterateEvents();
  // @ts-expect-error Health is outside the documented download operations.
  await sdk.prepareDownload(await client.system.health());
}
`);
  for (const entry of ["esm.mjs", "cjs.cjs"]) capture(process.execPath, [entry], jsConsumer);
  capture(process.execPath, [
    tsc, "--strict", "--module", "NodeNext", "--target", "ES2022", "--noEmit", "esm.mts", "cjs.cts",
  ], tsConsumer);
  log(`Reproducible build, ${expected.length} allowlisted package files and ESM/CJS/TypeScript consumers verified on Node ${process.versions.node}`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
