import type { DeliveryReceipt, JobState } from "./types.js";
import type { WorkerReason } from "./worker-store.js";

export interface OperationalJob {
  readonly jobId: string;
  readonly state: JobState;
  readonly reason: WorkerReason | "recovery_required" | "historical_facts_missing" | null;
  readonly postPermits: number;
  readonly preflightStarts: number;
  readonly uncertain: boolean;
  readonly nextDueAt: string | null;
}

export interface QueueStatistics {
  /** Totals for at most scanLimit records in the requested binding. */
  readonly states: Readonly<Partial<Record<JobState, number>>>;
  readonly permanentFailures: number;
  readonly requiresReconciliation: number;
  readonly activeLeases: number;
  /** Age of the oldest not-delivered job in the sample, or null if no sampled job is pending. */
  readonly oldestPendingAgeMs: number | null;
  readonly sampled: number;
  readonly truncated: boolean;
  readonly dispatchPaused: boolean;
  readonly admissionHeld: boolean;
}

/** Opaque UUIDs from the authenticated application's audit trail. Keep evidence outside queue storage. */
export interface OperatorAction {
  readonly actionId: string;
  readonly actorId: string;
  readonly evidenceId: string;
}

export interface OperationTarget {
  readonly bindingId: string;
  readonly jobId: string;
}

export interface ReceiptReconciliation extends OperationTarget {
  readonly attemptId: string;
  readonly requestSha256: string;
  /** Verified against the original request and remote effect by the authorized application operator. */
  readonly receipt: Omit<DeliveryReceipt, "acceptedAt">;
}

export interface ManualRetry extends OperationTarget {
  /** Required for an uncertain outcome. This is an independently reviewed client cutoff in UTC. */
  readonly replay?: { readonly requestSha256: string; readonly until: string };
}

export interface DurableOperations {
  inspect(target: OperationTarget): Promise<OperationalJob | null>;
  /** Bounded keyset page of persisted states. Use inspect to verify integrity for one record. */
  listJobs(bindingId: string, options?: { readonly after?: string; readonly limit?: number }): Promise<{
    readonly jobs: readonly OperationalJob[];
    readonly next: string | null;
  }>;
  statistics(bindingId: string, scanLimit?: number): Promise<QueueStatistics>;
  retry(target: ManualRetry, action: OperatorAction): Promise<void>;
  reconcile(input: ReceiptReconciliation, action: OperatorAction): Promise<void>;
  /** Hold an independently verified corrupt or unsupported record without altering its evidence. */
  quarantine(target: OperationTarget, action: OperatorAction): Promise<void>;
  /** Verify retained records after independently reviewed reconciliation. Leaves job holds intact. */
  releaseAdmissionHold(bindingId: string, action: OperatorAction): Promise<void>;
  compact(target: OperationTarget, action: OperatorAction): Promise<void>;
  /** Requires an isolated restored primary with all previous writers and senders fenced externally. */
  beginRecovery(action: OperatorAction): Promise<void>;
  /** After independent comparison, keep an unresolved job held or allow safe, unsent work to resume. */
  reviewRestoredJob(target: OperationTarget, disposition: "hold" | "verified_unsent", action: OperatorAction): Promise<void>;
  /** Requires external reconciliation of any work missing from the restored snapshot. */
  completeRecovery(recoveryId: string, action: OperatorAction): Promise<void>;
}
