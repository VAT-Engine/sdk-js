import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import process from "node:process";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { URL } from "node:url";
import { TextDecoder } from "node:util";
import pg from "pg";
import { fixtureWireV2 } from "./fixture-wire.mjs";
import { DurableError, createDurableQueue, durableExecutionDefaults } from "@vat-engine/durable";
import { createPostgresStorage } from "@vat-engine/durable-postgres";

const fixtures = JSON.parse(readFileSync(new URL("./cases.json", import.meta.url), "utf8"));
const vectors = new Map(fixtures.vectors.map(vector => [vector.id, vector]));
const options = {
  host: "127.0.0.1", port: Number(process.env.DURABLE_TEST_PORT), user: "postgres",
  password: "integration-only", database: "app_durable", connectionTimeoutMillis: 1500,
};
const container = process.env.DURABLE_TEST_CONTAINER;
assert.match(container, /^[0-9a-f]{64}$/u);
assert.ok(options.port >= 1024);
let pool = new pg.Pool(options);
const storage = createPostgresStorage({ connect: () => pool.connect() });
const queue = createDurableQueue(storage);
const localIds = new Map();
const code = value => error => error instanceof DurableError && error.code === value &&
  !Object.hasOwn(error, "cause") && !/postgres|fixture-order|ctx_/.test(error.message);

function readBody(id) {
  const vector = vectors.get(id);
  assert.ok(vector, id);
  return JSON.parse(vector.inputBodyUtf8, (_key, value, context) =>
    typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value) ? BigInt(context.source) : value);
}

function input(id, saleJobId) {
  const body = readBody(id);
  return saleJobId === undefined ? body : { ...body, saleJobId };
}

const enqueue = (binding, id, saleJobId) => queue.enqueue(binding.id, input(id, saleJobId));
const enrolled = async (alias, maxRetainedJobs = 100) => {
  const contextId = "ctx_" + createHash("sha256").update(alias).digest("hex");
  const identity = alias === "merchant-a" ? fixtures.bindings[alias] : { ...fixtures.bindings["merchant-a"], contextId };
  return queue.enrollBinding({ ...identity, credentialRef: "ref:fixture/" + alias, maxRetainedJobs });
};

async function ready() {
  for (let i = 0; i < 60; i++) {
    try {
      const { rows } = await pool.query("SELECT current_setting('server_version') AS version");
      return rows[0].version;
    } catch {
      await delay(250);
    }
  }
  assert.fail("Disposable PostgreSQL failed to become ready");
}

async function jobRow(bindingId, jobId) {
  const { rows } = await pool.query(`SELECT j.*, s.family_id, s.anchor_job_id, s.external_order_id,
    s.external_line_id, nullif(s.external_event_id, '') AS external_event_id FROM vat_durable.job j JOIN vat_durable.series s
    ON (j.binding_id, j.series_id) = (s.binding_id, s.id) WHERE (j.binding_id, j.id) = ($1,$2)`, [bindingId, jobId]);
  assert.equal(rows.length, 1);
  return rows[0];
}

async function count(binding) {
  const { rows: [row] } = await pool.query(`SELECT count(*)::int AS jobs,
    (SELECT count(*)::int FROM vat_durable.series WHERE binding_id = $1) AS series
    FROM vat_durable.job WHERE binding_id = $1`, [binding.id]);
  return row;
}

function alteredPool(query, released = () => {}) {
  return {
    async connect() {
      const client = await pool.connect();
      return {
        query: (sql, parameters) => query(client, sql, parameters),
        release(destroy) { released(destroy); client.release(destroy); },
      };
    },
  };
}

async function setOwnedTimeouts(client, lock = "5s", statement = "15s") {
  await client.query("SELECT set_config('lock_timeout', $1, true), set_config('statement_timeout', $2, true)",
    [lock, statement]);
}

async function ownedTimeouts(client) {
  const { rows } = await client.query(`SELECT name, setting FROM pg_catalog.pg_settings
    WHERE name IN ('lock_timeout', 'statement_timeout')`);
  return Object.fromEntries(rows.map(({ name, setting }) => [name, Number(setting)]));
}

function runChild(binding, vector, captured = vectors.get(vector).inputBodyUtf8) {
  const result = spawnSync(process.execPath, ["process-enqueue.mjs", binding.id], {
    input: captured, encoding: "utf8", timeout: 15000,
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  return JSON.parse(result.stdout);
}

test("packed PostgreSQL 18 durable enqueue", async t => {
  let network = 0;
  t.mock.method(globalThis, "fetch", async () => {
    network++;
    throw new Error("Unexpected HTTP dispatch");
  });
  t.after(async () => {
    assert.equal(network, 0);
    await pool.end();
  });
  const version = await ready();
  assert.match(version, /^18\.7\b/u);
  t.diagnostic("PostgreSQL " + version);

  await t.test("isolated npm archives and synchronous ESM/CJS entry points", () => {
    const require = createRequire(import.meta.url);
    assert.equal(require("@vat-engine/durable").createDurableQueue, createDurableQueue);
    assert.equal(require("@vat-engine/durable-postgres").createPostgresStorage, createPostgresStorage);
    for (const [metadata, runtime, names] of [
      ["durable-pack.json", /^dist\/(packages\/durable\/src|src)\/.+\.(js|d\.ts)$/u,
        ["dist/packages/durable/src/index.js", "dist/packages/durable/src/storage.js"]],
      ["postgres-pack.json", /^dist\/[a-z-]+\.(js|d\.ts)$/u, ["dist/index.js", "dist/migration.js"]],
    ]) {
      const [pack] = JSON.parse(readFileSync(metadata, "utf8"));
      const paths = new Set(pack.files.map(file => file.path));
      for (const name of ["LICENSE", "README.md", "CHANGELOG.md", "package.json", ...names]) {
        assert.ok(paths.delete(name), name);
      }
      for (const path of paths) assert.match(path, runtime);
      t.diagnostic(pack.name + " sha256=" + createHash("sha256").update(readFileSync(pack.filename)).digest("hex"));
    }
  });

  await t.test("transactional migration rollback, concurrent installation and incompatible versions", async () => {
    const fault = createPostgresStorage(alteredPool(async (client, sql, parameters) => {
      const result = await client.query(sql, parameters);
      if (sql.includes("CREATE SCHEMA vat_durable")) throw new Error("Injected migration interruption");
      return result;
    }));
    await assert.rejects(fault.migrate(), code("storage_unavailable"));
    assert.equal((await pool.query("SELECT to_regnamespace('vat_durable') AS schema")).rows[0].schema, null);
    await Promise.all([storage.migrate(), storage.migrate()]);
    await pool.query("UPDATE vat_durable.schema_version SET version = 6");
    try {
      await assert.rejects(storage.migrate(), code("unsupported_storage"));
      await assert.rejects(enrolled("unsupported"), code("unsupported_storage"));
    } finally {
      await pool.query("UPDATE vat_durable.schema_version SET version = 5");
    }
  });

  // Node 24.0.0 queues subtests without returning a completion promise.
  let binding;
  await t.test("trusted enrollment is explicit, idempotent and isolated by origin and context", async () => {
    binding = await enrolled("merchant-a");
    assert.deepEqual(binding, await enrolled("merchant-a"));
    await assert.rejects(queue.enrollBinding({ ...binding, credentialRef: "ref:another-key" }), code("binding_conflict"));
    for (const changes of [
      { baseUrl: "http://sdk-fixture.invalid/qa" },
      { baseUrl: "https://user:password@sdk-fixture.invalid/" },
      { baseUrl: "https://sdk-fixture.invalid/a/../qa" },
      { contextId: "untrusted" }, { environment: "sandbox" }, { credentialRef: "raw-credential" },
    ]) {
      await assert.rejects(queue.enrollBinding({ ...binding, ...changes }), code("invalid_binding"));
    }
    const other = await queue.enrollBinding({ ...binding, baseUrl: "https://sdk-fixture.invalid/other" });
    assert.notEqual(other.id, binding.id);
    await assert.rejects(queue.getJob("00000000-0000-0000-0000-000000000001", other.id), code("binding_not_found"));
  });

  await t.test("offline process restart, immediate database restart and golden frozen bytes", async () => {
    const result = runChild(binding, "sale");
    localIds.set("sale-job", result.jobId);
    await pool.end();
    const restart = spawnSync("docker", ["restart", "--time", "0", container], { timeout: 15000, encoding: "utf8" });
    assert.equal(restart.status, 0, restart.stderr || restart.error?.message);
    const mapping = spawnSync("docker", ["port", container, "5432/tcp"], { timeout: 5000, encoding: "utf8" });
    assert.equal(mapping.status, 0);
    assert.match(mapping.stdout.trim(), /^127\.0\.0\.1:[0-9]+$/u);
    process.env.DURABLE_TEST_PORT = mapping.stdout.trim().split(":")[1];
    options.port = Number(process.env.DURABLE_TEST_PORT);
    pool = new pg.Pool(options);
    await ready();
    assert.deepEqual(runChild(binding, "sale-padded"), result);
    const { envelope } = await jobRow(binding.id, result.jobId);
    const vector = vectors.get("sale");
    assert.equal(envelope.intentSha256, vector.intentSha256);
    const expected = fixtureWireV2(vector.inputBodyUtf8);
    assert.equal(envelope.serializerVersion, 2);
    assert.equal(envelope.bodyUtf8, expected);
    assert.equal(envelope.frozen.bodyUtf8, expected);
    assert.equal(envelope.frozen.bodySha256, createHash("sha256").update(expected).digest("hex"));
    assert.deepEqual(await count(binding), { jobs: 1, series: 1 });
  });

  await t.test("concurrent identity coalescing and competing payloads", async () => {
    const own = await enrolled("concurrent");
    const equal = await Promise.all(Array.from({ length: 24 }, (_, i) => enqueue(own, i % 2 ? "sale" : "sale-padded")));
    assert.equal(new Set(equal.map(x => x.jobId)).size, 1);
    assert.deepEqual(await count(own), { jobs: 1, series: 1 });
    assert.notEqual(equal[0].jobId, localIds.get("sale-job"));
    assert.equal(await queue.getJob(own.id, localIds.get("sale-job")), null);
    await assert.rejects(enqueue(own, "same-revision-changed"), code("intent_conflict"));
    await assert.rejects(enqueue(own, "same-revision-null"), code("intent_conflict"));
    await assert.rejects(enqueue(own, "same-revision-omitted"), code("intent_conflict"));
    const competitor = await enrolled("competing");
    const results = await Promise.allSettled([enqueue(competitor, "sale"), enqueue(competitor, "same-revision-changed")]);
    assert.equal(results.filter(x => x.status === "fulfilled").length, 1);
    assert.ok(code("intent_conflict")(results.find(x => x.status === "rejected").reason));
    assert.deepEqual(await count(competitor), { jobs: 1, series: 1 });
  });

  await t.test("reference corpus across all three fields and exact int64 boundaries", async () => {
    const own = await enrolled("references", 1000);
    const sale = await enqueue(own, "sale");
    for (const fixture of fixtures.referenceCases) {
      for (const field of fixture.fields) {
        const testInput = fixture.input;
        if (testInput.kind === "utf8_hex") {
          // JavaScript calls carry decoded strings. Reject malformed input before a string can be formed.
          assert.throws(() => new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(testInput.hex, "hex")));
          continue;
        }
        const value = testInput.kind === "repeat" ? testInput.unit.repeat(testInput.count) :
          testInput.kind === "absent" ? undefined : testInput.kind === "null" ? null :
          testInput.kind === "utf16_units" ? String.fromCharCode(...testInput.units) : testInput.text;
        const correction = field === "external_event_id" && fixture.eventType !== "sale";
        const candidate = input(correction ? "refund" : "sale", correction ? sale.jobId : undefined);
        candidate.event.external_order_id = "normalize-" + fixture.id + "-" + field;
        candidate.event[field] = value;
        const label = fixture.id + " " + field;
        if (fixture.expect.outcome === "invalid") {
          await assert.rejects(queue.enqueue(own.id, candidate), code("invalid_intent"), label);
        } else {
          const job = await queue.enqueue(own.id, candidate);
          const row = await jobRow(own.id, job.jobId);
          assert.equal(row[field], fixture.expect.normalized ?? null, label);
        }
      }
    }
    const maximal = input("sale");
    maximal.event.event_version = 9223372036854775807n;
    maximal.event.taxable_amount_minor = -9223372036854775808n;
    const result = await queue.enqueue(own.id, maximal);
    const row = await jobRow(own.id, result.jobId);
    assert.equal(row.revision, "9223372036854775807");
    assert.match(row.envelope.bodyUtf8, /"taxable_amount_minor":-9223372036854775808/u);
    for (const invalid of [9223372036854775808n, 0n, -1n, 9007199254740992]) {
      maximal.event.event_version = invalid;
      await assert.rejects(queue.enqueue(own.id, maximal), code("invalid_intent"));
    }
    for (const invalid of ["01", "9223372036854775808", "-1", "0"]) {
      await assert.rejects(queue.enqueue(own.id, { ...input("sale"), source_profile_id: invalid }), code("invalid_intent"));
    }
    const missing = input("sale-unverified-profile-default");
    missing.event.external_order_id = "missing-profile-facts";
    assert.equal((await queue.enqueue(own.id, missing)).state, "needs_attention");
  });

  await t.test("historical countries stay explicit across a Source Profile default change", async () => {
    const own = await enrolled("historical-facts");
    // Synthetic Source Profile state. The enqueue API must stay independent of these defaults.
    await pool.query("CREATE TABLE app_source_profile (supplier text, dispatch text); INSERT INTO app_source_profile VALUES ('DE','DE')");
    const retained = [];
    for (const field of ["supplier_establishment_country", "dispatch_country"]) {
      for (const [n, value, state] of [
        [0, undefined, "needs_attention"], [1, " \t", "needs_attention"],
        [2, "\u0085\u2003", "needs_attention"], [3, "\u00a0\u3000", "needs_attention"],
        [4, "FR", "queued"], [5, "de", "queued"], [6, "ıt", "queued"],
      ]) {
        const candidate = input("sale");
        candidate.event.external_order_id = field + "-" + n;
        candidate.event[field] = value;
        const job = await queue.enqueue(own.id, candidate);
        const { envelope } = await jobRow(own.id, job.jobId);
        assert.equal(job.state, state);
        assert.equal(JSON.parse(envelope.bodyUtf8).event[field], value);
        assert.equal(envelope.frozen?.bodyUtf8, state === "queued" ? envelope.bodyUtf8 : undefined);
        retained.push({ candidate, job, envelope });
      }
      for (const value of ["ZZ", "D ", "\uFEFF ", "ß "]) {
        const candidate = input("sale");
        candidate.event[field] = value;
        await assert.rejects(queue.enqueue(own.id, candidate), code("invalid_intent"));
      }
    }
    await pool.query("UPDATE app_source_profile SET supplier = 'NL', dispatch = 'NL'");
    assert.deepEqual((await pool.query("SELECT * FROM app_source_profile")).rows, [{ supplier: "NL", dispatch: "NL" }]);
    for (const { candidate, job, envelope } of retained) {
      assert.deepEqual(await queue.enqueue(own.id, candidate), job);
      assert.deepEqual((await jobRow(own.id, job.jobId)).envelope, envelope);
    }
    assert.deepEqual(await count(own), { jobs: 14, series: 14 });

    const established = retained.find(({ job }) => job.state === "queued").job;
    const correction = input("refund", established.jobId);
    correction.event.dispatch_country = "\u0085\u2003";
    const blocked = await queue.enqueue(own.id, correction);
    assert.equal(blocked.state, "needs_attention");
    // Simulate the prior classifier leaving the same immutable bytes eligible for dependency resolution.
    await pool.query("UPDATE vat_durable.job SET state = 'waiting_dependency' WHERE (binding_id,id)=($1,$2)",
      [own.id, blocked.jobId]);
    await assert.rejects(queue.getJob(own.id, blocked.jobId), code("corrupt_record"));
    await assert.rejects(queue.enqueue(own.id, correction), code("corrupt_record"));
  });

  await t.test("transaction-owned enqueue, outbox rollback and durable relay retry", async () => {
    const own = await enrolled("outbox");
    await pool.query("CREATE TABLE app_sale (id text PRIMARY KEY); CREATE TABLE app_outbox (id text PRIMARY KEY, intent text NOT NULL)");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await setOwnedTimeouts(client);
      const owned = createDurableQueue(storage.inTransaction(client));
      await client.query("INSERT INTO app_sale VALUES ('sale-a')");
      await client.query("INSERT INTO app_outbox VALUES ('sale-a',$1)", [vectors.get("sale").inputBodyUtf8]);
      const pending = await owned.enqueue(own.id, input("sale"));
      assert.equal(await queue.getJob(own.id, pending.jobId), null);
      await client.query("ROLLBACK");
      assert.deepEqual(await count(own), { jobs: 0, series: 0 });
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM app_sale")).rows[0].n, 0);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM app_outbox")).rows[0].n, 0);
      await assert.rejects(owned.enqueue(own.id, input("sale")), code("storage_unavailable"));

      await client.query("BEGIN");
      await setOwnedTimeouts(client);
      await client.query("INSERT INTO app_sale VALUES ('sale-b')");
      const committed = await owned.enqueue(own.id, input("sale"));
      await assert.rejects(owned.enqueue(own.id, input("same-revision-changed")), code("intent_conflict"));
      await client.query("COMMIT");
      assert.deepEqual(await queue.getJob(own.id, committed.jobId), committed);

      await client.query("BEGIN");
      await client.query("INSERT INTO app_sale VALUES ('sale-c')");
      await client.query("INSERT INTO app_outbox VALUES ('sale-c',$1)", [vectors.get("sale-independent").inputBodyUtf8]);
      await client.query("COMMIT");
      const captured = (await pool.query("SELECT intent FROM app_outbox WHERE id = 'sale-c'")).rows[0].intent;
      assert.equal(captured, vectors.get("sale-independent").inputBodyUtf8);
      const relayed = runChild(own, "sale-independent", captured);
      assert.deepEqual(runChild(own, "sale-independent", captured), relayed);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  await t.test("caller transaction bounds reject unsafe settings and preserve business work on timeout", async () => {
    const own = await enrolled("owned-timeouts");
    const client = await pool.connect();
    const blocker = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("INSERT INTO app_sale VALUES ('before-sdk-timeouts')");
      const owned = createDurableQueue(storage.inTransaction(client));
      for (const [lock, statement] of [["0", "15s"], ["5s", "0"], ["5001ms", "15s"], ["5s", "15001ms"]]) {
        await setOwnedTimeouts(client, lock, statement);
        const before = await ownedTimeouts(client);
        await assert.rejects(owned.enqueue(own.id, input("sale")), code("unsupported_storage"));
        assert.deepEqual(await ownedTimeouts(client), before);
      }

      await setOwnedTimeouts(client, "100ms", "2s");
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM vat_durable.binding WHERE id = $1 FOR UPDATE", [own.id]);
      const databaseErrors = [];
      let slowInsert = false;
      const observed = createDurableQueue(storage.inTransaction({
        async query(sql, parameters) {
          try {
            if (slowInsert && sql.includes("INSERT INTO vat_durable.job")) await client.query("SELECT pg_sleep(2)");
            return await client.query(sql, parameters);
          } catch (error) {
            databaseErrors.push(error.code);
            throw error;
          }
        },
      }));
      await assert.rejects(observed.enqueue(own.id, input("sale")), code("storage_unavailable"));
      assert.deepEqual(databaseErrors, ["55P03"]);
      assert.deepEqual(await ownedTimeouts(client), { lock_timeout: 100, statement_timeout: 2000 });
      await blocker.query("ROLLBACK");

      await setOwnedTimeouts(client, "100ms", "250ms");
      slowInsert = true;
      await assert.rejects(observed.enqueue(own.id, input("sale")), code("storage_unavailable"));
      assert.deepEqual(databaseErrors, ["55P03", "57014"]);
      assert.deepEqual(await ownedTimeouts(client), { lock_timeout: 100, statement_timeout: 250 });
      const { rows: [staged] } = await client.query(`SELECT
        (SELECT count(*)::int FROM vat_durable.job WHERE binding_id = $1) AS jobs,
        (SELECT count(*)::int FROM vat_durable.series WHERE binding_id = $1) AS series`, [own.id]);
      assert.deepEqual(staged, { jobs: 0, series: 0 });

      await setOwnedTimeouts(client, "1s", "2s");
      const admitted = await owned.enqueue(own.id, input("sale"));
      assert.deepEqual(await ownedTimeouts(client), { lock_timeout: 1000, statement_timeout: 2000 });
      assert.equal((await client.query("COMMIT")).command, "COMMIT");
      assert.deepEqual(await queue.getJob(own.id, admitted.jobId), admitted);
      assert.equal((await pool.query("SELECT id FROM app_sale WHERE id = 'before-sdk-timeouts'")).rowCount, 1);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await client.query("ROLLBACK");
      client.release();
    }
  });

  await t.test("capacity is atomic, equivalent retries survive and full storage leaves no series", async () => {
    const own = await enrolled("capacity", 1);
    const results = await Promise.allSettled([enqueue(own, "sale"), enqueue(own, "sale-independent")]);
    assert.ok(code("capacity_exceeded")(results.find(x => x.status === "rejected").reason));
    const accepted = results.findIndex(x => x.status === "fulfilled");
    assert.deepEqual(await enqueue(own, accepted === 0 ? "sale-padded" : "sale-independent"), results[accepted].value);
    assert.deepEqual(await count(own), { jobs: 1, series: 1 });
  });

  await t.test("committed and rolled-back local acknowledgement loss with fresh process recovery", async () => {
    for (const committed of [true, false]) {
      const own = await enrolled("lost-ack-" + committed);
      let discarded = false;
      const fault = createDurableQueue(createPostgresStorage(alteredPool(async (client, sql, parameters) => {
        if (sql === "COMMIT" && faultArmed) {
          await client.query(committed ? "COMMIT" : "ROLLBACK");
          throw new Error("Injected loss of COMMIT response");
        }
        const result = await client.query(sql, parameters);
        if (sql.includes("INSERT INTO vat_durable.job")) faultArmed = true;
        return result;
      }, destroy => { discarded ||= destroy; })));
      let faultArmed = false;
      await assert.rejects(fault.enqueue(own.id, input("sale")), code("local_outcome_unknown"));
      assert.equal(discarded, true);
      assert.deepEqual(await count(own), { jobs: committed ? 1 : 0, series: committed ? 1 : 0 });
      const before = (await pool.query("SELECT id FROM vat_durable.job WHERE binding_id = $1", [own.id])).rows[0]?.id;
      const recovered = runChild(own, "sale-padded");
      if (committed) assert.equal(recovered.jobId, before);
      assert.deepEqual(await count(own), { jobs: 1, series: 1 });
    }
    const unavailable = createDurableQueue(createPostgresStorage({ async connect() { throw new Error("private database details"); } }));
    await assert.rejects(unavailable.enqueue(binding.id, input("sale")), code("storage_unavailable"));
  });

  await t.test("immutable correction series, conflicting concurrent guards and original-sale metadata", async () => {
    const own = await enrolled("series");
    const sale = await enqueue(own, "sale");
    const other = await enqueue(own, "sale-independent");
    const newer = await enqueue(own, "sale-newer");
    const accessed = [];
    const first = createDurableQueue(createPostgresStorage(alteredPool(async (client, sql, parameters) => {
      if (sql.includes("FOR NO KEY UPDATE")) accessed.push(parameters[1]);
      return client.query(sql, parameters);
    })));
    const race = await Promise.allSettled([
      first.enqueue(own.id, input("refund", sale.jobId)),
      first.enqueue(own.id, input("refund-next-changed-anchor", other.jobId)),
    ]);
    const winner = race.findIndex(x => x.status === "fulfilled");
    const original = winner === 0 ? sale : other;
    const loser = winner === 0 ? other : sale;
    assert.ok(code("series_conflict")(race[1 - winner].reason));
    assert.equal(accessed.length, 1);
    const { jobId } = race[winner].value;
    const row = await jobRow(own.id, jobId);
    assert.equal(row.anchor_job_id, original.jobId);
    assert.equal(row.family_id, (await jobRow(own.id, original.jobId)).series_id);
    assert.equal(accessed[0], row.family_id);
    assert.equal((await jobRow(own.id, sale.jobId)).family_id, (await jobRow(own.id, newer.jobId)).family_id);
    assert.equal(race[winner].value.state, "waiting_dependency");
    await assert.rejects(first.enqueue(own.id, input("refund-next-changed-type", original.jobId)), code("series_conflict"));
    await assert.rejects(first.enqueue(own.id, input("refund-next-changed-anchor", loser.jobId)), code("series_conflict"));
    await assert.rejects(first.enqueue(own.id, input("refund-next-changed-sale-revision", newer.jobId)), code("series_conflict"));
    assert.equal(accessed.length, 1);
    for (const fields of [{ currency: "USD" }, { supply_kind: "service" }, { supply_date: "2026-06-14" }]) {
      const candidate = input("refund-next", original.jobId);
      Object.assign(candidate.event, { external_event_id: "distinct-correction" }, fields);
      await assert.rejects(queue.enqueue(own.id, candidate), code("invalid_dependency"));
    }
    const foreign = input("refund-next", localIds.get("sale-job"));
    foreign.event.external_event_id = "foreign-anchor";
    await assert.rejects(queue.enqueue(own.id, foreign), code("invalid_dependency"));
    assert.deepEqual(await count(own), { jobs: 4, series: 3 });
    const valid = input("refund-next", original.jobId);
    // A higher revision can advance only the winning registration.
    valid.event.event_version = 3n;
    const next = await queue.enqueue(own.id, valid);
    const nextRow = await jobRow(own.id, next.jobId);
    assert.equal(nextRow.series_id, row.series_id);
    assert.equal(nextRow.family_id, row.family_id);
    assert.equal(nextRow.anchor_job_id, row.anchor_job_id);
    assert.equal(nextRow.revision, "3");
  });

  await t.test("retained receipts, dispatch high-water and fail-closed compacted records", async () => {
    const own = await enrolled("retained");
    const sale = await enqueue(own, "sale");
    const original = await jobRow(own.id, sale.jobId);
    const remote = vectors.get("sale").responses.accepted;
    const receiptId = JSON.parse(remote.bodyUtf8).id;
    // Persist the synthetic receipt through the same atomic completion path used by JS-10.
    const scope = { bindingIds: [own.id], execution: durableExecutionDefaults };
    const claim = await storage.claimDue(scope);
    assert.equal(claim.job.jobId, sale.jobId);
    assert.equal(await storage.startPreflight(claim.lease, scope), true);
    const attempt = { id: "00000000-0000-4000-8000-000000000024", requestSha256: claim.job.envelope.frozen.requestSha256 };
    assert.equal((await storage.beginDispatch(claim.lease, scope, attempt, 10_000, 5000)).kind, "confirmed");
    assert.equal(await storage.finish(claim.lease, scope, {
      kind: "delivered", attemptId: attempt.id, receipt: {
        id: receiptId, httpStatus: 201, result: "imported",
        sourceProfileId: claim.job.identity.sourceProfileId, revision: original.revision,
        eventType: "sale", supplyDate: original.supply_date,
      },
    }), true);
    const duplicate = runChild(own, "sale-padded");
    assert.equal(duplicate.jobId, sale.jobId);
    assert.equal(duplicate.receipt.id, receiptId);
    assert.equal(duplicate.receipt.revision, original.revision);
    await assert.rejects(enqueue(own, "same-revision-changed"), code("intent_conflict"));
    await assert.rejects(enqueue(own, "sale-unseen-older"), code("ordering_conflict"));
    const refund = await enqueue(own, "refund", sale.jobId);
    assert.equal(refund.state, "queued");
    assert.equal((await jobRow(own.id, refund.jobId)).anchor_job_id, sale.jobId);
    assert.equal((await jobRow(own.id, refund.jobId)).family_id, original.series_id);
    assert.deepEqual(await count(own), { jobs: 2, series: 2 });

    // Independently verify retained columns even if the new correction agrees with the tampered sale.
    const dependent = input("refund-next", sale.jobId);
    Object.assign(dependent.event, {
      external_event_id: "compacted-anchor", currency: "USD", supply_kind: "service", supply_date: "2026-06-17",
    });
    await pool.query(`UPDATE vat_durable.job SET currency = 'USD', supply_kind = 'service', supply_date = '2026-06-17',
      revision = revision + 10 WHERE (binding_id,id) = ($1,$2)`, [own.id, sale.jobId]);
    await assert.rejects(queue.getJob(own.id, sale.jobId), code("corrupt_record"));
    await assert.rejects(queue.enqueue(own.id, dependent), code("corrupt_record"));

    // Restore correct identity and facts, then simulate an unsupported compacted envelope.
    await pool.query(`UPDATE vat_durable.job SET currency = $3, supply_kind = $4, supply_date = $5, revision = $6,
      envelope = envelope || '{"canonicalIntent":null,"bodyUtf8":null,"frozen":null}'::jsonb
      WHERE (binding_id,id) = ($1,$2)`, [own.id, sale.jobId, original.currency, original.supply_kind,
      original.supply_date, original.revision]);
    await assert.rejects(queue.getJob(own.id, sale.jobId), code("unsupported_record"));
    await assert.rejects(enqueue(own, "sale-padded"), code("unsupported_record"));
    await assert.rejects(enqueue(own, "refund-next", sale.jobId), code("unsupported_record"));

    await pool.query(`UPDATE vat_durable.job SET currency = 'USD', supply_kind = 'service', supply_date = '2026-06-17',
      revision = revision + 10 WHERE (binding_id,id) = ($1,$2)`, [own.id, sale.jobId]);
    await assert.rejects(queue.enqueue(own.id, dependent), code("unsupported_record"));
    await assert.rejects(queue.getJob(own.id, sale.jobId), code("unsupported_record"));
    assert.deepEqual(await count(own), { jobs: 2, series: 2 });
  });

  await t.test("corrupt bytes, unsupported comparison and unsafe database settings fail closed", async () => {
    const own = await enrolled("integrity");
    const sale = await enqueue(own, "sale");
    await pool.query(`UPDATE vat_durable.job SET envelope = jsonb_set(envelope,'{frozen,bodyUtf8}','"tampered"')
      WHERE (binding_id,id)=($1,$2)`, [own.id, sale.jobId]);
    await assert.rejects(queue.getJob(own.id, sale.jobId), code("corrupt_record"));
    await assert.rejects(enqueue(own, "sale-padded"), code("corrupt_record"));
    await pool.query(`UPDATE vat_durable.job SET envelope = jsonb_set(envelope,'{comparisonVersion}','2')
      WHERE (binding_id,id)=($1,$2)`, [own.id, sale.jobId]);
    await assert.rejects(enqueue(own, "sale"), code("unsupported_record"));
    assert.deepEqual(await count(own), { jobs: 1, series: 1 });

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await setOwnedTimeouts(client);
      await client.query("SET LOCAL synchronous_commit = off");
      await assert.rejects(createDurableQueue(storage.inTransaction(client)).enqueue(own.id, input("sale")), code("unsupported_storage"));
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
