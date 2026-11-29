import type { BindingEnrollment, DeliveryReceipt, DurableJob, SupplyEventType, SupplyKind, TrustedBinding } from "./types.js";

export { DurableError } from "./types.js";
export type { BindingEnrollment, DeliveryReceipt, DurableJob, SupplyEventType, SupplyKind, TrustedBinding } from "./types.js";

export interface SupplyIdentity {
  readonly sourceProfileId: string;
  readonly externalOrderId: string;
  readonly externalLineId: string;
  readonly externalEventId: string | null;
  readonly revision: string;
  readonly eventType: SupplyEventType;
  readonly saleJobId: string | null;
}

export interface SupplyFacts {
  readonly currency: string;
  readonly supplyKind: SupplyKind;
  readonly supplyDate: string;
}

export interface FrozenSupply {
  readonly baseUrl: string;
  readonly method: "POST";
  readonly path: "/v1/supplies";
  readonly query: "";
  readonly semanticHeaders: Readonly<Record<string, string>>;
  readonly bodyUtf8: string;
  readonly bodyLength: number;
  readonly bodySha256: string;
  readonly requestSha256: string;
}

export interface IntentEnvelope {
  readonly envelopeVersion: 1;
  readonly normalizationVersion: 1;
  readonly comparisonVersion: 1;
  readonly serializerVersion: 1 | 2;
  readonly wireVersion: 1;
  readonly contractSha256: string;
  readonly intentSha256: string;
  readonly canonicalIntent: string | null;
  readonly bodyUtf8: string | null;
  readonly bodySha256: string;
  readonly frozen: FrozenSupply | null;
}

export interface PreparedIntent {
  readonly binding: TrustedBinding;
  readonly identity: SupplyIdentity;
  readonly facts: SupplyFacts;
  readonly envelope: IntentEnvelope;
  readonly state: "queued" | "waiting_dependency" | "needs_attention";
}

export interface ReceiptAttempt {
  readonly id: string;
  readonly generation: string;
  readonly epoch: string;
  readonly requestSha256: string;
}

export interface ReceiptIntegrity {
  readonly version: number;
  readonly sha256: string;
  /** Read from the accepted attempt scoped to this job and binding. */
  readonly attempt: ReceiptAttempt | null;
}

export interface CompactedIntegrity {
  readonly version: number;
  readonly requestSha256: string;
  readonly sha256: string;
}

export interface StoredJob extends DurableJob {
  readonly identity: SupplyIdentity;
  readonly facts: SupplyFacts;
  readonly envelope: IntentEnvelope;
  readonly receipt: DeliveryReceipt | null;
  readonly receiptIntegrity?: ReceiptIntegrity | null;
  readonly compactedIntegrity?: CompactedIntegrity | null;
}

/** Storage is always durable. All reads and writes for admission use the authoritative writer. */
export interface DurableStorage {
  enrollBinding(binding: BindingEnrollment): Promise<TrustedBinding>;
  findBinding(id: string): Promise<TrustedBinding | null>;
  enqueue(intent: PreparedIntent): Promise<StoredJob>;
  findJob(bindingId: string, jobId: string): Promise<StoredJob | null>;
}

export { compactedSha256, freezeForDispatch, receiptSha256, verifyStoredJob } from "./intent.js";
export type {
  ApprovedContinuation, DispatchAttempt, DispatchPermit, DurableWorkerStorage, WorkerClaim, WorkerExecution,
  WorkerFinish, WorkerLease, WorkerReason, WorkerScope,
} from "./worker-store.js";
export type { DurableOperations, OperationalJob, OperationTarget, OperatorAction } from "./operations.js";
