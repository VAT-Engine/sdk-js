import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import process from "node:process";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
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
