import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import process from "node:process";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { URL } from "node:url";
import { createVatClient } from "../dist/index.js";

const { performance } = globalThis;
const useWallClock = process.env.VAT_SDK_WALL_CLOCK_OUTAGE === "1";
const cooldownMs = 30_000;
const read = "GET /v1/transactions";

async function loopback(t, handle) {
  const server = createServer(handle);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return { baseUrl: "http://127.0.0.1:" + server.address().port, allowInsecureLoopback: true };
}

for (const duration of [120_000, 240_000]) {
  test(`Gate A ${duration / 1000}s outage bounds concurrent probes, then recovers`,
    { timeout: useWallClock ? duration + 20_000 : 15_000 }, async (t) => {
      let now = 0;
      if (!useWallClock) t.mock.method(performance, "now", () => now);
      let requests = 0;
      let recovered = false;
      const config = await loopback(t, (req, res) => {
        assert.equal(req.method, "GET");
        assert.equal(req.url, "/v1/transactions");
        assert.equal(req.headers["x-api-key"], "fixture-gate-a-test-key");
        requests++;
        res.writeHead(recovered ? 200 : 503, { "Content-Type": "application/json" });
        res.end(recovered ? '{"transactions":[],"next_cursor":null}' : '{"error":"fixture_outage","detail":"Synthetic outage"}');
      });
      const transitions = [];
      const client = createVatClient({
        ...config, apiKey: "fixture-gate-a-test-key", circuit: { failureThreshold: 1, cooldownMs },
        retry: { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 2 }, deadlineMs: 2000,
        onDiagnostic(event) {
          if (event.phase === "circuit_transition") transitions.push([event.from, event.to]);
        },
      });
      const burst = () => Promise.allSettled(Array.from({ length: 32 }, () => client.request(read)));
      const outcomes = (results) => results.map((item) => item.status === "fulfilled" ? "successful" : item.reason.kind);
      const rejected = Array(32).fill("circuit_open");

      await assert.rejects(client.request(read), { kind: "server", status: 503 });
      assert.equal(requests, 3);
      const started = performance.now();
      assert.deepEqual(outcomes(await burst()), rejected);
      const rounds = duration / cooldownMs;
      for (let round = 1; round <= rounds; round++) {
        if (useWallClock) await delay(cooldownMs + 100);
        else now += cooldownMs;
        recovered = round === rounds;
        const expected = [recovered ? "successful" : "server", ...rejected.slice(1)];
        assert.deepEqual(outcomes(await burst()), expected);
        assert.equal(requests, 3 + round);
        if (!recovered) assert.deepEqual(outcomes(await burst()), rejected);
      }

      assert(performance.now() - started >= duration);
      assert.equal((await client.transactions.list()).kind, "json");
      assert.equal(requests, 4 + rounds);
      assert.deepEqual(transitions, [
        ["closed", "open"],
        ...Array.from({ length: rounds - 1 }, () => [["open", "half-open"], ["half-open", "open"]]).flat(),
        ["open", "half-open"],
        ["half-open", "closed"],
      ]);
    });
}

test("Gate A response stall consumes the original deadline and sends no late retry", { timeout: 8000 }, async (t) => {
  let requests = 0;
  const { promise: connectionClosed, resolve: closed } = Promise.withResolvers();
  const config = await loopback(t, (_req, res) => {
    requests++;
    res.once("close", closed);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.write('{"transactions":[');
  });
  const client = createVatClient({
    ...config, apiKey: "fixture-gate-a-test-key", deadlineMs: 350, timeoutMs: 4000,
    retry: { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 2 },
  });
  const started = performance.now();
  await assert.rejects(client.request(read), { kind: "deadline" });
  assert(performance.now() - started < 2500);
  await connectionClosed;
  assert.equal(requests, 1);
});

test("Gate A cold start bounds 32 concurrent calls at the default circuit threshold", { timeout: 15_000 }, async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  t.mock.method(Math, "random", () => 0);
  const callCount = 32;
  const { promise: initialWave, resolve: waveArrived } = Promise.withResolvers();
  const { promise: probeArrival, resolve: probeArrived } = Promise.withResolvers();
  const pending = new Map();
  const attempts = new Map();
  const transitions = [];

  function respond(res, ok) {
    res.writeHead(ok ? 200 : 503, { "Content-Type": "application/json" });
    res.end(ok ? '{"transactions":[],"next_cursor":null}' : '{"error":"fixture_outage","detail":"Synthetic outage"}');
  }
  const config = await loopback(t, (req, res) => {
    assert.equal(req.headers["x-api-key"], "fixture-gate-a-test-key");
    const cursor = new URL(req.url, "http://127.0.0.1").searchParams.get("cursor");
    const attempt = (attempts.get(cursor) ?? 0) + 1;
    attempts.set(cursor, attempt);
    if (cursor === "probe") return probeArrived(res);
    if (cursor === "healthy") return respond(res, true);
    if (attempt > 1) return respond(res, false);
    pending.set(cursor, res);
    if (pending.size === callCount) waveArrived();
  });
  const client = createVatClient({
    ...config, apiKey: "fixture-gate-a-test-key", deadlineMs: 45_000, timeoutMs: 45_000,
    onDiagnostic(event) {
      if (event.phase === "circuit_transition") transitions.push([event.from, event.to]);
    },
  });
  const cursors = Array.from({ length: callCount }, (_, index) => "cold-" + index);
  const list = (cursor) => client.transactions.list({ query: { cursor } });
  const results = cursors.map((cursor) => list(cursor).then(({ kind }) => kind, ({ kind }) => kind));
  await initialWave;
  assert.equal(attempts.size, callCount);

  for (const cursor of cursors.slice(0, 4)) respond(pending.get(cursor), false);
  assert.deepEqual(await Promise.all(results.slice(0, 4)), Array(4).fill("server"));
  assert.deepEqual(transitions, []);
  respond(pending.get(cursors[4]), false);
  assert.equal(await results[4], "server");
  assert.deepEqual(transitions, [["closed", "open"]]);
  for (const cursor of cursors.slice(0, 5)) assert.equal(attempts.get(cursor), 3);
  await assert.rejects(list("blocked-while-open"), { kind: "circuit_open" });

  now += cooldownMs;
  const recovery = list("probe");
  const probe = await probeArrival;
  await assert.rejects(list("blocked-during-probe"), { kind: "circuit_open" });
  const stale = cursors.slice(5);
  for (const [index, cursor] of stale.entries()) respond(pending.get(cursor), index % 2 === 0);
  assert.deepEqual(await Promise.all(results.slice(5)), stale.map((_, index) => index % 2 === 0 ? "json" : "server"));
  for (const cursor of stale) assert.equal(attempts.get(cursor), 1);
  assert.deepEqual(transitions, [["closed", "open"], ["open", "half-open"]]);
  assert.equal(attempts.has("blocked-while-open"), false);
  assert.equal(attempts.has("blocked-during-probe"), false);
  respond(probe, true);
  assert.equal((await recovery).kind, "json");
  assert.equal((await list("healthy")).kind, "json");
  assert.deepEqual(transitions, [["closed", "open"], ["open", "half-open"], ["half-open", "closed"]]);
  assert.equal(Array.from(attempts.values()).reduce((total, count) => total + count, 0), 44);
});
