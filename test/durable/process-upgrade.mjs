import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import process from "node:process";
import { URL } from "node:url";
import pg from "pg";
import { createDurableQueue } from "@vat-engine/durable";
import { createPostgresStorage } from "@vat-engine/durable-postgres";

const [mode, database, argument] = process.argv.slice(2);
const pool = new pg.Pool({
  host: "127.0.0.1", port: Number(process.env.DURABLE_TEST_PORT), user: "postgres",
  password: "integration-only", database, connectionTimeoutMillis: 1500,
});
const storage = createPostgresStorage(pool);
try {
  switch (mode) {
    case "initialize": {
      const fixtures = JSON.parse(readFileSync(new URL("./cases.json", import.meta.url)));
      const captured = fixtures.vectors.find(vector => vector.id === "sale");
      const input = JSON.parse(captured.inputBodyUtf8, (_key, value, token) =>
        typeof value === "number" && !Number.isSafeInteger(value) ? BigInt(token.source) : value);
      await storage.migrate();
      const binding = await createDurableQueue(storage).enrollBinding({
        baseUrl: argument, contextId: fixtures.bindings["merchant-a"].contextId,
        environment: "production", credentialRef: "ref:fixture/upgrade", maxRetainedJobs: 25,
      });
      const withoutAck = createPostgresStorage({
        async connect() {
          const client = await pool.connect();
          let inserted = false;
          return {
            async query(sql, parameters) {
              const result = await client.query(sql, parameters);
              if (sql.includes("INSERT INTO vat_durable.job")) inserted = true;
              if (inserted && sql === "COMMIT") throw new Error("Synthetic lost COMMIT acknowledgement");
              return result;
            },
            release: destroy => client.release(destroy),
          };
        },
      });
      await assert.rejects(createDurableQueue(withoutAck).enqueue(binding.id, input),
        { code: "local_outcome_unknown" });
      process.stdout.write(JSON.stringify(binding) + "\n");
      break;
    }
    case "read": {
      const { bindingId, jobId } = JSON.parse(argument);
      process.stdout.write(JSON.stringify(await createDurableQueue(storage).getJob(bindingId, jobId)) + "\n");
      break;
    }
    case "claim": {
      await storage.claimDue(JSON.parse(argument));
      break;
    }
    case "interrupt": {
      const blocked = createPostgresStorage({
        async connect() {
          const client = await pool.connect();
          return {
            async query(sql, parameters) {
              const result = await client.query(sql, parameters);
              if (sql.includes("ADD COLUMN recovery_id")) {
                process.stdout.write("migration-staged\n");
                await new Promise(() => {});
              }
              return result;
            },
            release: destroy => client.release(destroy),
          };
        },
      });
      await blocked.migrate();
      break;
    }
    default:
      assert.fail("Unsupported test mode");
  }
} finally {
  await pool.end();
}
