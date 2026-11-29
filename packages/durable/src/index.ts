import { normalizeEnrollment, prepareIntent, snapshotIntent, uuid, verifyStoredJob } from "./intent.js";
import type { DurableStorage, StoredJob } from "./storage.js";
import { DurableError } from "./types.js";
import type { BindingEnrollment, CommittedSupplyIntent, DurableJob, TrustedBinding } from "./types.js";

export { DurableError } from "./types.js";
export type { BindingEnrollment, CommittedSupplyIntent, DeliveryReceipt, DurableErrorCode, DurableJob, TrustedBinding } from "./types.js";
export type { DurableStorage } from "./storage.js";

export interface DurableQueue {
  /** Enroll operator-verified deployment and tenant identity. No credential is resolved here. */
  enrollBinding(input: BindingEnrollment): Promise<TrustedBinding>;
  /** Persist an immutable intent. This operation makes no network dispatch. */
  enqueue(bindingId: string, input: CommittedSupplyIntent): Promise<DurableJob>;
  /** Read a retained job by its ID within the specified local binding. */
  getJob(bindingId: string, jobId: string): Promise<DurableJob | null>;
}

function publicJob(job: StoredJob): DurableJob {
  return { jobId: job.jobId, state: job.state, receipt: job.receipt };
}

export function createDurableQueue(storage: DurableStorage): DurableQueue {
  async function bindingFor(id: string): Promise<TrustedBinding> {
    if (typeof id !== "string" || !uuid.test(id)) throw new DurableError("binding_not_found");
    const binding = await storage.findBinding(id);
    if (!binding) throw new DurableError("binding_not_found");
    return binding;
  }
  return Object.freeze({
    async enrollBinding(input: BindingEnrollment) {
      return storage.enrollBinding(normalizeEnrollment(input));
    },
    async enqueue(bindingId: string, input: CommittedSupplyIntent) {
      const snapshot = snapshotIntent(input);
      const binding = await bindingFor(bindingId);
      const intent = await prepareIntent(binding, snapshot);
      const job = await storage.enqueue(intent);
      await verifyStoredJob(binding, job);
      return publicJob(job);
    },
    async getJob(bindingId: string, jobId: string) {
      if (typeof jobId !== "string" || !uuid.test(jobId)) throw new DurableError("invalid_intent");
      const binding = await bindingFor(bindingId);
      const job = await storage.findJob(binding.id, jobId);
      if (!job) return null;
      await verifyStoredJob(binding, job);
      return publicJob(job);
    },
  });
}

export { createDurableWorker, durableExecutionDefaults } from "./worker.js";
export type { DurableWorker, DurableWorkerOptions } from "./worker.js";
export type { ApprovedContinuation, DurableWorkerStorage, WorkerExecution, WorkerReason } from "./worker-store.js";
export type {
  DurableOperations, ManualRetry, OperationalJob, OperationTarget, OperatorAction,
  QueueStatistics, ReceiptReconciliation,
} from "./operations.js";
