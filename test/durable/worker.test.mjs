import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { performance } from "node:perf_hooks";
import process from "node:process";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { fixtureWireV2 } from "./fixture-wire.mjs";
import { DurableError, createDurableQueue, createDurableWorker, durableExecutionDefaults } from "@vat-engine/durable";
import { createPostgresStorage } from "@vat-engine/durable-postgres";

const fixtures = JSON.parse(readFileSync("cases.json", "utf8"));
const vectors = new Map(fixtures.vectors.map(vector => [vector.id, vector]));
const context = fixtures.bindings["merchant-a"].contextId;
const otherContext = fixtures.bindings["tenant-b"].contextId;
const execution = Object.freeze({
  jobAgeMs: 20_000, postPermits: 3, preflightStarts: 4, retryFloorMs: 100, backoffCapMs: 250,
  invocationMs: 1400, preflightMs: 450, permitReconcileMs: 500, leaseMs: 2300, renewalMs: 300,
  leaseMarginMs: 150, concurrency: 2,
});
const connection = {
  host: "127.0.0.1", port: Number(process.env.DURABLE_TEST_PORT), user: "postgres",
  password: "integration-only", connectionTimeoutMillis: 1500,
};
const database = "app_worker";
let pool;
let storage;
let queue;

function readInput(id, saleJobId) {
  const body = JSON.parse(vectors.get(id).inputBodyUtf8, (_key, value, token) =>
    typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value) ? BigInt(token.source) : value);
  return saleJobId === undefined ? body : { ...body, saleJobId };
}

async function waitFor(observe, maxMs = 6000) {
  const end = performance.now() + maxMs;
  while (performance.now() < end) {
    const result = await observe();
    if (result) return result;
    await delay(20);
  }
  assert.fail("Worker test condition did not occur before its deadline");
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "content-type": "application/json", "x-vat-environment": "production", ...headers });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

function reply(res, vector, success = "accepted") {
  const { status, bodyUtf8 } = vectors.get(vector).responses[success];
  send(res, status, bodyUtf8);
}

async function peer(t, handlers = {}) {
  const posts = [];
  const preflights = [];
  const preflightTimes = [];
  const unexpected = [];
  const failures = [];
  const server = createServer({ key: readFileSync("worker-key.pem"), cert: readFileSync("worker-cert.pem") },
    async (req, res) => {
      try {
        if (req.method === "GET" && req.url === "/qa/v1/auth/context") {
          preflights.push(req.headers);
          preflightTimes.push(performance.now());
          const supported = { context_id: context, environment: "production", scopes: ["full"] };
          if (handlers.preflight) await handlers.preflight(res, supported, req.headers);
          else send(res, 200, supported, { "cache-control": "no-store" });
        } else if (req.method === "POST" && req.url === "/qa/v1/supplies") {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const text = Buffer.concat(chunks).toString("utf8");
          posts.push({ text, headers: req.headers, at: performance.now() });
          assert.equal(req.headers["x-vat-expected-context"], context);
          assert.equal(req.headers["content-type"], "application/json");
          if (handlers.post) await handlers.post(res, text, posts.length);
          else reply(res, "sale");
        } else {
          unexpected.push(req.url);
          send(res, 404, {});
        }
      } catch (error) {
        failures.push(error);
        res.destroy();
      }
    });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    assert.deepEqual(unexpected, []);
    assert.deepEqual(failures, []);
  });
  return { baseUrl: "https://127.0.0.1:" + server.address().port + "/qa", posts, preflights, preflightTimes };
}

function enroll(remote) {
  return queue.enrollBinding({
    baseUrl: remote.baseUrl, contextId: context, environment: "production",
    credentialRef: "ref:fixture/worker", maxRetainedJobs: 100,
  });
}

function worker(t, binding, options = {}, adapter = storage) {
  const instance = createDurableWorker(adapter, {
    bindingIds: [binding.id], execution, pollMs: 20,
    resolveCredential: async () => "synthetic-worker-key", ...options,
  });
  t.after(() => instance.stop(500));
  return instance;
}

function continuation(binding, windowMs = 12_000) {
  return { id: "fixture-continuation", bindingId: binding.id, contractSha256: fixtures.contractSha256, windowMs };
}

const enqueue = (binding, id, saleJobId) => queue.enqueue(binding.id, readInput(id, saleJobId));
const workState = (binding, job, target) => waitFor(async () => {
  const stored = await queue.getJob(binding.id, job.jobId);
  return stored?.state === target && stored;
});
async function observation(binding, job) {
  return (await pool.query(`SELECT state, permits, preflights, lease_epoch::text AS epoch, uncertain, envelope, worker_reason AS reason
    FROM vat_durable.job WHERE (binding_id,id)=($1,$2)`, [binding.id, job.jobId])).rows[0];
}
async function attempts(binding, job) {
  return (await pool.query(`SELECT id, outcome, request_digest, lease_epoch::text AS epoch, send_until
    FROM vat_durable.dispatch_attempt WHERE (binding_id,job_id)=($1,$2) ORDER BY lease_epoch`,
  [binding.id, job.jobId])).rows;
}

function timedWorker(t, remote, binding, job, label, options = {}, dependent, adapter = storage) {
  const started = performance.now();
  const elapsed = at => Math.round(at - started);
  const phases = [];
  const mark = (phase, reason) => phases.push({ phase, ms: elapsed(performance.now()), reason });
  const record = method => async (...args) => {
    mark(method + ":start");
    try {
      const result = await adapter[method](...args);
      mark(method + ":ack");
      return result;
    } catch (error) {
      mark(method + ":rejected");
      throw error;
    }
  };
  const traced = { ...adapter, startPreflight: record("startPreflight"), beginDispatch: record("beginDispatch"),
    reconcileDispatch: record("reconcileDispatch") };
  const instance = worker(t, binding, {
    ...options,
    onDiagnostic(event) {
      mark("diagnostic", event.reason);
      options.onDiagnostic?.(event);
    },
  }, traced);

  return {
    instance,
    mark,
    async check(assertions) {
      try {
        await assertions();
      } catch (failure) {
        mark("assertion_failure");
        try {
          const { drained } = await instance.stop(500);
          function summary(row) {
            const { state, permits, preflights, epoch, uncertain, reason } = row;
            return { state, permits, preflights, epoch, uncertain, reason };
          }
          const jobState = summary(await observation(binding, job));
          const dependentState = dependent && summary(await observation(binding, dependent));
          const outcomes = (await attempts(binding, job)).map(({ outcome, epoch }) => ({ outcome, epoch }));
          t.diagnostic(JSON.stringify({ label, drained, phases, preflightMs: remote.preflightTimes.map(elapsed),
            postMs: remote.posts.map(({ at }) => elapsed(at)), jobState, dependentState, outcomes }));
        } catch {
          t.diagnostic(JSON.stringify({ label, phases, snapshot: "unavailable",
            preflightMs: remote.preflightTimes.map(elapsed), postMs: remote.posts.map(({ at }) => elapsed(at)) }));
        }
        throw failure;
      }
    },
  };
}

async function checkPreflightExhaustion(t, label, delayedStarts) {
  const ordinal = (key) => Number(key?.match(/^synthetic-preflight-(\d+)$/u)?.[1]);
  const remote = await peer(t, { preflight(res, _context, headers) {
    timing.mark("peer:preflight", ordinal(headers["x-api-key"]));
    send(res, 503, { detail: "synthetic outage" });
  } });
  const binding = await enroll(remote);
  const job = await enqueue(binding, "sale");
  let starts = 0;
  let postDispatches = 0;
  const dispatched = [];
  const nativeFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url, init) => {
    if (url === remote.baseUrl + "/v1/auth/context") {
      const number = ordinal(new globalThis.Headers(init.headers).get("x-api-key"));
      dispatched.push(number);
      timing.mark("fetch:start", number);
    } else if (url === remote.baseUrl + "/v1/supplies") {
      postDispatches++;
      timing.mark("fetch:post");
    }
    return nativeFetch(url, init);
  });
  const timing = timedWorker(t, remote, binding, job, label, {
    resolveCredential: async () => {
      timing.mark("credential:resolved", starts);
      return "synthetic-preflight-" + starts;
    },
  }, undefined, {
    ...storage,
    async startPreflight(...args) {
      const number = ++starts;
      const committed = await storage.startPreflight(...args);
      if (number <= delayedStarts) {
        assert.equal(committed, true);
        timing.mark("startPreflight:committed_before_delay", number);
        await delay(execution.preflightMs + 250);
      }
      return committed;
    },
  });

  await timing.check(async () => {
    timing.instance.start();
    const terminal = await workState(binding, job, "needs_attention");
    assert.deepEqual(await timing.instance.stop(), { drained: true });
    const row = await observation(binding, job);
    assert.equal(row.preflights, execution.preflightStarts);
    assert.equal(row.permits, 0);
    assert.equal(row.uncertain, false);
    assert.equal(terminal.receipt, null);
    assert.equal(postDispatches, 0);
    assert.equal(remote.posts.length, 0);
    assert.deepEqual(await attempts(binding, job), []);
    const observed = new Set(remote.preflights.map(headers => ordinal(headers["x-api-key"])));
    // A charged start can expire before Fetch, and Fetch can abort before the peer sees it.
    assert.ok(dispatched.every(number => number > delayedStarts && number <= row.preflights));
    assert.equal(new Set(dispatched).size, dispatched.length);
    assert.ok([...observed].every(number => dispatched.includes(number)));
    if (!delayedStarts) assert.ok(observed.size >= 2, "The peer must see two distinct preflight starts");
  });
}

test("real PostgreSQL and native HTTPS durable worker", async t => {
  const admin = new pg.Pool({ ...connection, database: "app_durable" });
  await admin.query("CREATE DATABASE app_worker");
  await admin.end();
  pool = new pg.Pool({ ...connection, database });
  storage = createPostgresStorage(pool);
  queue = createDurableQueue(storage);
  t.after(() => pool.end());
  await storage.migrate();

  await t.test("lifecycle is explicit and the approved defaults are exact", async t => {
    const { automaticAmbiguousReplay, automaticIdentityPurge, ...expected } = fixtures.executionDefaults;
    assert.equal(automaticAmbiguousReplay, false);
    assert.equal(automaticIdentityPurge, false);
    assert.deepEqual(durableExecutionDefaults, expected);
    const remote = await peer(t);
    const binding = await enroll(remote);
    const job = await enqueue(binding, "sale");
    const instance = worker(t, binding, { execution: { ...execution, ignoredOption: "synthetic-secret-canary" } });
    await delay(80);
    assert.deepEqual(remote.preflights, []);
    assert.equal((await observation(binding, job)).state, "queued");
    instance.start();
    assert.throws(() => instance.start());
    await workState(binding, job, "delivered");
    assert.deepEqual(await instance.stop(800), { drained: true });
    assert.equal(remote.preflights.length, 1);
    assert.equal(remote.posts.length, 1);
    assert.equal(remote.posts[0].text, fixtureWireV2(vectors.get("sale").frozen.bodyUtf8));
    assert.deepEqual((await pool.query("SELECT execution FROM vat_durable.worker_configuration")).rows[0].execution, execution);
  });

  await t.test("default fail-closed remote ambiguity and a blocked dependent refund", async t => {
    const remote = await peer(t, { post: res => res.destroy() });
    const binding = await enroll(remote);
    const sale = await enqueue(binding, "sale");
    const refund = await enqueue(binding, "refund", sale.jobId);
    const instance = worker(t, binding);
    instance.start();
    await workState(binding, sale, "outcome_unknown");
    assert.equal((await queue.getJob(binding.id, refund.jobId)).state, "waiting_dependency");
    await instance.stop();
    const restarted = worker(t, binding);
    restarted.start();
    await delay(300);
    assert.equal(remote.posts.length, 1);
    assert.equal(remote.preflights.length, 1);
    assert.deepEqual((await attempts(binding, sale)).map(row => row.outcome), ["unknown"]);
  });

  await t.test("approved synthetic continuation recovers duplicate receipt and delivers linked refund", async t => {
    const effects = new Set();
    const remote = await peer(t, { post(res, raw, number) {
      if (number < 3) {
        assert.equal(raw, fixtureWireV2(vectors.get("sale").frozen.bodyUtf8));
        effects.add("sale");
        if (number === 1) return res.destroy();
        return reply(res, "sale", "duplicate");
      }
      assert.equal(raw, fixtureWireV2(vectors.get("refund").frozen.bodyUtf8));
      effects.add("refund");
      reply(res, "refund");
    } });
    const binding = await enroll(remote);
    const sale = await enqueue(binding, "sale");
    const refund = await enqueue(binding, "refund", sale.jobId);
    const config = { continuation: continuation(binding) };
    const first = worker(t, binding, { ...config, pollMs: 1000, resolveCredential: async () => "synthetic-first" });
    first.start();
    await workState(binding, sale, "retry_scheduled");
    await first.stop();
    const repeated = await enqueue(binding, "sale-padded");
    assert.equal(repeated.jobId, sale.jobId);
    const recovery = worker(t, binding, { ...config, resolveCredential: async () => "synthetic-rotation" });
    recovery.start();
    const delivered = await workState(binding, sale, "delivered");
    const settledRefund = await workState(binding, refund, "delivered");
    assert.equal(delivered.receipt.result, "duplicate");
    assert.equal(delivered.receipt.id, JSON.parse(vectors.get("sale").responses.accepted.bodyUtf8).id);
    assert.equal(settledRefund.receipt.result, "imported");
    assert.equal(remote.posts.length, 3);
    assert.equal(effects.size, 2);
    assert.deepEqual(remote.posts.map(p => p.headers["x-api-key"]), ["synthetic-first", "synthetic-rotation", "synthetic-rotation"]);
    assert.deepEqual(remote.preflights.map(p => p["x-api-key"]), remote.posts.map(p => p.headers["x-api-key"]));
    const history = await attempts(binding, sale);
    assert.deepEqual(history.map(row => row.outcome), ["unknown", "accepted"]);
    assert.equal(history[0].request_digest, history[1].request_digest);
    assert.deepEqual(await enqueue(binding, "refund-padded", sale.jobId), settledRefund);
  });

  await t.test("tampered retained receipts fail reads, repeats and dependent dispatch", async t => {
    const cases = [
      ['corrupt_record', `UPDATE vat_durable.receipt SET remote_id='00000000-0000-4000-8000-000000000099' WHERE (binding_id,job_id)=($1,$2)`],
      ['corrupt_record', `WITH replacement AS (
        INSERT INTO vat_durable.dispatch_attempt
          (binding_id,job_id,generation,lease_epoch,id,lease_owner,request_digest,granted_at,send_until,outcome)
        SELECT binding_id,job_id,generation,lease_epoch+1,gen_random_uuid(),lease_owner,request_digest,granted_at,send_until,outcome
        FROM vat_durable.dispatch_attempt WHERE (binding_id,job_id)=($1,$2) RETURNING id
      ) UPDATE vat_durable.receipt SET attempt_id=(SELECT id FROM replacement) WHERE (binding_id,job_id)=($1,$2)`],
      ['corrupt_record', `UPDATE vat_durable.dispatch_attempt SET request_digest=repeat('f',64) WHERE (binding_id,job_id)=($1,$2)`],
      ['corrupt_record', `UPDATE vat_durable.dispatch_attempt SET outcome='rejected' WHERE (binding_id,job_id)=($1,$2)`],
      ['corrupt_record', `UPDATE vat_durable.receipt SET accepted_at=accepted_at+interval '1 microsecond' WHERE (binding_id,job_id)=($1,$2)`],
      ['unsupported_record', `UPDATE vat_durable.receipt SET attempt_id=NULL,integrity_version=NULL,integrity_sha256=NULL
        WHERE (binding_id,job_id)=($1,$2)`],
    ];
    for (const [expected, mutation] of cases) {
      const remote = await peer(t);
      const binding = await enroll(remote);
      const sale = await enqueue(binding, "sale");
      const first = worker(t, binding);
      first.start();
      await workState(binding, sale, "delivered");
      await first.stop();
      const refund = await enqueue(binding, "refund", sale.jobId);

      assert.equal((await pool.query(mutation, [binding.id, sale.jobId])).rowCount, 1);
      const rejected = error => error instanceof DurableError && error.code === expected;
      await assert.rejects(queue.getJob(binding.id, sale.jobId), rejected);
      await assert.rejects(enqueue(binding, "sale-padded"), rejected);
      await assert.rejects(enqueue(binding, "refund-next", sale.jobId), rejected);

      const recovery = worker(t, binding);
      recovery.start();
      await workState(binding, refund, "quarantined");
      await recovery.stop();
      assert.equal(remote.posts.length, 1);
      assert.equal(remote.preflights.length, 1);
      const retained = await observation(binding, refund);
      assert.equal(retained.envelope.frozen, null);
      assert.equal(retained.reason, expected);
      assert.deepEqual(await attempts(binding, refund), []);
    }
  });

  await t.test("wrong context, wrong environment, missing scope and cache validation have zero POSTs", async t => {
    for (const invalid of [{ context_id: otherContext }, { environment: "sandbox" }, { scopes: ["read_only"] }, {}]) {
      const remote = await peer(t, { preflight(res, supported) {
        const cache = Object.keys(invalid).length ? { "cache-control": "no-store" } : {};
        send(res, 200, { ...supported, ...invalid }, cache);
      } });
      const binding = await enroll(remote);
      const job = await enqueue(binding, "sale");
      const instance = worker(t, binding);
      instance.start();
      await workState(binding, job, "needs_attention");
      assert.equal(remote.preflights.length, 1);
      assert.equal(remote.posts.length, 0);
      assert.equal((await observation(binding, job)).permits, 0);
      assert.deepEqual(await attempts(binding, job), []);
      await instance.stop();
    }
  });

  await t.test("429 respects Retry-After and continues through a verified same-context credential", async t => {
    const remote = await peer(t, { post(res, _raw, n) {
      if (n === 1) return send(res, 429, { detail: "synthetic rate limit" }, { "retry-after": "1" });
      reply(res, "sale");
    } });
    const binding = await enroll(remote);
    const job = await enqueue(binding, "sale");
    let credentials = 0;
    const instance = worker(t, binding, { resolveCredential: async () => "synthetic-" + ++credentials });
    instance.start();
    await workState(binding, job, "retry_scheduled");
    await delay(300);
    assert.equal(remote.posts.length, 1);
    await workState(binding, job, "delivered");
    assert.ok(remote.posts[1].at - remote.posts[0].at >= 950);
    assert.equal(credentials, 2);
    assert.equal(remote.preflights[1]["x-api-key"], remote.posts[1].headers["x-api-key"]);
    assert.deepEqual((await attempts(binding, job)).map(r => r.outcome), ["rejected", "accepted"]);
  });

  await t.test("eligible preflight retries are bounded and never charge POST permits", t =>
    checkPreflightExhaustion(t, "preflight-exhaustion", 0));

  await t.test("committed preflight starts can expire without invoking Fetch", t =>
    checkPreflightExhaustion(t, "preflight-ack-expiry", 2));

  await t.test("terminal preflight outcomes cannot consume a permit", async t => {
    for (const enabled of [false, true]) {
      for (const status of [307, 405, 501, 503]) {
        const headers = status === 307 ? { location: "/trap" } :
          status === 503 ? { "x-vat-environment": "sandbox", "retry-after": "0" } : {};
        const remote = await peer(t, { preflight(res) { send(res, status, {}, headers); } });
        const binding = await enroll(remote);
        const job = await enqueue(binding, "sale");
        const policy = enabled ? continuation(binding) : undefined;
        const instance = worker(t, binding, { continuation: policy });
        instance.start();
        await workState(binding, job, "needs_attention");
        await instance.stop();
        assert.equal(remote.preflights.length, 1, String(status));
        assert.equal(remote.posts.length, 0, String(status));
        const row = await observation(binding, job);
        assert.equal(row.permits, 0);
        assert.equal(row.preflights, 1);
        assert.equal(row.uncertain, false);
        assert.deepEqual(await attempts(binding, job), []);
        assert.equal(await storage.claimDue({ bindingIds: [binding.id], execution, continuation: policy }), null);
      }
    }
  });

  await t.test("terminal HTTP and contradictory context outcomes never continue or advance dependents", async t => {
    const accepted = vectors.get("sale").responses.accepted.bodyUtf8;
    const cases = [
      { status: 307, headers: { location: "/trap" } },
      ...[421, 405, 501, 500, 408, 502, 504, 202].map(status => ({ status })),
      { status: 403, rejected: true },
      { status: 409, rejected: true },
      { status: 201, body: accepted, headers: { "x-vat-environment": "sandbox" } },
      { status: 201, body: [], headers: { "x-vat-environment": "sandbox" } },
      { status: 429, headers: { "x-vat-environment": "sandbox", "retry-after": "0" } },
      { status: 503, headers: { "x-vat-environment": "sandbox", "retry-after": "0" } },
    ];
    for (const enabled of [false, true]) {
      for (const { status, headers, body, rejected } of cases) {
        const remote = await peer(t, { post(res) {
          send(res, status, body ?? { detail: "untrusted server detail" }, headers);
        } });
        const binding = await enroll(remote);
        const job = await enqueue(binding, "sale");
        const refund = await enqueue(binding, "refund", job.jobId);
        const events = [];
        const policy = enabled ? continuation(binding) : undefined;
        const timing = timedWorker(t, remote, binding, job, `terminal-${status}-continuation-${enabled}`,
          { continuation: policy, onDiagnostic: event => events.push(event) }, refund);
        const { instance } = timing;
        await timing.check(async () => {
          instance.start();
          const terminal = await workState(binding, job, rejected ? "needs_attention" : "outcome_unknown");
          await instance.stop();
          assert.equal(terminal.receipt, null);
          assert.equal(remote.posts.length, 1, String(status));
          assert.equal(remote.preflights.length, 1, String(status));
          const row = await observation(binding, job);
          assert.equal(row.permits, 1);
          assert.equal(row.preflights, 1);
          assert.equal(row.uncertain, !rejected);
          assert.deepEqual((await attempts(binding, job)).map(attempt => attempt.outcome),
            [rejected ? "rejected" : "unknown"]);
          assert.equal(await storage.claimDue({ bindingIds: [binding.id], execution, continuation: policy }), null);
          const dependent = await observation(binding, refund);
          assert.equal(dependent.state, "waiting_dependency");
          assert.equal(dependent.envelope.frozen, null);
          assert.equal(dependent.permits, 0);
          assert.doesNotMatch(JSON.stringify(events), /untrusted server detail|synthetic-worker-key|fixture-order/u);
        });
      }
    }
  });

  await t.test("only qualified ambiguous 503 and malformed expected receipts can continue", async t => {
    for (const enabled of [false, true]) {
      for (const status of [503, 201]) {
        const remote = await peer(t, { post(res, _raw, n) {
          if (n !== 1) return reply(res, "sale", "duplicate");
          if (status === 503) return send(res, 503, { detail: "synthetic transient" });
          const body = JSON.parse(vectors.get("sale").responses.accepted.bodyUtf8);
          body.event_version = "9007199254740994";
          send(res, 201, body);
        } });
        const binding = await enroll(remote);
        const job = await enqueue(binding, "sale");
        const policy = enabled ? continuation(binding) : undefined;
        const timing = timedWorker(t, remote, binding, job, `receipt-${status}-continuation-${enabled}`,
          { continuation: policy });
        const { instance } = timing;
        await timing.check(async () => {
          instance.start();
          const final = await workState(binding, job, enabled ? "delivered" : "outcome_unknown");
          await instance.stop();
          assert.equal(remote.posts.length, enabled ? 2 : 1);
          assert.equal(remote.preflights.length, remote.posts.length);
          assert.ok(remote.posts.every(post => post.text === fixtureWireV2(vectors.get("sale").frozen.bodyUtf8)));
          assert.deepEqual((await attempts(binding, job)).map(attempt => attempt.outcome),
            enabled ? ["unknown", "accepted"] : ["unknown"]);
          assert.equal(final.receipt?.result ?? null, enabled ? "duplicate" : null);
        });
      }
    }
  });

  await t.test("a definite rejection cannot erase prior ambiguity across restart", async t => {
    const remote = await peer(t, { post(res, _raw, n) {
      if (n === 1) return res.destroy();
      send(res, 403, { detail: "synthetic scope rejection" });
    } });
    const binding = await enroll(remote);
    const sale = await enqueue(binding, "sale");
    const refund = await enqueue(binding, "refund", sale.jobId);
    const policy = continuation(binding);
    const instance = worker(t, binding, { continuation: policy });
    instance.start();
    await workState(binding, sale, "outcome_unknown");
    await instance.stop();

    let checked = false;
    const restartStorage = { ...storage, async claimDue(scope) {
      const claim = await storage.claimDue(scope);
      checked = true;
      return claim;
    } };
    const restarted = worker(t, binding, { continuation: policy }, restartStorage);
    restarted.start();
    await waitFor(() => checked);
    await restarted.stop();
    assert.equal(remote.posts.length, 2);
    assert.equal(remote.preflights.length, 2);
    const row = await observation(binding, sale);
    assert.equal(row.uncertain, true);
    assert.equal(row.permits, 2);
    assert.deepEqual((await attempts(binding, sale)).map(attempt => attempt.outcome), ["unknown", "rejected"]);
    assert.equal((await observation(binding, refund)).state, "waiting_dependency");
    assert.deepEqual(await attempts(binding, refund), []);
  });

  await t.test("throwing and rejecting diagnostic observers leave durable delivery intact", async t => {
    for (const asynchronous of [false, true]) {
      const remote = await peer(t, { post(res, _raw, n) {
        if (n === 1) return send(res, 429, {}, { "retry-after": "0" });
        if (n === 2) return res.destroy();
        reply(res, "sale", "duplicate");
      } });
      const binding = await enroll(remote);
      const sale = await enqueue(binding, "sale");
      const events = [];
      const fail = event => {
        events.push(event);
        throw new Error("synthetic observer exception");
      };
      const onDiagnostic = asynchronous ? async event => { await Promise.resolve(); fail(event); } : fail;
      let storageFailed = false;
      const adapter = { ...storage, claimDue(scope) {
        if (storageFailed) return storage.claimDue(scope);
        storageFailed = true;
        return Promise.reject(new DurableError("storage_unavailable"));
      } };
      const instance = worker(t, binding, { continuation: continuation(binding), onDiagnostic }, adapter);
      instance.start();
      const delivered = await workState(binding, sale, "delivered");
      await instance.stop();
      assert.equal(delivered.receipt.result, "duplicate");
      assert.equal(remote.posts.length, 3);
      assert.equal(remote.preflights.length, 3);
      assert.deepEqual((await attempts(binding, sale)).map(attempt => attempt.outcome), ["rejected", "unknown", "accepted"]);
      assert.deepEqual(events, [
        { reason: "storage_unavailable" }, { reason: "rate_limited", jobId: sale.jobId },
        { reason: "dispatch_unknown", jobId: sale.jobId },
      ]);
      assert.ok(events.every(Object.isFrozen));
    }
  });

  await t.test("reconcile committed and rolled-back permit acknowledgements with one POST", async t => {
    for (const committed of [true, false]) {
      const remote = await peer(t);
      const binding = await enroll(remote);
      const job = await enqueue(binding, "sale");
      const inserted = [];
      let injected = false;
      const adapter = createPostgresStorage({ async connect() {
        const client = await pool.connect();
        let permitWrite = false;
        return {
          release: destroy => client.release(destroy),
          async query(sql, parameters) {
            if (sql.includes("INSERT INTO vat_durable.dispatch_attempt")) {
              permitWrite = true;
              inserted.push(parameters[4]);
            }
            if (sql === "COMMIT" && permitWrite && !injected) {
              injected = true;
              await client.query(committed ? "COMMIT" : "ROLLBACK");
              throw new Error("synthetic lost acknowledgement");
            }
            return client.query(sql, parameters);
          },
        };
      } });
      const instance = worker(t, binding, {}, adapter);
      instance.start();
      await workState(binding, job, "delivered");
      assert.equal(injected, true);
      assert.equal(inserted.length, committed ? 1 : 2);
      assert.equal(new Set(inserted).size, 1);
      assert.equal(remote.posts.length, 1);
      assert.equal(remote.preflights.length, 1);
      assert.equal((await attempts(binding, job)).length, 1);
      assert.equal((await observation(binding, job)).permits, 1);
      await instance.stop();
    }
  });

  await t.test("unverifiable or expired permits fail closed even before the lease expires", async t => {
    for (const fault of ["unverifiable", "expired"]) {
      const remote = await peer(t);
      const binding = await enroll(remote);
      const job = await enqueue(binding, "sale");
      const adapter = {
        ...storage,
        async beginDispatch(...args) {
          const permit = await storage.beginDispatch(...args);
          assert.equal(permit.kind, "confirmed");
          if (fault === "expired") {
            await pool.query(`UPDATE vat_durable.dispatch_attempt SET granted_at=clock_timestamp()-interval '2 seconds',
              send_until=clock_timestamp()-interval '1 second' WHERE id=$1`, [args[2].id]);
          }
          const { DurableError } = await import("@vat-engine/durable");
          throw new DurableError("local_outcome_unknown");
        },
        reconcileDispatch(...args) {
          if (fault === "unverifiable") throw new Error("synthetic primary unavailable");
          return storage.reconcileDispatch(...args);
        },
      };
      const timing = timedWorker(t, remote, binding, job, `permit-${fault}`, {}, undefined, adapter);
      await timing.check(async () => {
        timing.instance.start();
        await workState(binding, job, "outcome_unknown");
        assert.equal(remote.posts.length, 0);
        assert.equal((await observation(binding, job)).permits, 1);
        assert.deepEqual((await attempts(binding, job)).map(row => row.outcome), ["unknown"]);
      });
    }
  });

  await t.test("no replay after the approved window or Retry-After beyond job age", async t => {
    const short = await peer(t, { post: res => res.destroy() });
    const limited = await enroll(short);
    const sale = await enqueue(limited, "sale");
    const policy = continuation(limited, 2500);
    let initialClaim = false;
    const oneClaim = {
      ...storage,
      async claimDue(scope) {
        if (initialClaim) return null;
        const claim = await storage.claimDue(scope);
        if (claim) initialClaim = true;
        return claim;
      },
    };
    const first = worker(t, limited, { continuation: policy }, oneClaim);
    first.start();
    await workState(limited, sale, "retry_scheduled");
    await first.stop();
    await waitFor(async () => (await pool.query(`SELECT continuation_until <= clock_timestamp() AS expired
      FROM vat_durable.job WHERE (binding_id,id)=($1,$2)`, [limited.id, sale.jobId])).rows[0].expired);
    worker(t, limited, { continuation: policy }).start();
    await workState(limited, sale, "outcome_unknown");
    assert.equal(short.posts.length, 1);

    const deferred = await peer(t, { post: res => send(res, 429, {}, { "retry-after": "900" }) });
    const bounded = await enroll(deferred);
    const job = await enqueue(bounded, "sale");
    worker(t, bounded).start();
    await workState(bounded, job, "needs_attention");
    assert.equal(deferred.posts.length, 1);
  });

  await t.test("POST budget stays charged across rejected attempts", async t => {
    const remote = await peer(t, { post: res => send(res, 429, {}, { "retry-after": "0" }) });
    const binding = await enroll(remote);
    const job = await enqueue(binding, "sale");
    worker(t, binding).start();
    await workState(binding, job, "needs_attention");
    const history = await attempts(binding, job);
    assert.equal(remote.posts.length, execution.postPermits);
    assert.equal(history.length, execution.postPermits);
    assert.equal((await observation(binding, job)).permits, execution.postPermits);
    assert.equal(history.every(row => row.outcome === "rejected"), true);
    assert.equal(new Set(history.map(row => row.id)).size, execution.postPermits);
  });

  await t.test("shared concurrent slots deliver independent families and serialize revisions", async t => {
    let unblock;
    const release = new Promise(resolve => { unblock = resolve; });
    const remote = await peer(t, { async post(res, text) {
      if (text === fixtureWireV2(vectors.get("sale").frozen.bodyUtf8)) {
        await release;
        return reply(res, "sale");
      }
      if (text === fixtureWireV2(vectors.get("sale-independent").frozen.bodyUtf8)) {
        await release;
        return reply(res, "sale-independent");
      }
      if (JSON.parse(text).event.external_order_id === "third-independent-sale") {
        const receipt = JSON.parse(vectors.get("sale-independent").responses.accepted.bodyUtf8);
        receipt.id = "00000000-0000-4000-8000-000000000031";
        return send(res, 201, receipt);
      }
      assert.equal(text, fixtureWireV2(vectors.get("sale-newer").frozen.bodyUtf8));
      reply(res, "sale-newer");
    } });
    const binding = await enroll(remote);
    const lower = await enqueue(binding, "sale");
    const higher = await enqueue(binding, "sale-newer");
    const independent = await enqueue(binding, "sale-independent");
    const thirdInput = readInput("sale-independent");
    thirdInput.event.external_order_id = "third-independent-sale";
    const third = await queue.enqueue(binding.id, thirdInput);
    worker(t, binding).start();
    worker(t, binding).start();
    try {
      await waitFor(() => remote.posts.length === 2);
      assert.equal((await observation(binding, higher)).state, "queued");
      assert.equal((await observation(binding, third)).state, "queued");
      assert.equal((await observation(binding, lower)).state, "leased");
      assert.equal((await observation(binding, independent)).state, "leased");
      const { rows: [running] } = await pool.query(`SELECT j.lease_until,j.lease_owner AS owner,j.lease_epoch::text AS epoch,v.generation
        FROM vat_durable.job j CROSS JOIN vat_durable.schema_version v WHERE j.id=$1`, [lower.jobId]);
      const { lease_until, ...fence } = running;
      const lease = { ...fence, bindingId: binding.id, jobId: lower.jobId };
      const scope = { bindingIds: [binding.id], execution, continuation: undefined };
      assert.equal(await storage.renew({ ...lease, generation: "00000000-0000-0000-0000-000000000001" }, scope), false);
      assert.equal(await storage.finish({ ...lease, epoch: "0" }, scope, { kind: "pause", reason: "stopped" }), false);
      await waitFor(async () => (await pool.query("SELECT lease_until>$2 AS renewed FROM vat_durable.job WHERE id=$1",
        [lower.jobId, lease_until])).rows[0].renewed, 1100);
      assert.equal(remote.posts.length, execution.concurrency);
      assert.equal((await observation(binding, third)).state, "queued");
    } finally {
      unblock();
    }
    await workState(binding, higher, "delivered");
    await workState(binding, third, "delivered");
    assert.equal(remote.posts.length, 4);
  });

  await t.test("a delayed renewal COMMIT cannot over-admit a second family", async t => {
    await pool.query("CREATE DATABASE app_slot_race");
    const connections = new pg.Pool({ ...connection, database: "app_slot_race" });
    t.after(() => connections.end());
    const adapter = createPostgresStorage(connections);
    const raceQueue = createDurableQueue(adapter);
    await adapter.migrate();
    const binding = await raceQueue.enrollBinding({
      baseUrl: "https://slots.fixture.invalid/qa", contextId: context, environment: "production",
      credentialRef: "ref:fixture/slots", maxRetainedJobs: 10,
    });
    const first = await raceQueue.enqueue(binding.id, readInput("sale"));
    const other = await raceQueue.enqueue(binding.id, readInput("sale-independent"));
    const scope = { bindingIds: [binding.id], execution: { ...execution, concurrency: 1, leaseMs: 5000 } };
    const claim = await adapter.claimDue(scope);
    assert.equal(claim.job.jobId, first.jobId);
    await connections.query(`UPDATE vat_durable.job SET lease_until=clock_timestamp()+interval '1 second'
      WHERE (binding_id,id)=($1,$2)`, [binding.id, first.jobId]);

    let renewalPid;
    let claimantPid;
    let staged;
    let commit;
    const renewalStaged = new Promise(resolve => { staged = resolve; });
    const allowCommit = new Promise(resolve => { commit = resolve; });
    const renewing = createPostgresStorage({ async connect() {
      const client = await connections.connect();
      renewalPid = client.processID;
      return {
        release: destroy => client.release(destroy),
        async query(sql, parameters) {
          if (sql === "COMMIT") {
            staged();
            await allowCommit;
          }
          return client.query(sql, parameters);
        },
      };
    } });
    const claiming = createPostgresStorage({ async connect() {
      const client = await connections.connect();
      claimantPid = client.processID;
      return client;
    } });

    const renewal = renewing.renew(claim.lease, scope);
    let second;
    let claimSettled = false;
    try {
      await Promise.race([renewalStaged, renewal.then(() => assert.fail("Renewal must reach the COMMIT barrier"))]);
      await waitFor(async () => (await connections.query(`SELECT lease_until <= clock_timestamp() AS expired
        FROM vat_durable.job WHERE (binding_id,id)=($1,$2)`, [binding.id, first.jobId])).rows[0].expired);
      second = claiming.claimDue(scope);
      void second.then(() => { claimSettled = true; }, () => { claimSettled = true; });
      await waitFor(async () => {
        assert.equal(claimSettled, false, "An independent claim must wait for the renewing transaction");
        if (claimantPid === undefined) return false;
        const { rows: [row] } = await connections.query("SELECT $2=ANY(pg_blocking_pids($1)) AS waiting",
          [claimantPid, renewalPid]);
        return row.waiting;
      }, 3000);
    } finally {
      commit();
      await Promise.allSettled(second ? [renewal, second] : [renewal]);
    }

    assert.equal(await renewal, true);
    assert.equal(await second, null);
    const { rows: active } = await connections.query(`SELECT id FROM vat_durable.job
      WHERE state='leased' AND lease_until > clock_timestamp()`);
    assert.deepEqual(active, [{ id: first.jobId }]);
    assert.equal(await adapter.finish(claim.lease, scope, { kind: "pause", reason: "stopped" }), true);
    assert.equal((await claiming.claimDue(scope)).job.jobId, other.jobId);
  });

  await t.test("permit admission rechecks predecessors enqueued during preflight", async t => {
    let unpause;
    const resume = new Promise(resolve => { unpause = resolve; });
    let checks = 0;
    const remote = await peer(t, {
      async preflight(res, supported) {
        if (++checks === 1) await resume;
        send(res, 200, supported, { "cache-control": "no-store" });
      },
      post(res, raw, position) {
        const vector = position === 1 ? "sale" : "sale-newer";
        assert.equal(raw, fixtureWireV2(vectors.get(vector).frozen.bodyUtf8));
        reply(res, vector);
      },
    });
    const binding = await enroll(remote);
    const higher = await enqueue(binding, "sale-newer");
    const instance = worker(t, binding);
    instance.start();
    let lower;
    try {
      await waitFor(() => checks === 1);
      lower = await enqueue(binding, "sale");
    } finally {
      unpause();
    }
    await workState(binding, lower, "delivered");
    await workState(binding, higher, "delivered");
    assert.equal(remote.posts.length, 2);
    assert.equal((await observation(binding, higher)).preflights, 2);
    assert.equal((await observation(binding, higher)).permits, 1);
  });

  await t.test("OS process crash retains unknown dispatch and fences stale completion", async t => {
    let releasePeer;
    const held = new Promise(resolve => { releasePeer = resolve; });
    const remote = await peer(t, { async post(res) { await held; if (!res.destroyed) reply(res, "sale"); } });
    const binding = await enroll(remote);
    const job = await enqueue(binding, "sale");
    const child = spawn(process.execPath, ["process-worker.mjs", binding.id, database, JSON.stringify(execution)],
      { stdio: "ignore" });
    const exited = once(child, "exit");
    let lease;
    try {
      await waitFor(() => remote.posts.length === 1);
      const { rows: [row] } = await pool.query(`SELECT j.lease_owner AS owner,j.lease_epoch::text AS epoch,v.generation
        FROM vat_durable.job j CROSS JOIN vat_durable.schema_version v WHERE j.id=$1`, [job.jobId]);
      lease = { ...row, bindingId: binding.id, jobId: job.jobId };
      assert.equal(child.kill("SIGKILL"), true);
      assert.deepEqual(await exited, [null, "SIGKILL"]);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      releasePeer();
    }
    worker(t, binding).start();
    await workState(binding, job, "outcome_unknown");
    const scope = { bindingIds: [binding.id], execution, continuation: undefined };
    assert.equal(await storage.finish(lease, scope, { kind: "pause", reason: "stopped" }), false);
    assert.equal(await storage.renew(lease, scope), false);
    assert.equal(remote.posts.length, 1);
    assert.deepEqual((await attempts(binding, job)).map(row => row.outcome), ["unknown"]);
  });

  await t.test("bounded drain prevents a hanging credential resolver from ever sending", async t => {
    const remote = await peer(t);
    const binding = await enroll(remote);
    const job = await enqueue(binding, "sale");
    let entered = false;
    let failureSignal;
    const instance = worker(t, binding, { resolveCredential: async (_ref, signal) => {
      entered = true;
      failureSignal = signal;
      return new Promise(() => {});
    } });
    instance.start();
    await waitFor(() => entered);
    const start = performance.now();
    assert.deepEqual(await instance.stop(40), { drained: false });
    assert.ok(performance.now() - start < 800);
    assert.equal(failureSignal.aborted, true);
    await workState(binding, job, "retry_scheduled");
    assert.equal(remote.preflights.length, 0);
    assert.equal(remote.posts.length, 0);
  });

  await t.test("corrupt version quarantines locally without resolving credentials", async t => {
    const remote = await peer(t);
    const binding = await enroll(remote);
    const job = await enqueue(binding, "sale");
    await pool.query("UPDATE vat_durable.job SET envelope=jsonb_set(envelope,'{envelopeVersion}','2') WHERE id=$1",
      [job.jobId]);
    worker(t, binding, { resolveCredential: async () => { throw new Error("unexpected resolution"); } }).start();
    const result = await waitFor(async () => {
      const observed = await observation(binding, job);
      return observed.state === "quarantined" && observed;
    });
    assert.equal(result.reason, "unsupported_record");
    assert.equal(result.preflights, 0);
    assert.equal((await storage.operations.statistics(binding.id)).admissionHeld, true);
    await assert.rejects(enqueue(binding, "sale-independent"), { code: "admission_held" });
    assert.equal(remote.posts.length, 0);
  });
});
