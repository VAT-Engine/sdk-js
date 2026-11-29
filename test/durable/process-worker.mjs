import process from "node:process";
import pg from "pg";
import { createDurableWorker } from "@vat-engine/durable";
import { createPostgresStorage } from "@vat-engine/durable-postgres";

const [bindingId, database, executionJson, continuationJson] = process.argv.slice(2);
const pool = new pg.Pool({
  host: "127.0.0.1", port: Number(process.env.DURABLE_TEST_PORT),
  user: "postgres", password: "integration-only", database, connectionTimeoutMillis: 1500,
});
const worker = createDurableWorker(createPostgresStorage(pool), {
  bindingIds: [bindingId], pollMs: 20, execution: JSON.parse(executionJson),
  ...(continuationJson ? { continuation: JSON.parse(continuationJson) } : {}),
  resolveCredential: async () => "synthetic-crash-key",
});
worker.start();
