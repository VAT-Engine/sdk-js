import { createVatClient, prepareDownload, toInt64 } from "@vat-engine/sdk";
import type { ApiInput, ApiResult, TrustedContextBinding, VatClient } from "@vat-engine/sdk";
import { createDurableQueue, createDurableWorker } from "@vat-engine/durable";
import type { BindingEnrollment, CommittedSupplyIntent, DurableWorkerOptions } from "@vat-engine/durable";
import { createPostgresStorage } from "@vat-engine/durable-postgres";
import type { PostgresPool } from "@vat-engine/durable-postgres";

export function strictClient(binding: TrustedContextBinding, apiKey: string) {
  return createVatClient({ baseUrl: binding.baseUrl, strictContext: binding, apiKey });
}

export function exactMinorUnits(input: bigint | number) {
  return toInt64(input);
}

export function readRate(client: VatClient, country: string, date: string) {
  return client.vat.getRate({ query: { country, at: date, tax_class_id: "standard" } });
}

export function previewConditionalVat(client: VatClient, body: ApiInput<"information.previewVat">["body"]) {
  return client.information.previewVat({ body });
}

export function persistCalculation(client: VatClient, input: ApiInput<"vat.calculateAndPersist">) {
  return client.vat.calculateAndPersist(input);
}

type Sale = Extract<CommittedSupplyIntent, { readonly saleJobId?: never }>;
type Refund = Extract<CommittedSupplyIntent, { readonly saleJobId: string }>;

export function commitSale(client: VatClient, sale: ApiInput<"supplies.commit">["body"]) {
  return client.supplies.commit({ body: sale });
}

export function commitRefund(
  client: VatClient,
  saleReceipt: ApiResult<"supplies.commit">["data"],
  sourceProfileId: string,
  event: Refund["event"],
) {
  return client.supplies.commit({
    body: { source_profile_id: sourceProfileId, original_supply_event_id: saleReceipt.id, event },
  });
}

type Period = ApiResult<"reports.listLockedUnionOssReturnPeriods">["data"]["items"][number];
type ExportRecord = NonNullable<Period["exports"]>[number];

export async function verifyLockedExport(client: VatClient, record: ExportRecord) {
  const response = await client.reports.downloadLockedUnionOssExport({ path: { exportID: record.id } });
  return prepareDownload(response, {
    expectedSha256Hex: record.sha256_hex,
    expectedByteLength: record.byte_size,
  });
}

export async function enqueueSaleAndRefund(
  pool: PostgresPool,
  enrollment: BindingEnrollment,
  sale: Sale,
  correction: Omit<Refund, "saleJobId">,
) {
  const storage = createPostgresStorage(pool);
  const queue = createDurableQueue(storage);
  const binding = await queue.enrollBinding(enrollment);
  const admitted = await queue.enqueue(binding.id, sale);
  const dependent = await queue.enqueue(binding.id, { ...correction, saleJobId: admitted.jobId });
  return { binding, admitted, dependent };
}

export function startWorker(
  pool: PostgresPool,
  bindingId: string,
  resolveCredential: DurableWorkerOptions["resolveCredential"],
) {
  const worker = createDurableWorker(createPostgresStorage(pool), {
    bindingIds: [bindingId],
    resolveCredential,
  });
  worker.start();
  return () => worker.stop(10_000);
}
