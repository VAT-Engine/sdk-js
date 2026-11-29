import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";
import process from "node:process";
import { test } from "node:test";
import { setTimeout, clearTimeout } from "node:timers";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { createDurableWorker, durableExecutionDefaults } from "@vat-engine/durable";
import { createMerchant } from "./consumer.mjs";

const require = createRequire(import.meta.url);
assert.equal(require("@vat-engine/durable").createDurableWorker, createDurableWorker);
assert.equal(typeof require("@vat-engine/durable-postgres").createPostgresStorage, "function");

const fixtures = JSON.parse(readFileSync("cases.json", "utf8"));
const vectors = new Map(fixtures.vectors.map(vector => [vector.id, vector]));
const context = fixtures.bindings["merchant-a"].contextId;
const otherContext = fixtures.bindings["tenant-b"].contextId;
const port = Number(process.env.PILOT_DB_PORT);
const exactFields = ["event_version", "taxable_amount_minor", "source_vat_amount_minor", "gross_amount_minor"];
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);

function input(id) {
  return JSON.parse(vectors.get(id).inputBodyUtf8, (_key, value, token) =>
    typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value) ? BigInt(token.source) : value);
}

async function eventually(read, budgetMs) {
  const end = performance.now() + budgetMs;
  do {
    const result = await read();
    if (result) return result;
    await delay(50);
  } while (performance.now() < end);
  assert.fail("Pilot evidence deadline exhausted");
}

async function peer(t, outageMs) {
  const posts = [];
  const probes = [];
  const ledger = new Map();
  const errors = [];
  let countRejections = 0;
  const started = performance.now();
  let unavailable = true;
  let lostSale;
  const timer = setTimeout(() => { unavailable = false; }, outageMs);
  const server = createServer({ key: readFileSync("pilot-key.pem"), cert: readFileSync("pilot-cert.pem") },
    async (req, res) => {
      try {
        const key = req.headers["x-api-key"];
        assert.ok(["fixture-a1", "fixture-a2", "fixture-b"].includes(key));
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-VAT-Environment", "production");
        if (req.method === "GET" && req.url === "/pilot/v1/auth/context") {
          probes.push({ at: performance.now() - started, unavailable });
          if (unavailable) {
            res.writeHead(503, { "Retry-After": "20" });
            res.end('{"detail":"Synthetic context outage"}');
          } else {
            res.end(JSON.stringify({ context_id: key === "fixture-b" ? otherContext : context,
              environment: "production", scopes: ["full"] }));
          }
          return;
        }
        assert.equal(req.method, "POST");
        assert.equal(req.url, "/pilot/v1/supplies");
        assert.equal(unavailable, false);
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const bytes = Buffer.concat(chunks);
        if (key === "fixture-b" || req.headers["x-vat-expected-context"] !== context) {
          countRejections++;
          res.writeHead(403);
          res.end('{"code":"auth_context_mismatch","detail":"Synthetic assertion rejection"}');
          return;
        }
        const { source_profile_id, original_supply_event_id, event } = JSON.parse(bytes.toString(), (field, value, token) =>
          exactFields.includes(field) ? token.source : value);
        const expected = input(event.event_type).event;
        for (const field of exactFields) assert.equal(event[field], String(expected[field]));
        const identity = JSON.stringify([source_profile_id, event.external_order_id, event.external_line_id,
          event.external_event_id, event.event_version]);
        const digest = createHash("sha256").update(bytes).digest("hex");
        const previous = ledger.get(identity);
        posts.push({ identity, digest, key });
        if (previous) {
          assert.equal(digest, previous.digest);
          res.writeHead(200);
          res.end(JSON.stringify({ ...previous.receipt, result: "duplicate" }));
          return;
        }
        if (event.event_type === "refund") assert.equal(original_supply_event_id, lostSale?.receipt.id);
        const receipt = { id: randomUUID(), result: "imported", event_type: event.event_type, source_profile_id,
          source_id: "fixture-source", event_version: event.event_version, supply_date: event.supply_date,
          provenance: "api_committed_supply/v1" };
        const recorded = { receipt, digest };
        ledger.set(identity, recorded);
        if (event.external_order_id === "pilot-original" && event.event_type === "sale") {
          lostSale = recorded;
          res.destroy();
          return;
        }
        res.writeHead(201);
        res.end(JSON.stringify(receipt));
      } catch (error) {
        errors.push(error);
        res.destroy();
      }
    });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    clearTimeout(timer);
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    assert.deepEqual(errors, []);
  });
  return { baseUrl: "https://127.0.0.1:" + server.address().port + "/pilot", posts, probes, ledger,
    get lostSale() { return lostSale; }, get rejections() { return countRejections; }, started };
}

async function exercise(t, database, outageMs) {
  const pool = new pg.Pool({ host: "127.0.0.1", port, user: "postgres", password: "integration-only",
    database, connectionTimeoutMillis: 2000, max: 8 });
  t.after(() => pool.end());
  const remote = await peer(t, outageMs);
  const app = await createMerchant(pool);
  const binding = await app.queue.enrollBinding({ baseUrl: remote.baseUrl, contextId: context,
    environment: "production", credentialRef: "ref:synthetic-pilot", maxRetainedJobs: 50 });
  const offlineSale = input("sale");
  offlineSale.event.external_order_id = "pilot-offline-sale";
  await assert.rejects(app.commitOrder(binding.id, "pilot-offline-sale", offlineSale, () => { throw new Error("Dropped"); }),
    /Order acknowledgement unavailable/u);
  const { rows: [record] } = await pool.query("SELECT sdk_job_id FROM app_order_outbox WHERE reference='pilot-offline-sale'");
  const offline = await app.commitOrder(binding.id, "pilot-offline-sale", offlineSale);
  assert.equal(offline.jobId, record.sdk_job_id);
  const independent = await Promise.all([1, 2, 3].map(index => {
    const item = input("sale");
    item.event.external_order_id = "pilot-independent-" + index;
    return app.commitOrder(binding.id, "pilot-independent-" + index, item);
  }));
  assert.equal((await pool.query("SELECT count(*)::int AS total FROM app_order_outbox")).rows[0].total, 4);
  assert.equal(remote.posts.length, 0);

  const execution = { ...durableExecutionDefaults, concurrency: 2 };
  let key = "fixture-a1";
  const diagnostics = [];
  function startWorkers() {
    const workers = Array.from({ length: 2 }, () => createDurableWorker(app.storage, {
      bindingIds: [binding.id], execution, pollMs: 150, resolveCredential: async () => key,
      onDiagnostic: event => { diagnostics.push(event); },
    }));
    const stop = () => Promise.all(workers.map(worker => worker.stop(2000)));
    t.after(stop);
    workers.forEach(worker => worker.start());
    return stop;
  }

  const stopOutageWorkers = startWorkers();
  // Recovery respects work already scheduled against the full default backoff ceiling.
  const recoveryBudgetMs = execution.backoffCapMs + 2 * execution.invocationMs;
  await eventually(async () => (await app.storage.operations.statistics(binding.id)).states.delivered === 4,
    outageMs + recoveryBudgetMs);
  for (const job of [offline, ...independent]) {
    assert.equal((await app.queue.getJob(binding.id, job.jobId)).receipt.httpStatus, 201);
  }
  assert.equal(remote.posts.length, 4);
  assert.equal(remote.ledger.size, 4);
  const backlogDrainedMs = Math.round(performance.now() - remote.started);
  const outageProbes = remote.probes.filter(probe => probe.unavailable);
  assert.ok(outageProbes.length >= 4);
  assert.ok(outageProbes.length <= 4 * (Math.ceil(outageMs / 20_000) + 1));
  const firstProbe = remote.probes.find(probe => !probe.unavailable);
  assert.ok(firstProbe.at >= outageMs);
  for (const { at } of outageProbes) {
    assert.ok(outageProbes.filter(probe => probe.at >= at && probe.at < at + 1000).length <= 4);
  }
  // The outage has fully drained. Use new worker instances for the separate lost-ack drill.
  // An open circuit on an idle outage worker is entitled to decline a new manual retry.
  assert.ok((await stopOutageWorkers()).every(result => result.drained));
  startWorkers();
  const sale = input("sale");
  sale.event.external_order_id = "pilot-original";
  const admitted = await app.commitOrder(binding.id, "pilot-sale", sale);
  const correction = input("refund");
  correction.event.external_order_id = sale.event.external_order_id;
  const refund = await app.commitOrder(binding.id, "pilot-refund", { ...correction, saleJobId: admitted.jobId });
  const saleTarget = { bindingId: binding.id, jobId: admitted.jobId };
  const refundTarget = { bindingId: binding.id, jobId: refund.jobId };
  await eventually(async () => (await app.storage.operations.inspect(saleTarget)).state === "outcome_unknown", 10_000);
  assert.equal((await app.storage.operations.inspect(refundTarget)).state, "waiting_dependency");

  const { rows: [frozen] } = await pool.query(`SELECT first_permit_at, envelope->'frozen'->>'bodySha256' AS digest,
    envelope->'frozen'->>'requestSha256' AS request FROM vat_durable.job WHERE id=$1`, [admitted.jobId]);
  assert.equal(frozen.digest, remote.lostSale.digest);
  await delay(1500);
  assert.equal((await app.storage.operations.inspect(saleTarget)).postPermits, 1);
  assert.equal((await app.storage.operations.inspect(saleTarget)).state, "outcome_unknown");
  key = "fixture-a2";
  await app.storage.operations.retry({ ...saleTarget, replay: { requestSha256: frozen.request,
    until: new Date(frozen.first_permit_at.getTime() + 60_000).toISOString() } },
  { actionId: randomUUID(), actorId: randomUUID(), evidenceId: randomUUID() });

  await eventually(async () => (await app.storage.operations.statistics(binding.id)).states.delivered === 6, 30_000);
  const receipt = (await app.queue.getJob(binding.id, admitted.jobId)).receipt;
  assert.equal(receipt.id, remote.lostSale.receipt.id);
  assert.equal(receipt.httpStatus, 200);
  assert.equal(receipt.revision, "9007199254740993");
  assert.equal(receipt.result, "duplicate");
  const attempts = remote.posts.filter(post => post.digest === frozen.digest);
  assert.deepEqual(attempts.map(attempt => attempt.key), ["fixture-a1", "fixture-a2"]);
  assert.equal(remote.posts.length, 7);
  assert.equal(remote.ledger.size, 6);

  const denied = input("sale");
  denied.event.external_order_id = "pilot-context-negative";
  key = "fixture-b";
  const deniedJob = await app.commitOrder(binding.id, "pilot-context-negative", denied);
  const status = await eventually(async () => {
    const job = await app.storage.operations.inspect({ bindingId: binding.id, jobId: deniedJob.jobId });
    return job.state === "needs_attention" && job;
  }, 10_000);
  assert.equal(status.reason, "binding_rejected");
  assert.equal(status.postPermits, 0);
  assert.equal(remote.posts.length, 7);
  assert.equal(remote.ledger.size, 6);

  // Independent API-side assertion control in the synthetic peer, distinct from SDK preflight.
  const control = await globalThis.fetch(remote.baseUrl + "/v1/supplies", {
    method: "POST", redirect: "error",
    headers: { "x-api-key": "fixture-b", "x-vat-expected-context": context, "content-type": "application/json" },
    body: vectors.get("sale").inputBodyUtf8,
  });
  assert.equal(control.status, 403);
  assert.equal((await control.json()).code, "auth_context_mismatch");
  assert.equal(remote.rejections, 1);
  assert.equal(remote.ledger.size, 6);
  assert.doesNotMatch(JSON.stringify(diagnostics), /fixture-a[12]|fixture-b|pilot-original|ctx_|taxable_amount_minor/u);
  t.diagnostic(JSON.stringify({ outageMs, elapsedToReadyProbeMs: Math.round(firstProbe.at), backlogDrainedMs,
    outagePreflights: outageProbes.length, authorizedPOSTs: remote.posts.length,
    modeledEffects: remote.ledger.size, deniedWorkerPOSTs: 0, syntheticAssertionRejections: remote.rejections }));
}

test("packed CORE-only merchant application under real wall-clock outages", { concurrency: true }, async t => {
  await Promise.all([
    t.test("75-second context outage", sub => exercise(sub, "app_medium", 75_000)),
    t.test("200-second context outage", sub => exercise(sub, "app_long", 200_000)),
  ]);
});
