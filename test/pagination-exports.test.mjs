import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { test } from "node:test";
import { URL } from "node:url";
import { createVatClient, prepareDownload } from "../dist/index.js";

const { AbortController, Promise: NativePromise } = globalThis;
const root = new URL("../contract/", import.meta.url);
const { cases } = JSON.parse(readFileSync(new URL("fixtures/cases.json", root), "utf8"));
const fixture = (id) => cases.find((entry) => entry.id === id).exchanges;
const contextId = "ctx_" + "a".repeat(64);
const key = "fixture-only-original-key";
const contextPath = "/v1/auth/context";
const transactionPath = "/v1/transactions";
const eventPath = "/v1/information/customer-vat/events";
const supplyPath = "/v1/supplies";
const assertion = "x-vat-expected-context";
const json = { "Content-Type": "application/json", "X-VAT-Environment": "sandbox", "Cache-Control": "no-store" };
const context = JSON.stringify({ context_id: contextId, environment: "sandbox", scopes: ["full"] });

function send(res, body, headers = {}, status = 200) {
  res.writeHead(status, { ...json, ...headers });
  res.end(body);
}

async function local(t, handler) {
  const calls = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const call = { path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers };
    calls.push(call);
    if (call.path === contextPath) send(res, context);
    else handler(call, res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new NativePromise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const config = { baseUrl: "http://127.0.0.1:" + server.address().port, allowInsecureLoopback: true, apiKey: key, retry: false };
  return { config, calls };
}

test("transaction page iteration is lazy and preserves raw cursors, filters, assertion and metadata", async (t) => {
  const exchanges = fixture("transaction-cursor-null");
  const { config, calls } = await local(t, (call, res) => {
    const exchange = exchanges.find(({ request }) => request.query.cursor === call.query.cursor);
    assert(exchange);
    assert.equal(call.path, transactionPath);
    assert.equal(call.headers[assertion], contextId);
    assert.deepEqual(call.query, Object.fromEntries(Object.entries(exchange.request.query).map(([name, value]) => [name, String(value)])));
    send(res, exchange.response.body, { "X-Request-ID": "fixture-correlation" });
  });
  const client = createVatClient(config);
  const options = { query: { ...exchanges[0].request.query }, headers: { "X-VAT-Expected-Context": contextId }, maxPages: 2 };
  const pages = client.transactions.pages(options);
  options.query.country = "FR";
  options.query.limit = 99;
  options.headers["X-VAT-Expected-Context"] = "ctx_" + "b".repeat(64);
  options.maxPages = 1;
  assert.equal(calls.length, 0);
  const first = await pages.next();
  assert.equal(first.value.metadata.requestId, "fixture-correlation");
  assert.equal(first.value.data.next_cursor, exchanges[1].request.query.cursor);
  first.value.data.next_cursor = "fixture-mutated-result";
  assert.equal(calls.length, 2);
  assert.equal((await pages.next()).value.data.next_cursor, null);
  assert.deepEqual(await pages.next(), { done: true, value: undefined });
  assert.deepEqual(calls.map((call) => call.path), [contextPath, transactionPath, transactionPath]);
  assert(calls.every((call) => call.headers["x-api-key"] === key));
});

test("supply items and customer event pages obey their own termination semantics", async (t) => {
  const initialCursor = "00000000-0000-4000-8000-000000000001";
  const cursor = "00000000-0000-4000-8000-000000000002";
  const eventCursor = "opaque+/= ?&";
  const { config, calls } = await local(t, (call, res) => {
    if (call.path === eventPath) {
      if (call.query.cursor === undefined) return send(res, '{"events":[],"next_cursor":' + JSON.stringify(eventCursor) + '}');
      assert.equal(call.query.cursor, eventCursor);
      return send(res, fixture("customer-events-cursor-omitted")[0].response.body);
    }
    assert.equal(call.path, supplyPath);
    assert.equal(call.query.country, "DE");
    assert.equal(call.headers[assertion], contextId);
    if (call.query.cursor === initialCursor) return send(res, '{"items":[],"next_cursor":' + JSON.stringify(cursor) + '}');
    assert.equal(call.query.cursor, cursor);
    send(res, '{"items":[{"gross_amount_minor":"9223372036854775807"}],"next_cursor":null}');
  });
  const client = createVatClient(config);
  const items = [];
  for await (const item of client.supplies.iterate({ query: { cursor: initialCursor, country: "DE" } })) items.push(item);
  assert.deepEqual(items, [{ gross_amount_minor: "9223372036854775807" }]);
  const events = client.customerVat.eventPages();
  assert.equal((await events.next()).value.data.next_cursor, eventCursor);
  const { value } = await events.next();
  assert.equal(value.data.filing_ready, false);
  assert.equal(Object.hasOwn(value.data, "next_cursor"), false);
  assert.equal((await events.next()).done, true);
  assert.deepEqual(calls.map((call) => call.path), [contextPath, supplyPath, supplyPath, contextPath, eventPath, eventPath]);
});

test("pagination outputs fail closed on bad termination, malformed pages and cursor cycles", async (t) => {
  let body;
  const { config, calls } = await local(t, (_call, res) => send(res, body));
  const client = createVatClient(config);
  body = '{"events":[],"next_cursor":null}';
  await assert.rejects(client.customerVat.iterateEvents().next(), { kind: "invalid_cursor" });
  body = '{"items":[]}';
  await assert.rejects(client.supplies.pages().next(), { kind: "invalid_cursor" });
  body = '{"items":[],"next_cursor":"AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"}';
  await assert.rejects(client.supplies.pages({ query: { cursor: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } }).next(),
    { kind: "invalid_cursor" });
  body = '{"transactions":null}';
  await assert.rejects(client.transactions.pages().next(), { kind: "malformed_response" });
  body = '{"transactions":[],"next_cursor":" " }';
  await assert.rejects(client.transactions.pages().next(), { kind: "invalid_cursor" });
  body = '{"transactions":[]}';
  const omitted = client.transactions.pages();
  assert.equal(Object.hasOwn((await omitted.next()).value.data, "next_cursor"), false);
  assert.equal((await omitted.next()).done, true);
  const before = calls.length;
  await assert.rejects(client.transactions.pages({ query: { cursor: " " } }).next(), { kind: "invalid_cursor" });
  assert.equal(calls.length, before);

  body = '{"transactions":[],"next_cursor":"a"}';
  await assert.rejects(client.transactions.pages({ query: { cursor: "a" } }).next(), { kind: "invalid_cursor" });
  const cycle = client.transactions.pages();
  await cycle.next();
  body = '{"transactions":[],"next_cursor":"b"}';
  await cycle.next();
  body = '{"transactions":[],"next_cursor":"a"}';
  await assert.rejects(cycle.next(), { kind: "invalid_cursor" });
  assert.equal((await cycle.next()).done, true);

  const limited = client.transactions.pages({ maxPages: 1 });
  await limited.next();
  const atLimit = calls.length;
  await assert.rejects(limited.next(), { kind: "pagination_limit" });
  assert.equal(calls.length, atLimit);
});

test("strict pagination preserves its trusted binding across pages and stops if the environment changes", async (t) => {
  const { config, calls } = await local(t, (call, res) => {
    assert.equal(call.headers[assertion], contextId);
    if (!call.query.cursor) return send(res, '{"transactions":[],"next_cursor":"next"}');
    send(res, '{"transactions":[],"next_cursor":null}', { "X-VAT-Environment": "production" });
  });
  const client = createVatClient({ ...config, strictContext: { baseUrl: config.baseUrl, contextId, environment: "sandbox" } });
  const pages = client.transactions.pages();
  await pages.next();
  await assert.rejects(pages.next(), { kind: "context_mismatch" });
  assert.deepEqual(calls.map((call) => call.path), [contextPath, transactionPath, contextPath, transactionPath]);
});

test("ordinary pagination leaves a server context rejection terminal without retries or context rediscovery", async (t) => {
  const { config, calls } = await local(t, (call, res) => {
    assert.equal(call.headers[assertion], contextId);
    if (!call.query.cursor) return send(res, '{"transactions":[],"next_cursor":"next"}');
    send(res, '{"error":"auth_context_mismatch","detail":"Fixture context changed"}', {}, 403);
  });
  const pages = createVatClient({ ...config, retry: { maxAttempts: 3 } }).transactions.pages();
  await pages.next();
  await assert.rejects(pages.next(), (error) => error.kind === "authorization" && error.getServerError().code === "auth_context_mismatch");
  assert.equal((await pages.next()).done, true);
  assert.deepEqual(calls.map((call) => call.path), [contextPath, transactionPath, transactionPath]);
});

test("pagination stops on credential rotation before dispatch, between pages and among buffered items", async (t) => {
  const { config, calls } = await local(t, (_call, res) => send(res, '{"transactions":[{},{}],"next_cursor":"next"}'));
  const client = createVatClient(config);
  const early = client.transactions.pages();
  client.rotateApiKey("fixture-replacement-key");
  await assert.rejects(early.next(), { kind: "pagination_context_changed" });
  assert.equal(calls.length, 0);
  client.rotateApiKey(key);
  const pages = client.transactions.pages();
  const buffered = client.transactions.iterate();
  await pages.next();
  await buffered.next();
  client.rotateApiKey("fixture-replacement-key");
  client.rotateApiKey(key);
  await assert.rejects(pages.next(), { kind: "pagination_context_changed" });
  await assert.rejects(buffered.next(), { kind: "pagination_context_changed" });
  assert.equal(calls.length, 4);
  assert(calls.every((call) => call.headers["x-api-key"] === key));
  const revoked = client.transactions.iterate();
  await revoked.next();
  client.revokeApiKey();
  await assert.rejects(revoked.next(), { kind: "pagination_context_changed" });
});

test("abort, iterator return and rotation cancel in-flight pagination without another request", async (t) => {
  for (const outcome of ["abort", "return", "rotate"]) {
    await t.test(outcome, { timeout: 5000 }, async (t) => {
      const { promise: started, resolve: start } = NativePromise.withResolvers();
      const { promise: closed, resolve: close } = NativePromise.withResolvers();
      const { config, calls } = await local(t, (_call, res) => {
        res.on("close", close);
        res.writeHead(200, json);
        res.write('{"transactions":[');
        start();
      });
      const client = createVatClient(config);
      const controller = new AbortController();
      const pages = client.transactions.pages({ signal: controller.signal });
      const kind = outcome === "rotate" ? "pagination_context_changed" : "aborted";
      const pending = assert.rejects(pages.next(), { kind });
      await started;
      let returned;
      if (outcome === "abort") controller.abort();
      if (outcome === "return") returned = pages.return();
      if (outcome === "rotate") client.rotateApiKey("fixture-replacement-key");
      await pending;
      await returned;
      await closed;
      assert.equal((await pages.next()).done, true);
      assert.equal(calls.length, 2);
    });
  }
});

test("pagination cancellation before the first dispatch and during buffered iteration is respected", async (t) => {
  const { config, calls } = await local(t, (_call, res) => send(res, '{"transactions":[{},{}],"next_cursor":null}'));
  const client = createVatClient(config);
  const before = new AbortController();
  const pages = client.transactions.pages({ signal: before.signal });
  before.abort();
  await assert.rejects(pages.next(), { kind: "aborted" });
  assert.equal(calls.length, 0);
  const later = new AbortController();
  const items = client.transactions.iterate({ signal: later.signal });
  assert.equal((await items.next()).done, false);
  later.abort();
  await assert.rejects(items.next(), { kind: "aborted" });
  assert.equal(calls.length, 2);
});

test("prepared downloads verify pinned CSV and immutable JSON bytes and permit explicit metadata access", async (t) => {
  const locked = fixture("json-archive-bytes")[0].response;
  const csv = fixture("csv-export-bytes")[0].response;
  const payload = (entry) => readFileSync(new URL(entry.bodyFile, root));
  const { config } = await local(t, (call, res) => {
    const selected = call.path === transactionPath + "/export" ? csv : locked;
    send(res, payload(selected), { ...selected.headers, "Content-Type": selected.media, "X-Request-ID": "fixture-download" });
  });
  const client = createVatClient(config);
  const lockedResult = await client.reports.downloadLockedUnionOssExport({ path: { exportID: 1 } });
  const csvResult = await client.transactions.export({ query: fixture("csv-export-bytes")[0].request.query });
  for (const [result, entry, filename] of [[csvResult, csv, "transactions.csv"], [lockedResult, locked, "locked-export.json"]]) {
    const expected = payload(entry);
    assert.equal(result.kind, "bytes");
    const prepared = await prepareDownload(result, { expectedSha256Hex: entry.sha256.toUpperCase(), expectedByteLength: expected.length });
    assert.deepEqual(Buffer.from(prepared.bytes), expected);
    assert.equal(prepared.sha256Hex, entry.sha256);
    assert.equal(prepared.byteLength, expected.length);
    assert.equal(prepared.filename, filename);
    assert.equal(prepared.metadata, result.metadata);
    assert.equal(prepared.metadata.requestId, "fixture-download");
    prepared.bytes.fill(0);
    assert.deepEqual(Buffer.from(result.data), expected);
    result.data.fill(0);
    assert.deepEqual(Buffer.from((await prepareDownload(result)).bytes), expected);
    await assert.rejects(prepareDownload(result, { expectedSha256Hex: "0".repeat(64) }), { kind: "integrity_mismatch" });
    await assert.rejects(prepareDownload(result, { expectedByteLength: expected.length - 1 }), { kind: "integrity_mismatch" });
    await assert.rejects(prepareDownload(result, { expectedSha256Hex: "not-a-digest" }), { kind: "invalid_request" });
  }
});

test("structured JSON exports preserve exact bytes, and downloads stay within the transport byte limit", async (t) => {
  const original = ' { "manifest": {}, "additional": "fixture" }\r\n';
  const { config } = await local(t, (call, res) => {
    if (call.path === "/health") return send(res, '{"status":"ok"}');
    if (call.path === "/v1/transactions/export") return send(res, "€".repeat(100), { "Content-Type": "text/csv" });
    send(res, original, { "Content-Disposition": "attachment; filename=preview.json" });
  });
  const client = createVatClient(config);
  const options = { query: { period: "2026-Q1", format: "json" } };
  const result = await client.reports.exportUnionOssQuarterlySummary(options);
  assert.equal(result.kind, "json");
  result.data.additional = "mutated";
  const digest = createHash("sha256").update(original).digest("hex");
  const download = await prepareDownload(result, { expectedSha256Hex: digest });
  assert.equal(Buffer.from(download.bytes).toString(), original);
  assert.equal(download.filename, "preview.json");
  await assert.rejects(prepareDownload(await client.system.health()), { kind: "invalid_request" });
  const bounded = createVatClient({ ...config, maxResponseBytes: 20 });
  await assert.rejects(bounded.reports.exportUnionOssQuarterlySummary(options), { kind: "response_too_large" });
  await assert.rejects(bounded.transactions.export({ query: fixture("csv-export-bytes")[0].request.query }), { kind: "response_too_large" });
});

test("prepared filenames accept safe UTF-8 and reject path syntax, reserved names, duplicate parameters and bad suffixes", async (t) => {
  let disposition;
  const { config } = await local(t, (_call, res) => send(res, "a,b\r\n", {
    "Content-Type": "text/csv", "Content-Disposition": disposition,
  }));
  const client = createVatClient(config);
  const options = { query: fixture("csv-export-bytes")[0].request.query };
  disposition = "attachment; filename=plain.csv; filename*=UTF-8''Rapport%20%C3%A9.csv";
  assert.equal((await prepareDownload(await client.transactions.export(options))).filename, "Rapport é.csv");
  for (const input of [
    'filename="../private.csv"', 'filename="dir\\private.csv"', "filename*=UTF-8''..%2Fsecret.csv",
    "filename=CON.csv", "filename=report.exe", "filename=first.csv; filename=second.csv",
    "filename*=UTF-8''report%E2%80%AE.csv", "filename=" + "a".repeat(129) + ".csv",
  ]) {
    disposition = "attachment; " + input;
    assert.equal((await prepareDownload(await client.transactions.export(options))).filename, "vat-engine-export.csv");
  }
});

test("native read recovery can dispatch twice in one SDK attempt without leaking diagnostics", async (t) => {
  let requests = 0;
  const { config, calls } = await local(t, (call, res) => {
    if (call.path === "/health") {
      requests++;
      return send(res, '{"status":"ok"}', { "X-Request-ID": "raw-id-fixture" }, requests === 1 ? 421 : 200);
    }
    assert.equal(call.headers["x-api-key"], key);
    send(res, '{"error":"fixture_error","detail":"private-error-fixture"}', { "X-Request-ID": "raw-id-fixture" }, 403);
  });
  const diagnostics = [];
  const client = createVatClient({ ...config, onDiagnostic: async (event) => {
    assert(Object.isFrozen(event));
    diagnostics.push(event);
    throw new Error("observer failure");
  } });
  assert.equal((await client.system.health()).data.status, "ok");
  assert.equal(calls.length, 2);
  assert.deepEqual(diagnostics, [
    { phase: "attempt", operation: "GET /health", attempt: 1 },
    { phase: "complete", operation: "GET /health", status: 200 },
  ]);
  await assert.rejects(client.transactions.list({ query: { cursor: "sensitive-cursor-fixture" } }), { kind: "authorization" });
  assert.deepEqual(diagnostics.at(-1), { phase: "failure", operation: "GET /v1/transactions", kind: "authorization", status: 403 });
  const output = JSON.stringify(diagnostics);
  for (const secret of [key, "sensitive-cursor-fixture", "raw-id-fixture", "private-error-fixture", config.baseUrl]) {
    assert(!output.includes(secret));
  }
});
