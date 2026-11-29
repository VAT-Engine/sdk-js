import { VatTransportError } from "../../../src/http-error.js";
import { CircuitBreaker, circuitResult, waitForRetry } from "../../../src/resilience.js";
import { contractSha256 } from "./committed-supply-schema.js";
import { uuid, verifyStoredJob } from "./intent.js";
import { DurableError } from "./types.js";
import { boundDelivery } from "./worker-transport.js";
import type {
  ApprovedContinuation, DispatchAttempt, DispatchPermit, DurableWorkerStorage, WorkerClaim, WorkerExecution,
  WorkerFinish, WorkerReason, WorkerScope,
} from "./worker-store.js";

export const durableExecutionDefaults: WorkerExecution = Object.freeze({
  jobAgeMs: 86_400_000, postPermits: 10, preflightStarts: 20, retryFloorMs: 1_000, backoffCapMs: 300_000,
  invocationMs: 30_000, preflightMs: 5_000, permitReconcileMs: 5_000, leaseMs: 60_000,
  renewalMs: 15_000, leaseMarginMs: 5_000, concurrency: 4,
});

export interface DurableWorkerOptions {
  readonly bindingIds: readonly string[];
  readonly resolveCredential: (reference: string, signal: AbortSignal) => Promise<string>;
  readonly execution?: Partial<WorkerExecution>;
  readonly continuation?: ApprovedContinuation;
  readonly pollMs?: number;
  readonly onDiagnostic?: (event: { readonly reason: WorkerReason | "storage_unavailable";
    readonly jobId?: string }) => void;
}

export interface DurableWorker {
  /** Start claiming work. Each worker instance has one lifecycle. */
  start(): void;
  /** Stop new claims immediately and allow in-flight invocations up to the drain bound. */
  stop(drainMs?: number): Promise<{ readonly drained: boolean }>;
}

function integer(value: number, max: number, min = 1): number {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new TypeError("Invalid durable worker options");
  return value;
}

function workerScope(options: DurableWorkerOptions): WorkerScope {
  const bindingIds = [...new Set(options.bindingIds)];
  if (bindingIds.length === 0 || bindingIds.length > 1024 ||
      bindingIds.some(id => typeof id !== "string" || !uuid.test(id)) ||
      typeof options.resolveCredential !== "function") throw new TypeError("Invalid durable worker options");
  const keys = Object.keys(durableExecutionDefaults) as (keyof WorkerExecution)[];
  const execution = Object.freeze(Object.fromEntries(keys.map(name => [
    name, integer(options.execution?.[name] ?? durableExecutionDefaults[name], name === "concurrency" ? 64 :
      name === "postPermits" || name === "preflightStarts" ? 1000 : 2_147_483_647),
  ]))) as unknown as WorkerExecution;
  if (execution.renewalMs + execution.invocationMs + execution.leaseMarginMs >= execution.leaseMs ||
      execution.preflightMs + execution.permitReconcileMs >= execution.invocationMs ||
      execution.retryFloorMs > execution.backoffCapMs) throw new TypeError("Invalid durable worker bounds");

  const continuation = options.continuation && Object.freeze({ ...options.continuation });
  if (continuation) {
    integer(continuation.windowMs, execution.jobAgeMs);
    if (!bindingIds.includes(continuation.bindingId) || continuation.contractSha256 !== contractSha256 ||
        typeof continuation.id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/u.test(continuation.id)) {
      throw new TypeError("Invalid durable continuation policy");
    }
  }
  return Object.freeze({ bindingIds: Object.freeze(bindingIds), execution, continuation });
}

function timeLeft(deadline: number): number {
  const remaining = Math.floor(deadline - performance.now());
  if (remaining < 1) throw new VatTransportError("deadline");
  return remaining;
}

async function bounded<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  if (signal.aborted) throw new VatTransportError("aborted");
  let cancel!: () => void;
  const stopped = new Promise<never>((_resolve, reject) => {
    cancel = () => reject(new VatTransportError("aborted"));
    signal.addEventListener("abort", cancel, { once: true });
  });
  try {
    return await Promise.race([stopped, run()]);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

function backoff(execution: WorkerExecution, ordinal: number, error?: VatTransportError): number {
  const floor = execution.retryFloorMs;
  const cap = Math.min(execution.backoffCapMs, floor * 2 ** Math.min(ordinal, 31));
  const retryAfter = error?.getResponseMetadata()?.retryAfterSeconds ?? 0;
  return Math.max(floor + Math.floor(Math.random() * (cap - floor + 1)),
    Math.min(Number.MAX_SAFE_INTEGER, retryAfter * 1000));
}

export function createDurableWorker(storage: DurableWorkerStorage, options: DurableWorkerOptions): DurableWorker {
  const scope = workerScope(options);
  const { execution } = scope;
  const pollMs = integer(options.pollMs ?? 1_000, 60_000);
  const { resolveCredential, onDiagnostic } = options;
  const polling = new AbortController();
  const shutdown = new AbortController();
  const active = new Set<Promise<void>>();
  const circuits = new Map<string, CircuitBreaker>();
  let loop: Promise<void> | undefined;
  let draining: Promise<{ readonly drained: boolean }> | undefined;

  function report(reason: WorkerReason | "storage_unavailable", jobId?: string) {
    try { onDiagnostic?.({ reason, ...(jobId === undefined ? {} : { jobId }) }); } catch { /* Diagnostics are observational. */ }
  }

  async function grant(claim: WorkerClaim, attempt: DispatchAttempt, deadline: number,
    signal: AbortSignal): Promise<number | null> {
    const cut = Math.min(deadline, performance.now() + execution.permitReconcileMs);
    const budget = AbortSignal.any([signal, AbortSignal.timeout(timeLeft(cut))]);
    for (let pass = 0; pass < 2; pass++) {
      let measuredAt = performance.now();
      let permit: DispatchPermit;
      try {
        permit = await bounded(budget, () => storage.beginDispatch(
          claim.lease, scope, attempt, timeLeft(deadline), timeLeft(cut),
        ));
      } catch (error) {
        if (!(error instanceof DurableError && error.code === "local_outcome_unknown")) throw error;
        measuredAt = performance.now();
        permit = await bounded(budget, () => storage.reconcileDispatch(claim.lease, scope, attempt, timeLeft(cut)));
      }
      if (permit.kind === "confirmed") return Math.min(deadline, measuredAt + permit.remainingMs);
      if (permit.kind === "blocked") return null;
      // Only a serialized primary read proving absence permits reuse of this same ID.
    }
    return null;
  }

  async function deliver(claim: WorkerClaim) {
    const { job, lease, binding } = claim;
    const invocationDeadline = performance.now() + execution.invocationMs;
    const ownership = new AbortController();
    const signal = AbortSignal.any([ownership.signal, shutdown.signal, AbortSignal.timeout(execution.invocationMs)]);
    const retire = new AbortController();
    const renewSignal = AbortSignal.any([signal, retire.signal]);
    const renewal = async () => {
      while (await waitForRetry(execution.renewalMs, renewSignal)) {
        try {
          if (await storage.renew(lease, scope)) continue;
        } catch { /* Stop new sends whenever ownership cannot be proved. */ }
        ownership.abort();
        return;
      }
    };
    void renewal();
    const circuit = circuits.get(binding.id) ?? new CircuitBreaker(5, 30_000);
    circuits.set(binding.id, circuit);
    let ticket: ReturnType<CircuitBreaker["acquire"]>["ticket"] | undefined;
    let permitPending = false;
    let authorized = false;
    let spent = false;
    let attempt: DispatchAttempt | undefined;
    let phase: "integrity" | "preflight" | "dispatch" = "integrity";

    async function finish(result: WorkerFinish) {
      if (result.kind !== "delivered") report(result.reason, job.jobId);
      await storage.finish(lease, scope, result);
    }
    function retry(reason: WorkerReason, failure?: VatTransportError, ambiguous = false): WorkerFinish {
      const delayMs = reason === "circuit_open" ? 30_000 : backoff(execution, claim.retryOrdinal, failure);
      return {
        kind: "retry", reason, delayMs, ambiguous,
        ...(authorized && attempt ? { attemptId: attempt.id } : {}),
      };
    }
    function health(value: Parameters<CircuitBreaker["finish"]>[1]) {
      if (ticket) circuit.finish(ticket, value);
      ticket = undefined;
    }

    try {
      await verifyStoredJob(binding, job);
      phase = "preflight";
      try {
        ticket = circuit.acquire().ticket;
      } catch {
        await finish(retry("circuit_open"));
        return;
      }
      const preflightEnd = Math.min(invocationDeadline, performance.now() + execution.preflightMs);
      const preflightSignal = AbortSignal.any([signal, AbortSignal.timeout(timeLeft(preflightEnd))]);
      if (!await bounded(preflightSignal, () => storage.startPreflight(lease, scope))) return;
      const key = await bounded(preflightSignal, () => resolveCredential(binding.credentialRef, preflightSignal));
      const delivery = boundDelivery(claim, key);
      await delivery.verify(preflightEnd, preflightSignal);
      if (!circuit.current(ticket)) {
        await finish(retry("circuit_open"));
        return;
      }

      phase = "dispatch";
      attempt = { id: crypto.randomUUID(), requestSha256: job.envelope.frozen!.requestSha256 };
      permitPending = true;
      const sendEnd = await grant(claim, attempt, invocationDeadline, signal);
      permitPending = false;
      if (sendEnd === null) {
        await finish(retry("predecessor_pending"));
        return;
      }
      authorized = true;
      const receipt = await delivery.send(sendEnd, signal, () => {
        if (spent || signal.aborted || !ticket || !circuit.current(ticket)) throw new VatTransportError("aborted");
        timeLeft(sendEnd);
        spent = true;
      });
      health("healthy");
      await finish({ kind: "delivered", attemptId: attempt.id, receipt });
    } catch (error) {
      const failure = error instanceof VatTransportError ? error : undefined;
      health(failure ? circuitResult(failure) : "neutral");
      // Mark only an authoritatively identified committed attempt. Otherwise let the lease expire.
      if (permitPending) {
        try {
          await finish({ kind: "unknown", reason: "permit_unverifiable", attemptId: attempt!.id });
        } catch { report("storage_unavailable", job.jobId); }
        return;
      }
      try {
        if (phase === "integrity") {
          await finish({ kind: "quarantine", reason: error instanceof DurableError && error.code === "unsupported_record"
            ? "unsupported_record" : "corrupt_record" });
        } else if (!authorized) {
          if (failure?.status === 429) await finish(retry("rate_limited", failure));
          else if (failure && (["context_unverified", "malformed_response", "invalid_request", "redirect"].includes(failure.kind) ||
              (failure.status !== undefined && failure.status >= 400 && failure.status < 500 && failure.status !== 408))) {
            await finish({ kind: "pause", reason: "binding_rejected" });
          } else {
            await finish(retry(shutdown.signal.aborted ? "stopped" : "preflight_unavailable", failure));
          }
        } else if (failure?.status === 429 && spent) {
          await finish(retry("rate_limited", failure));
        } else if (failure?.status !== undefined && [400, 401, 403, 404, 409, 413, 422].includes(failure.status) && spent) {
          await finish({ kind: "pause", reason: "remote_rejected", attemptId: attempt!.id });
        } else {
          await finish(retry(failure?.kind === "malformed_response" ? "receipt_unverifiable" : "dispatch_unknown", failure, true));
        }
      } catch { report("storage_unavailable", job.jobId); }
    } finally {
      health("neutral");
      retire.abort();
    }
  }

  async function run() {
    while (!polling.signal.aborted) {
      try {
        if (active.size < execution.concurrency) {
          const claim = await bounded(polling.signal, () => storage.claimDue(scope));
          if (claim && !polling.signal.aborted) {
            const invocation = deliver(claim).catch(() => report("storage_unavailable", claim.job.jobId));
            active.add(invocation);
            void invocation.then(() => { active.delete(invocation); });
            continue;
          }
        }
      } catch { if (!polling.signal.aborted) report("storage_unavailable"); }
      await waitForRetry(pollMs, polling.signal);
    }
  }

  return Object.freeze({
    start() {
      if (loop || draining) throw new TypeError("The durable worker has already started or stopped");
      loop = run();
    },
    stop(drainMs = execution.invocationMs) {
      if (draining) return draining;
      integer(drainMs, 2_147_483_647, 0);
      polling.abort();
      const timeout = new AbortController();
      const completed = (loop ?? Promise.resolve()).then(() => Promise.all([...active])).then(() => true);
      draining = Promise.race([completed, waitForRetry(drainMs, timeout.signal).then(() => false)]).then(drained => {
        timeout.abort();
        if (!drained) shutdown.abort();
        return { drained };
      });
      return draining;
    },
  });
}
