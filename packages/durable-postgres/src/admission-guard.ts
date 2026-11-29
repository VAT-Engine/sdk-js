import { DurableError } from "@vat-engine/durable/storage";
import type { PostgresClient } from "./index.js";

/** Acquire before any capacity, family or job row locks. */
export async function admissionHeld(client: PostgresClient, bindingId: string, lock?: "share" | "update"): Promise<boolean> {
  const clause = lock === "share" ? " FOR SHARE" : lock === "update" ? " FOR UPDATE" : "";
  const { rows } = await client.query("SELECT held FROM vat_durable.admission_guard WHERE binding_id=$1" + clause, [bindingId]);
  const row = rows[0] as { held: boolean } | undefined;
  if (!row) throw new DurableError("unsupported_storage");
  return row.held;
}

/** The caller already holds the exclusive guard for this binding. */
export async function holdAdmission(client: PostgresClient, bindingId: string): Promise<void> {
  await client.query("UPDATE vat_durable.admission_guard SET held=true WHERE binding_id=$1 AND NOT held", [bindingId]);
}
