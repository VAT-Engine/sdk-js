import { Pool } from "pg";
import { createDurableQueue, createDurableWorker, DurableError } from "@vat-engine/durable";
import type { CommittedSupplyIntent, DurableOperations } from "@vat-engine/durable";
import { createPostgresStorage } from "@vat-engine/durable-postgres";

const pool = new Pool();
const storage = createPostgresStorage(pool);
const queue = createDurableQueue(storage);
const client = await pool.connect();
createDurableQueue(storage.inTransaction(client));
client.release();

const sale = {
  source_profile_id: "9007199254740995",
  event: {
    external_order_id: "example", external_line_id: "line", event_type: "sale",
    event_version: 9007199254740993n, supply_date: "2026-06-15", customer_type: "b2c", supply_kind: "goods",
    currency: "EUR", currency_scale: 2, taxable_amount_minor: 10000n, gross_amount_minor: 10000,
  },
} satisfies CommittedSupplyIntent;

try {
  const job = await queue.enqueue("fixture-binding", sale);
  const id: string = job.jobId;
  void id;
} catch (error) {
  if (error instanceof DurableError) {
    const code: string = error.code;
    void code;
  }
}

const worker = createDurableWorker(storage, {
  bindingIds: ["00000000-0000-4000-8000-000000000001"],
  resolveCredential: async (_reference, signal) => {
    signal.throwIfAborted();
    return "synthetic-consumer-key";
  },
});
worker.start();
await worker.stop(500);

const ops: DurableOperations = storage.operations;
const bindingId = "00000000-0000-4000-8000-000000000001";
const jobId = "00000000-0000-4000-8000-000000000002";
const metrics = await ops.statistics(bindingId, 100);
const pending: number = metrics.states.waiting_dependency ?? 0;
const status = await ops.inspect({ bindingId, jobId });
const age: number | null = metrics.oldestPendingAgeMs;
void [pending, age, metrics.admissionHeld, status?.reason];
