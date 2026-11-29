import type { StoredJob } from "./storage.js";
import type { DeliveryReceipt, TrustedBinding } from "./types.js";

export interface WorkerExecution {
  readonly jobAgeMs: number;
  readonly postPermits: number;
  readonly preflightStarts: number;
  readonly retryFloorMs: number;
  readonly backoffCapMs: number;
  readonly invocationMs: number;
  readonly preflightMs: number;
  readonly permitReconcileMs: number;
  readonly leaseMs: number;
  readonly renewalMs: number;
  readonly leaseMarginMs: number;
  readonly concurrency: number;
}

/** Operator-approved continuation for this one binding and contract. The window is application policy. */
export interface ApprovedContinuation {
  readonly id: string;
  readonly bindingId: string;
  readonly contractSha256: string;
  readonly windowMs: number;
}

export interface WorkerScope {
  readonly bindingIds: readonly string[];
  readonly execution: WorkerExecution;
  readonly continuation: ApprovedContinuation | undefined;
}

export interface WorkerLease {
  readonly bindingId: string;
  readonly jobId: string;
  readonly generation: string;
  readonly epoch: string;
  readonly owner: string;
}

export interface WorkerClaim {
  readonly lease: WorkerLease;
  readonly binding: TrustedBinding;
  readonly job: StoredJob;
  readonly retryOrdinal: number;
}

export interface DispatchAttempt {
  readonly id: string;
  readonly requestSha256: string;
}

export type DispatchPermit =
  | { readonly kind: "confirmed"; readonly remainingMs: number }
  | { readonly kind: "rolled_back" | "blocked" };

export type WorkerReason = "binding_rejected" | "preflight_unavailable" | "rate_limited" | "circuit_open" |
  "remote_rejected" | "receipt_unverifiable" | "dispatch_unknown" | "stopped" | "permit_unverifiable" |
  "predecessor_pending" | "budget_exhausted" | "corrupt_record" | "unsupported_record";

export type WorkerFinish =
  | { readonly kind: "delivered"; readonly attemptId: string; readonly receipt: Omit<DeliveryReceipt, "acceptedAt"> }
  | { readonly kind: "retry"; readonly reason: WorkerReason; readonly delayMs: number;
      readonly attemptId?: string; readonly ambiguous?: boolean }
  | { readonly kind: "pause" | "quarantine" | "unknown"; readonly reason: WorkerReason; readonly attemptId?: string };

/** Atomic commands performed by the application's authoritative store. */
export interface DurableWorkerStorage {
  claimDue(scope: WorkerScope): Promise<WorkerClaim | null>;
  renew(lease: WorkerLease, scope: WorkerScope): Promise<boolean>;
  startPreflight(lease: WorkerLease, scope: WorkerScope): Promise<boolean>;
  beginDispatch(lease: WorkerLease, scope: WorkerScope, attempt: DispatchAttempt,
    invocationRemainingMs: number, databaseBudgetMs: number): Promise<DispatchPermit>;
  reconcileDispatch(lease: WorkerLease, scope: WorkerScope, attempt: DispatchAttempt,
    databaseBudgetMs: number): Promise<DispatchPermit>;
  finish(lease: WorkerLease, scope: WorkerScope, result: WorkerFinish): Promise<boolean>;
}
