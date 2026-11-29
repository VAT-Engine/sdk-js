import { readFileSync } from "node:fs";
import process from "node:process";
import pg from "pg";
import { createDurableQueue } from "@vat-engine/durable";
import { createPostgresStorage } from "@vat-engine/durable-postgres";

const input = JSON.parse(readFileSync(0, "utf8"), (_key, value, context) =>
  typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value) ? BigInt(context.source) : value);
const pool = new pg.Pool({
  host: "127.0.0.1", port: Number(process.env.DURABLE_TEST_PORT),
  user: "postgres", password: "integration-only", database: process.argv[3] ?? "app_durable", connectionTimeoutMillis: 1500,
});
try {
  const queue = createDurableQueue(createPostgresStorage(pool));
  process.stdout.write(JSON.stringify(await queue.enqueue(process.argv[2], input)));
} finally {
  await pool.end();
}
