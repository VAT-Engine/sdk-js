import { createDurableQueue } from "@vat-engine/durable";
import { createPostgresStorage } from "@vat-engine/durable-postgres";

/** Example of an application order and its SDK outbox admission in the same primary transaction. */
export async function createMerchant(pool) {
  const storage = createPostgresStorage(pool);
  const queue = createDurableQueue(storage);
  await storage.migrate();
  await pool.query(`CREATE TABLE IF NOT EXISTS app_order_outbox (
    reference text PRIMARY KEY, captured_intent text NOT NULL, sdk_job_id uuid NOT NULL UNIQUE
  )`);

  async function commitOrder(bindingId, reference, intent, afterCommit = () => {}) {
    const captured = JSON.stringify(intent, (_key, value) =>
      typeof value === "bigint" ? JSON.rawJSON(value.toString()) : value);
    const client = await pool.connect();
    let destroy = false;
    try {
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      await client.query("SET LOCAL lock_timeout = '3s'");
      await client.query("SET LOCAL statement_timeout = '8s'");
      const job = await createDurableQueue(storage.inTransaction(client)).enqueue(bindingId, intent);
      await client.query(`INSERT INTO app_order_outbox VALUES ($1,$2,$3)
        ON CONFLICT (reference) DO NOTHING`, [reference, captured, job.jobId]);
      const { rows: [record] } = await client.query(`SELECT captured_intent, sdk_job_id
        FROM app_order_outbox WHERE reference=$1`, [reference]);
      if (record?.captured_intent !== captured || record.sdk_job_id !== job.jobId) throw new Error("Conflicting order");
      try {
        const receipt = await client.query("COMMIT");
        if (receipt.command !== "COMMIT") throw new Error("Order acknowledgement unavailable");
        // A local test can withhold the caller's acknowledgement after COMMIT.
        afterCommit();
      } catch {
        destroy = true;
        throw new Error("Order acknowledgement unavailable");
      }
      return job;
    } catch (error) {
      if (!destroy) await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release(destroy);
    }
  }

  return { storage, queue, commitOrder };
}
