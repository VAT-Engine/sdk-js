import type { ApiInput } from "../../../src/api-types.js";

type CoreBody = ApiInput<"supplies.commit">["body"];
export type SupplyEventType = CoreBody["event"]["event_type"];
export type SupplyKind = CoreBody["event"]["supply_kind"];

/** A trusted enrollment supplied independently of the candidate credential. */
export interface BindingEnrollment {
  readonly baseUrl: string;
  readonly contextId: string;
  readonly environment: "production";
  /** Application-owned lookup alias. Never provide a credential value. */
  readonly credentialRef: string;
  /** Maximum retained jobs in this binding. Existing identities remain recoverable at capacity. */
  readonly maxRetainedJobs: number;
}

export interface TrustedBinding extends BindingEnrollment {
  readonly id: string;
}

type Event = CoreBody["event"];
type SaleInput = Omit<CoreBody, "original_supply_event_id" | "event"> & {
  readonly event: Omit<Event, "event_type" | "external_event_id"> & {
    readonly event_type: "sale";
    readonly external_event_id?: null;
  };
  readonly saleJobId?: never;
};
type CorrectionInput = Omit<CoreBody, "original_supply_event_id" | "event"> & {
  readonly event: Omit<Event, "event_type" | "external_event_id"> & {
    readonly event_type: Exclude<SupplyEventType, "sale">;
    readonly external_event_id: string;
  };
  readonly saleJobId: string;
};
export type CommittedSupplyIntent = SaleInput | CorrectionInput;

export type JobState = "queued" | "waiting_dependency" | "leased" | "retry_scheduled" |
  "needs_attention" | "delivered" | "outcome_unknown" | "quarantined";

export interface DeliveryReceipt {
  readonly id: string;
  readonly httpStatus: 200 | 201;
  readonly result: "duplicate" | "imported";
  readonly sourceProfileId: string;
  readonly revision: string;
  readonly eventType: SupplyEventType;
  readonly supplyDate: string;
  readonly acceptedAt: string;
}

export interface DurableJob {
  readonly jobId: string;
  readonly state: JobState;
  readonly receipt: DeliveryReceipt | null;
}

const messages = {
  invalid_binding: "Invalid trusted binding enrollment",
  binding_conflict: "The trusted binding is already enrolled with different settings",
  binding_not_found: "Trusted binding not found",
  invalid_intent: "Invalid committed supply intent",
  intent_conflict: "This revision already has a different immutable intent",
  series_conflict: "Series event type or original sale differs from registration",
  invalid_dependency: "The original sale does not match the correction",
  ordering_conflict: "A higher revision has already been authorized to dispatch",
  capacity_exceeded: "The binding has reached its retained job limit",
  storage_unavailable: "Durable storage is unavailable",
  local_outcome_unknown: "The local commit outcome is unknown. Retry the identical intent on the authoritative primary",
  unsupported_storage: "The storage version or durability settings are unsupported",
  operation_conflict: "The operational action conflicts with retained state or evidence",
  admission_held: "Admission is paused for binding identity reconciliation",
  recovery_required: "The queue is paused for restore reconciliation",
  unsupported_record: "The retained record is unsupported and requires reconciliation",
  corrupt_record: "The retained record failed integrity verification",
} as const;

export type DurableErrorCode = keyof typeof messages;

/** Safe to log by code. Storage, request and credential details are excluded. */
export class DurableError extends Error {
  constructor(readonly code: DurableErrorCode) {
    super(messages[code]);
    this.name = "DurableError";
  }
}
