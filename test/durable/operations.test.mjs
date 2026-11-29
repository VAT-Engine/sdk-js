import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import process from "node:process";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { createDurableQueue, createDurableWorker } from "@vat-engine/durable";
import { createPostgresStorage } from "@vat-engine/durable-postgres";
import { fixtureWireV2 } from "./fixture-wire.mjs";

const fixtures = JSON.parse(readFileSync("cases.json", "utf8"));
const vectors = new Map(fixtures.vectors.map(vector => [vector.id, vector]));
const contextId = fixtures.bindings["merchant-a"].contextId;
const connection = {
  host: "127.0.0.1", port: Number(process.env.DURABLE_TEST_PORT), user: "postgres",
  password: "integration-only", connectionTimeoutMillis: 1500,
};
const container = process.env.DURABLE_TEST_CONTAINER;
assert.match(container, /^[a-f0-9]{64}$/u);
const sensitive = /synthetic-key|ctx_|fixture-order|external_order_id|taxable_amount_minor|credentialRef|evidenceId|sourceProfileId/u;

const execution = {
  jobAgeMs: 60_000, postPermits: 4, preflightStarts: 8, retryFloorMs: 100, backoffCapMs: 250,
  invocationMs: 1800, preflightMs: 700, permitReconcileMs: 600, leaseMs: 3000, renewalMs: 400,
  leaseMarginMs: 150, concurrency: 1,
};

function input(vector, saleJobId) {
  const body = JSON.parse(vectors.get(vector).inputBodyUtf8, (_key, value, token) =>
    typeof value === "number" && !Number.isSafeInteger(value) ? BigInt(token.source) : value);
  return saleJobId === undefined ? body : { ...body, saleJobId };
}

const operatorAction = () => ({ actionId: randomUUID(), actorId: randomUUID(), evidenceId: randomUUID() });
const target = (binding, job) => ({ bindingId: binding.id, jobId: job.jobId });
const code = code => ({ name: "DurableError", code });

async function eventually(observe, maxMs = 10_000) {
  const until = performance.now() + maxMs;
  do {
    const result = await observe();
    if (result) return result;
    await delay(20);
  } while (performance.now() < until);
  assert.fail("Timed out waiting for persisted result");
}

async function database(t, name) {
  const admin = new pg.Pool({ ...connection, database: "app_durable" });
  try {
    await admin.query("CREATE DATABASE " + name);
  } finally {
    await admin.end();
  }
  const pool = new pg.Pool({ ...connection, database: name });
  t.after(() => pool.end());
  return pool;
}

async function peer(t, handler, preflight = () => ["full"]) {
  const posts = [];
  const errors = [];
  const server = createServer({ key: readFileSync("worker-key.pem"), cert: readFileSync("worker-cert.pem") },
    async (req, res) => {
      try {
        res.setHeader("X-VAT-Environment", "production");
        res.setHeader("Content-Type", "application/json");
        if (req.method === "GET" && req.url === "/qualify/v1/auth/context") {
          res.setHeader("Cache-Control", "no-store");
          res.end(JSON.stringify({ context_id: contextId, environment: "production", scopes: preflight() }));
          return;
        }
        assert.equal(req.method, "POST");
        assert.equal(req.url, "/qualify/v1/supplies");
        assert.equal(req.headers["x-vat-expected-context"], contextId);
        const buffers = [];
        for await (const chunk of req) buffers.push(chunk);
        const data = Buffer.concat(buffers).toString("utf8");
        posts.push(data);
        await handler(res, data, posts.length);
      } catch (error) {
        errors.push(error);
        res.destroy();
      }
    });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    assert.deepEqual(errors, []);
  });
  return { posts, baseUrl: "https://127.0.0.1:" + server.address().port + "/qualify" };
}

function accept(res, vector, result = "accepted") {
  const { status, bodyUtf8 } = vectors.get(vector).responses[result];
  res.writeHead(status);
  res.end(bodyUtf8);
}

function start(t, storage, binding, options = {}) {
  const worker = createDurableWorker(storage, { bindingIds: [binding.id], execution,
    pollMs: 25, resolveCredential: () => "synthetic-key", ...options });
  worker.start();
  t.after(() => worker.stop(500));
  return worker;
}

function enroll(queue, remote) {
  return queue.enrollBinding({ baseUrl: remote.baseUrl, contextId, environment: "production",
    credentialRef: "ref:fixture/operations", maxRetainedJobs: 25 });
}

async function state(ops, key, expected) {
  return eventually(async () => {
    const status = await ops.inspect(key);
    return status?.state === expected && status;
  });
}

function docker(args, input) {
  const result = spawnSync("docker", args, { input, timeout: 15_000, maxBuffer: 8 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr.toString("utf8"));
  return result.stdout;
}

function packageInfo(directory = ".") {
  return ["durable", "postgres"].map(name => {
    const [{ filename, version }] = JSON.parse(readFileSync(directory + "/" + name + "-pack.json"));
    return `${filename} (${version}) sha256=` +
      createHash("sha256").update(readFileSync(directory + "/" + filename)).digest("hex");
  });
}

async function receiptEvidence(pool, key, vector, attemptIndex = 0) {
  const { rows } = await pool.query(`SELECT id AS "attemptId", request_digest AS "requestSha256"
    FROM vat_durable.dispatch_attempt WHERE (binding_id,job_id)=($1,$2) ORDER BY lease_epoch`,
  [key.bindingId, key.jobId]);
  const { status, bodyUtf8 } = vectors.get(vector).responses.accepted;
  const body = JSON.parse(bodyUtf8);
  return { ...key, ...rows[attemptIndex], receipt: { id: body.id, httpStatus: status, result: body.result,
    sourceProfileId: body.source_profile_id, revision: body.event_version, eventType: body.event_type,
    supplyDate: body.supply_date } };
}

test("packed A → B upgrade preserves local identity, original wire, duplicate UUID and refund", async t => {
  const name = "app_upgrade";
  const pool = await database(t, name);
  const storage = createPostgresStorage(pool);
  t.diagnostic(packageInfo("previous").join(" · "));
  t.diagnostic(packageInfo().join(" · "));
  const effects = new Map();
  let dropResponse;
  const remote = await peer(t, (res, bytes, count) => {
    switch (count) {
      case 1:
        assert.equal(bytes, vectors.get("sale").frozen.bodyUtf8);
        effects.set("sale", JSON.parse(vectors.get("sale").responses.accepted.bodyUtf8).id);
        dropResponse = () => res.destroy();
        break;
      case 2:
        assert.equal(bytes, remote.posts[0]);
        accept(res, "sale", "duplicate");
        break;
      case 3:
        assert.equal(JSON.parse(bytes).original_supply_event_id, effects.get("sale"));
        effects.set("refund", JSON.parse(vectors.get("refund").responses.accepted.bodyUtf8).id);
        accept(res, "refund");
        break;
      default: assert.fail("Unexpected dispatch");
    }
  });
  const initialized = spawnSync(process.execPath, ["previous/process-upgrade.mjs", "initialize", name, remote.baseUrl],
    { encoding: "utf8", timeout: 15_000 });
  assert.equal(initialized.status, 0, initialized.stderr);
  const binding = JSON.parse(initialized.stdout);
  const scope = { id: "upgrade-synthetic", bindingId: binding.id, contractSha256: fixtures.contractSha256, windowMs: 30_000 };
  const legacy = spawn(process.execPath, ["previous/process-worker.mjs", binding.id, name,
    JSON.stringify(execution), JSON.stringify(scope)], { stdio: "ignore" });
  const stopped = once(legacy, "exit");
  t.after(() => { if (legacy.exitCode === null) legacy.kill("SIGKILL"); });
  await eventually(() => dropResponse);
  await assert.rejects(storage.migrate(), code("operation_conflict"));
  dropResponse();
  legacy.kill("SIGKILL");
  await stopped;
  const { id: jobId, envelope } = (await pool.query("SELECT id,envelope FROM vat_durable.job")).rows[0];
  assert.equal(envelope.serializerVersion, 1);
  assert.notEqual(envelope.frozen.bodyUtf8, fixtureWireV2(envelope.frozen.bodyUtf8));
  await eventually(async () => (await pool.query("SELECT coalesce(lease_until <= clock_timestamp(), true) AS expired FROM vat_durable.job"))
    .rows[0].expired);

  const interrupted = spawn(process.execPath, ["process-upgrade.mjs", "interrupt", name], { stdio: ["ignore", "pipe", "pipe"] });
  const exited = once(interrupted, "exit");
  t.after(() => { if (interrupted.exitCode === null) interrupted.kill("SIGKILL"); });
  assert.equal(String((await once(interrupted.stdout, "data"))[0]).trim(), "migration-staged");
  interrupted.kill("SIGKILL");
  await exited;
  const key = target(binding, { jobId });
  function oldReader() {
    return spawnSync(process.execPath, ["previous/process-upgrade.mjs", "read", name, JSON.stringify(key)],
      { encoding: "utf8", timeout: 10_000 });
  }
  const rolledBack = oldReader();
  assert.equal(rolledBack.status, 0, rolledBack.stderr);
  assert.equal(JSON.parse(rolledBack.stdout).jobId, jobId);
  assert.equal((await pool.query("SELECT version FROM vat_durable.schema_version")).rows[0].version, 3);
  assert.equal(remote.posts.length, 1);

  await storage.migrate();
  assert.match(oldReader().stderr, /unsupported_storage/u);
  const oldClaim = spawnSync(process.execPath, ["previous/process-upgrade.mjs", "claim", name,
    JSON.stringify({ bindingIds: [binding.id], execution, continuation: scope })],
  { encoding: "utf8", timeout: 10_000 });
  assert.equal(oldClaim.status, 1);
  assert.match(oldClaim.stderr, /unsupported_storage/u);
  assert.equal(remote.posts.length, 1);
  const queue = createDurableQueue(storage);
  assert.equal((await queue.enqueue(binding.id, input("sale"))).jobId, jobId);
  assert.deepEqual((await storage.findJob(binding.id, jobId)).envelope, envelope);
  const altered = input("sale");
  altered.event.taxable_amount_minor = 33n;
  await assert.rejects(queue.enqueue(binding.id, altered), code("intent_conflict"));
  const refund = await queue.enqueue(binding.id, input("refund", jobId));
  assert.equal((await storage.findJob(binding.id, refund.jobId)).envelope.serializerVersion, 2);
  start(t, storage, binding, { continuation: scope });
  await state(storage.operations, target(binding, refund), "delivered");
  assert.equal((await queue.getJob(binding.id, jobId)).receipt.id, effects.get("sale"));
  assert.equal((await queue.getJob(binding.id, jobId)).receipt.result, "duplicate");
  assert.equal(remote.posts.length, 3);
  assert.equal(effects.size, 2);
  assert.deepEqual((await storage.findJob(binding.id, jobId)).envelope, envelope);
  await storage.operations.compact(key, operatorAction());
  assert.equal((await queue.enqueue(binding.id, input("sale"))).jobId, jobId);
});

test("bounded status, permanent rejection, audited one-shot replay, reconciliation and compaction", async t => {
  const pool = await database(t, "app_operations");
  const storage = createPostgresStorage(pool);
  await storage.migrate();
  const ops = storage.operations;
  const queue = createDurableQueue(storage);
  let phase = "unknown";
  let scope = ["read"];
  const remote = await peer(t, (res, bytes, count) => {
    if (phase === "unknown") {
      assert.equal(bytes, fixtureWireV2(vectors.get("sale").frozen.bodyUtf8));
      res.destroy();
    } else if (phase === "refund") {
      assert.equal(bytes, fixtureWireV2(vectors.get("refund").frozen.bodyUtf8));
      accept(res, "refund");
    } else if (phase === "reject") {
      res.writeHead(422);
      res.end("{}");
    } else {
      assert.fail("Unexpected POST " + count);
    }
  }, () => scope);
  const binding = await enroll(queue, remote);
  const sale = await queue.enqueue(binding.id, input("sale"));
  const key = target(binding, sale);
  const refund = await queue.enqueue(binding.id, input("refund", sale.jobId));
  assert.deepEqual(await ops.statistics(binding.id, 1).then(metrics => [metrics.sampled, metrics.truncated]), [1, true]);
  await assert.rejects(ops.statistics(binding.id, 10001), code("operation_conflict"));
  const firstPage = await ops.listJobs(binding.id, { limit: 1 });
  assert.equal(firstPage.jobs.length, 1);
  const secondPage = await ops.listJobs(binding.id, { after: firstPage.next, limit: 1 });
  assert.equal(secondPage.next, null);
  assert.deepEqual(new Set([...firstPage.jobs, ...secondPage.jobs].map(job => job.jobId)),
    new Set([sale.jobId, refund.jobId]));
  assert.doesNotMatch(JSON.stringify(firstPage), sensitive);
  const active = start(t, storage, binding);
  const paused = await state(ops, key, "needs_attention");
  assert.equal(paused.reason, "binding_rejected");
  assert.equal(remote.posts.length, 0);
  scope = ["full"];
  await ops.retry(key, operatorAction());
  await state(ops, key, "outcome_unknown");
  const evidence = await receiptEvidence(pool, key, "sale");
  const deadline = new Date(Date.now() + 15_000).toISOString();
  await assert.rejects(ops.retry(key, operatorAction()), code("operation_conflict"));
  await assert.rejects(ops.retry({ ...key, replay: { requestSha256: evidence.requestSha256,
    until: new Date(0).toISOString() } }, operatorAction()), code("operation_conflict"));
  await assert.rejects(ops.retry({ ...key, replay: { requestSha256: "a".repeat(64), until: deadline } },
    operatorAction()), code("operation_conflict"));
  const action = operatorAction();
  const retry = { ...key, replay: { requestSha256: evidence.requestSha256, until: deadline } };
  await ops.retry(retry, action);
  await ops.retry(retry, action);
  await assert.rejects(ops.retry({ ...retry, replay: { ...retry.replay, until: new Date().toISOString() } }, action),
    code("operation_conflict"));
  assert.equal((await state(ops, key, "outcome_unknown")).postPermits, 2);
  assert.deepEqual(remote.posts, [remote.posts[0], remote.posts[0]]);
  assert.equal((await ops.inspect(target(binding, refund))).state, "waiting_dependency");
  await assert.rejects(ops.reconcile({ ...evidence, requestSha256: "b".repeat(64) }, operatorAction()),
    code("operation_conflict"));
  await assert.rejects(ops.reconcile({ ...evidence, receipt: { ...evidence.receipt, supplyDate: "2025-01-01" } },
    operatorAction()), code("corrupt_record"));
  await active.stop(1000);
  phase = "refund";
  const reconciliation = operatorAction();
  await ops.reconcile(evidence, reconciliation);
  await ops.reconcile(evidence, reconciliation);
  await ops.compact(key, operatorAction());
  const original = await storage.findJob(binding.id, sale.jobId);
  assert.equal(original.envelope.bodyUtf8, null);
  assert.equal(original.envelope.canonicalIntent, null);
  assert.equal(original.envelope.frozen, null);
  assert.equal(original.compactedIntegrity.version, 1);
  assert.equal((await queue.enqueue(binding.id, input("sale"))).jobId, sale.jobId);
  const below = input("sale");
  below.event.event_version = 1n;
  await assert.rejects(queue.enqueue(binding.id, below), code("ordering_conflict"));
  const ids = [binding.id, sale.jobId];
  for (const [sql, restore] of [
    ["UPDATE vat_durable.job SET currency='GBP' WHERE (binding_id,id)=($1,$2)",
      "UPDATE vat_durable.job SET currency='EUR' WHERE (binding_id,id)=($1,$2)"],
    ["UPDATE vat_durable.job SET compacted_request_sha256=repeat('b',64) WHERE (binding_id,id)=($1,$2)",
      "UPDATE vat_durable.job SET compacted_request_sha256=$3 WHERE (binding_id,id)=($1,$2)"],
    ["UPDATE vat_durable.receipt SET remote_id=gen_random_uuid() WHERE (binding_id,job_id)=($1,$2)",
      "UPDATE vat_durable.receipt SET remote_id=$3 WHERE (binding_id,job_id)=($1,$2)"],
    ["UPDATE vat_durable.job SET revision=revision+1 WHERE (binding_id,id)=($1,$2)",
      "UPDATE vat_durable.job SET revision=revision-1 WHERE (binding_id,id)=($1,$2)"],
  ]) {
    await pool.query(sql, ids);
    assert.equal((await ops.inspect(key)).state, "quarantined");
    await assert.rejects(queue.enqueue(binding.id, input("refund", sale.jobId)), code("corrupt_record"));
    const restoredField = restore.includes("remote_id") ? evidence.receipt.id : original.compactedIntegrity.requestSha256;
    await pool.query(restore, restore.includes("$3") ? [...ids, restoredField] : ids);
  }
  assert.equal(remote.posts.length, 2);
  start(t, storage, binding);
  await state(ops, target(binding, refund), "delivered");
  assert.equal(remote.posts.length, 3);
  phase = "reject";
  const independent = await queue.enqueue(binding.id, input("sale-independent"));
  const rejected = target(binding, independent);
  assert.equal((await state(ops, rejected, "needs_attention")).reason, "remote_rejected");
  await assert.rejects(ops.retry(rejected, operatorAction()), code("operation_conflict"));
  const stats = await ops.statistics(binding.id);
  assert.equal(stats.permanentFailures, 1);
  assert.equal(stats.states.delivered, 2);
  assert.equal(stats.requiresReconciliation, 0);
  assert.doesNotMatch(JSON.stringify({ stats, status: await ops.inspect(key) }), sensitive);
  assert.equal((await pool.query("SELECT count(*)::int AS total FROM vat_durable.operator_action")).rows[0].total, 4);
  assert.equal(remote.posts.length, 4);
  await assert.rejects(ops.quarantine(rejected, operatorAction()), code("operation_conflict"));
  const prior = (await storage.findJob(binding.id, independent.jobId)).envelope;
  const altered = { ...prior, serializerVersion: 99 };
  await pool.query("UPDATE vat_durable.job SET envelope=$2 WHERE id=$1", [independent.jobId, altered]);
  await ops.quarantine(rejected, operatorAction());
  const held = await storage.findJob(binding.id, independent.jobId);
  assert.equal(held.state, "quarantined");
  assert.deepEqual(held.envelope, altered);
  assert.equal((await ops.inspect(rejected)).reason, "unsupported_record");
  assert.equal(remote.posts.length, 4);
});

test("pg_dump and pg_restore hold the queue, fence stale leases and reconcile confirmed post-snapshot effects", async t => {
  const pool = await database(t, "app_backup");
  const restored = await database(t, "app_restored");
  const source = createPostgresStorage(pool);
  await source.migrate();
  const queue = createDurableQueue(source);
  const effects = new Set();
  let commitSale;
  const mayCommit = new Promise(resolve => { commitSale = resolve; });
  const remote = await peer(t, async (res, bytes, count) => {
    if (count === 1) {
      await mayCommit;
      effects.add("sale");
      accept(res, "sale");
    } else {
      assert.equal(count, 2);
      assert.equal(JSON.parse(bytes).original_supply_event_id,
        JSON.parse(vectors.get("sale").responses.accepted.bodyUtf8).id);
      effects.add("refund");
      accept(res, "refund");
    }
  });
  const binding = await enroll(queue, remote);
  const sale = await queue.enqueue(binding.id, input("sale"));
  const saleKey = target(binding, sale);
  const refund = await queue.enqueue(binding.id, input("refund", sale.jobId));
  const refundKey = target(binding, refund);
  const missing = input("sale-independent");
  delete missing.event.dispatch_country;
  const paused = await queue.enqueue(binding.id, missing);
  assert.equal(paused.state, "needs_attention");
  const pausedKey = target(binding, paused);
  const worker = start(t, source, binding);
  await eventually(() => remote.posts.length === 1);
  const lease = (await pool.query(`SELECT j.lease_owner AS owner,j.lease_epoch::text AS epoch,v.generation
    FROM vat_durable.job j CROSS JOIN vat_durable.schema_version v WHERE j.id=$1`, [sale.jobId])).rows[0];
  const backup = docker(["exec", container, "pg_dump", "-U", "postgres", "-Fc", "-d", "app_backup"]);
  assert.ok(backup.length > 2000);
  t.diagnostic("Synthetic PostgreSQL backup sha256=" + createHash("sha256").update(backup).digest("hex"));
  assert.equal(effects.size, 0);
  // Application isolates the original sender before activating the restored primary.
  const draining = worker.stop(1600);
  commitSale();
  await draining;
  assert.equal(effects.size, 1);
  assert.equal((await queue.getJob(binding.id, sale.jobId)).state, "delivered");
  const evidence = await receiptEvidence(pool, saleKey, "sale");

  docker(["exec", "-i", container, "pg_restore", "-U", "postgres", "--exit-on-error", "--single-transaction",
    "-d", "app_restored"], backup);
  const recovered = createPostgresStorage(restored);
  const ops = recovered.operations;
  const action = operatorAction();
  await ops.beginRecovery(action);
  await ops.beginRecovery(action);
  const workerScope = { bindingIds: [binding.id], execution, continuation: undefined };
  assert.equal((await ops.statistics(binding.id)).dispatchPaused, true);
  assert.equal(await recovered.claimDue(workerScope), null);
  assert.equal(await recovered.renew({ ...saleKey, ...lease }, workerScope), false);
  assert.equal(await recovered.finish({ ...saleKey, ...lease }, workerScope, {
    kind: "delivered", receipt: evidence.receipt, attemptId: evidence.attemptId,
  }), false);
  assert.equal((await ops.inspect(saleKey)).reason, "recovery_required");
  await assert.rejects(createDurableQueue(recovered).enqueue(binding.id, input("sale")), code("recovery_required"));
  await assert.rejects(ops.completeRecovery(action.actionId, operatorAction()), code("operation_conflict"));
  await ops.reconcile(evidence, operatorAction());
  const delivered = await createDurableQueue(recovered).getJob(binding.id, sale.jobId);
  assert.equal(delivered.receipt.id, evidence.receipt.id);
  await ops.reviewRestoredJob(refundKey, "verified_unsent", operatorAction());
  assert.equal((await ops.inspect(pausedKey)).reason, "recovery_required");
  await ops.reviewRestoredJob(pausedKey, "verified_unsent", operatorAction());
  assert.equal((await ops.inspect(pausedKey)).reason, "historical_facts_missing");
  assert.equal(remote.posts.length, 1);
  await ops.completeRecovery(action.actionId, operatorAction());
  assert.equal((await ops.statistics(binding.id)).dispatchPaused, false);
  assert.equal(await recovered.renew({ ...saleKey, ...lease }, workerScope), false);
  assert.equal(await recovered.reconcileDispatch({ ...saleKey, ...lease }, workerScope,
    { id: evidence.attemptId, requestSha256: evidence.requestSha256 }, 500).then(result => result.kind), "blocked");
  start(t, recovered, binding);
  await state(ops, refundKey, "delivered");
  assert.equal(remote.posts.length, 2);
  assert.equal(effects.size, 2);
});

function promiseGate() {
  let open;
  const wait = new Promise(resolve => { open = resolve; });
  return { wait, open };
}

function alterQueries(pool, query) {
  return createPostgresStorage({
    async connect() {
      const client = await pool.connect();
      return { query: (sql, params) => query(client, sql, params), release: destroy => client.release(destroy) };
    },
  });
}

async function retainedHistory(pool, key) {
  const { rows } = await pool.query(`SELECT jsonb_build_object(
    'receipt', (SELECT to_jsonb(r) FROM vat_durable.receipt r WHERE (r.binding_id,r.job_id)=($1,$2)),
    'attempts', (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.lease_epoch) FROM vat_durable.dispatch_attempt a
      WHERE (a.binding_id,a.job_id)=($1,$2))) AS evidence`, [key.bindingId, key.jobId]);
  return rows[0].evidence;
}

test("compacted identity quarantine fences concurrent admission, restart and restore", async t => {
  const name = "app_admission_hold";
  const pool = await database(t, name);
  const restored = await database(t, "app_admission_restored");
  const storage = createPostgresStorage(pool);
  await storage.migrate();
  const queue = createDurableQueue(storage);
  const remote = await peer(t, res => accept(res, "sale"));
  const binding = await enroll(queue, remote);
  const sale = await queue.enqueue(binding.id, input("sale"));
  const key = target(binding, sale);
  const worker = start(t, storage, binding);
  await state(storage.operations, key, "delivered");
  await worker.stop(1000);
  await storage.operations.compact(key, operatorAction());
  const history = await retainedHistory(pool, key);
  const oldOrder = input("sale").event.external_order_id.trim();
  await pool.query("UPDATE vat_durable.series SET external_order_id='fixture-corrupted-lookup' WHERE binding_id=$1", [binding.id]);
  assert.equal((await storage.operations.inspect(key)).reason, "corrupt_record");

  const commitReached = promiseGate();
  const commitAllowed = promiseGate();
  const quarantine = alterQueries(pool, async (client, sql, params) => {
    if (sql === "COMMIT") {
      commitReached.open();
      await commitAllowed.wait;
    }
    return client.query(sql, params);
  });
  const action = operatorAction();
  const holding = quarantine.operations.quarantine(key, action);
  t.after(() => commitAllowed.open());
  try {
    await Promise.race([commitReached.wait, holding]);
    const competing = Promise.allSettled(Array.from({ length: 4 }, () => queue.enqueue(binding.id, input("sale"))));
    await eventually(async () => (await pool.query(`SELECT count(*)::int AS blocked FROM pg_stat_activity
      WHERE datname=current_database() AND wait_event_type='Lock'
      AND query LIKE 'SELECT held FROM vat_durable.admission_guard%FOR SHARE'`)).rows[0].blocked === 4);
    // A separate binding can admit and deliver while the quarantine transaction holds the first binding's guard.
    const otherRemote = await peer(t, res => accept(res, "sale"));
    const other = await enroll(queue, otherRemote);
    const unrelated = await queue.enqueue(other.id, input("sale"));
    const otherWorker = start(t, storage, other);
    await state(storage.operations, target(other, unrelated), "delivered");
    await otherWorker.stop(500);
    assert.equal(otherRemote.posts.length, 1);
    commitAllowed.open();
    await holding;
    for (const result of await competing) {
      assert.equal(result.status, "rejected");
      assert.equal(result.reason.code, "admission_held");
    }
  } finally {
    commitAllowed.open();
    await holding;
  }

  await assert.rejects(queue.enqueue(binding.id, input("sale")), code("admission_held"));
  assert.equal((await storage.operations.statistics(binding.id)).admissionHeld, true);
  assert.deepEqual(await retainedHistory(pool, key), history);
  assert.deepEqual((await pool.query(`SELECT
    (SELECT count(*)::int FROM vat_durable.job WHERE binding_id=$1) AS jobs,
    (SELECT count(*)::int FROM vat_durable.series WHERE binding_id=$1) AS series,
    (SELECT count(*)::int FROM vat_durable.operator_action WHERE kind='quarantine' AND id=$2) AS audit`,
  [binding.id, action.actionId])).rows[0], { jobs: 1, series: 1, audit: 1 });
  assert.equal(remote.posts.length, 1);
  const restarted = spawnSync(process.execPath, ["process-enqueue.mjs", binding.id, name], {
    input: vectors.get("sale").inputBodyUtf8, encoding: "utf8", timeout: 15_000,
  });
  assert.equal(restarted.status, 1);
  assert.match(restarted.stderr, /admission_held/u);
  await assert.rejects(storage.operations.releaseAdmissionHold(binding.id, operatorAction()), code("corrupt_record"));

  // Restore a snapshot containing the hold, then complete the independent global restore review.
  const backup = docker(["exec", container, "pg_dump", "-U", "postgres", "-Fc", "-d", name]);
  docker(["exec", "-i", container, "pg_restore", "-U", "postgres", "--exit-on-error", "--single-transaction",
    "-d", "app_admission_restored"], backup);
  const recovered = createPostgresStorage(restored);
  const recoveryAction = operatorAction();
  await recovered.operations.beginRecovery(recoveryAction);
  await recovered.operations.reviewRestoredJob(key, "hold", operatorAction());
  await recovered.operations.completeRecovery(recoveryAction.actionId, operatorAction());
  assert.equal((await recovered.operations.statistics(binding.id)).admissionHeld, true);
  await assert.rejects(createDurableQueue(recovered).enqueue(binding.id, input("sale")), code("admission_held"));
  assert.deepEqual(await retainedHistory(restored, key), history);

  // Synthetic equivalent of reconstructing the proven original key during evidenced reconciliation.
  await pool.query("UPDATE vat_durable.series SET external_order_id=$2 WHERE binding_id=$1", [binding.id, oldOrder]);
  const release = operatorAction();
  await storage.operations.releaseAdmissionHold(binding.id, release);
  await storage.operations.releaseAdmissionHold(binding.id, release);
  assert.equal((await storage.operations.statistics(binding.id)).admissionHeld, false);
  assert.equal((await storage.operations.inspect(key)).state, "quarantined");
  assert.deepEqual(await retainedHistory(pool, key), history);
  await assert.rejects(queue.enqueue(binding.id, input("sale")), code("corrupt_record"));
  assert.equal((await pool.query("SELECT count(*)::int AS jobs FROM vat_durable.job WHERE binding_id=$1",
    [binding.id])).rows[0].jobs, 1);
  assert.equal(remote.posts.length, 1);
});

test("oldest pending age uses PostgreSQL time and the same bounded sample as counts", async t => {
  const pool = await database(t, "app_pending_age");
  const storage = createPostgresStorage(pool);
  const queue = createDurableQueue(storage);
  await storage.migrate();
  const remote = await peer(t, res => accept(res, "sale"));
  const binding = await enroll(queue, remote);
  assert.equal((await storage.operations.statistics(binding.id)).oldestPendingAgeMs, null);
  const delivered = await queue.enqueue(binding.id, input("sale"));
  const worker = start(t, storage, binding);
  await state(storage.operations, target(binding, delivered), "delivered");
  await worker.stop(500);
  await pool.query("UPDATE vat_durable.job SET enqueued_at=clock_timestamp()-interval '2 days' WHERE id=$1", [delivered.jobId]);
  assert.equal((await storage.operations.statistics(binding.id)).oldestPendingAgeMs, null);

  await queue.enqueue(binding.id, input("sale-independent"));
  await queue.enqueue(binding.id, input("sale-newer"));
  const { rows: pending } = await pool.query("SELECT id FROM vat_durable.job WHERE state='queued' ORDER BY id");
  await pool.query(`UPDATE vat_durable.job SET enqueued_at=CASE WHEN id=$1
    THEN clock_timestamp()+interval '1 hour' ELSE clock_timestamp()-interval '3 hours' END WHERE state='queued'`,
  [pending[0].id]);
  const complete = await storage.operations.statistics(binding.id, 3);
  assert.equal(complete.truncated, false);
  assert.equal(complete.sampled, 3);
  assert.ok(complete.oldestPendingAgeMs >= 10_800_000 && complete.oldestPendingAgeMs < 10_810_000);
  const truncated = await storage.operations.statistics(binding.id, 1);
  assert.equal(truncated.truncated, true);
  assert.equal(truncated.sampled, 1);
  // The oldest pending job sorts after the other pending job, so it cannot be in this sample.
  const first = (await pool.query("SELECT state FROM vat_durable.job ORDER BY id LIMIT 1")).rows[0];
  assert.equal(truncated.oldestPendingAgeMs, first.state === "delivered" ? null : 0);
  await pool.query("UPDATE vat_durable.job SET state='quarantined' WHERE id=$1", [pending[1].id]);
  assert.ok((await storage.operations.statistics(binding.id)).oldestPendingAgeMs >= 10_800_000);
});

test("stale claim snapshots cannot overwrite a reconciled receipt or operator quarantine", async t => {
  const pool = await database(t, "app_claim_race");
  const storage = createPostgresStorage(pool);
  await storage.migrate();
  const queue = createDurableQueue(storage);
  for (const terminal of ["delivered", "quarantined"]) {
    const binding = await enroll(queue, { baseUrl: `https://fixture.invalid/${terminal}` });
    const job = await queue.enqueue(binding.id, input("sale"));
    const key = target(binding, job);
    const scope = { bindingIds: [binding.id], execution: { ...execution, postPermits: 1 }, continuation: undefined };
    const claim = await storage.claimDue(scope);
    assert.equal(await storage.startPreflight(claim.lease, scope), true);
    const attempt = { id: randomUUID(), requestSha256: claim.job.envelope.frozen.requestSha256 };
    assert.equal((await storage.beginDispatch(claim.lease, scope, attempt, 1000, 500)).kind, "confirmed");
    await pool.query(`UPDATE vat_durable.job SET lease_until=clock_timestamp()-interval '1 second'
      WHERE (binding_id,id)=($1,$2)`, [binding.id, job.jobId]);
    if (terminal === "quarantined") {
      await pool.query(`UPDATE vat_durable.job SET envelope=jsonb_set(envelope,'{serializerVersion}','99')
        WHERE id=$1`, [job.jobId]);
    }

    const blocker = await pool.connect();
    const connectionId = promiseGate();
    let sawStaleCandidate = false;
    const staged = alterQueries(pool, async (client, sql, args) => {
      const isCandidate = terminal === "delivered" ? sql.includes("FOR NO KEY UPDATE OF f SKIP LOCKED") :
        sql.includes("FOR UPDATE OF g SKIP LOCKED");
      if (!isCandidate) return client.query(sql, args);
      const { rows } = await client.query("SELECT pg_backend_pid() AS id");
      connectionId.open(rows[0].id);
      const result = await client.query("WITH claim_barrier AS MATERIALIZED (SELECT pg_advisory_xact_lock(41722, 1)) " +
        sql.replace("FROM vat_durable.job j", "FROM claim_barrier CROSS JOIN vat_durable.job j"), args);
      sawStaleCandidate = result.rows.length === 1;
      return result;
    });

    await blocker.query("SELECT pg_advisory_lock(41722, 1)");
    const pendingClaim = staged.claimDue(scope);
    let observed;
    const action = operatorAction();
    try {
      const pid = await connectionId.wait;
      await eventually(async () => (await pool.query(`SELECT 1 FROM pg_locks
        WHERE pid=$1 AND locktype='advisory' AND NOT granted`, [pid])).rows.length === 1);
      if (terminal === "delivered") {
        await storage.operations.reconcile(await receiptEvidence(pool, key, "sale"), action);
      } else {
        await storage.operations.quarantine(key, action);
      }
      observed = await retainedHistory(pool, key);
    } finally {
      await blocker.query("SELECT pg_advisory_unlock(41722, 1)");
      blocker.release();
    }
    assert.equal(await pendingClaim, null);
    if (terminal === "delivered") assert.equal(sawStaleCandidate, true);
    assert.equal((await storage.operations.inspect(key)).state, terminal);
    assert.deepEqual(await retainedHistory(pool, key), observed);
    assert.equal((await pool.query("SELECT count(*)::int AS total FROM vat_durable.operator_action WHERE id=$1",
      [action.actionId])).rows[0].total, 1);
  }
});
