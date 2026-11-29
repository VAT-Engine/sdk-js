import { VatTransportError } from "../../../src/http-error.js";
import { normalizeBase } from "../../../src/http-request.js";
import { createTransportRuntime } from "../../../src/http-transport.js";
import type { HttpTransportResponse } from "../../../src/http-response.js";
import { operations } from "../../../src/generated/wire.js";
import { uuid } from "./intent.js";
import type { DeliveryReceipt } from "./types.js";
import type { WorkerClaim } from "./worker-store.js";

const contextOperation = "GET /v1/auth/context";
const supplyOperation = "POST /v1/supplies";

function fields(response: HttpTransportResponse): Record<string, unknown> {
  if (response.kind !== "json" || !response.data || typeof response.data !== "object" || Array.isArray(response.data)) {
    throw new VatTransportError("malformed_response", response.metadata);
  }
  return response.data as Record<string, unknown>;
}

export function boundDelivery(claim: WorkerClaim, key: string) {
  const { binding, job } = claim;
  const frozen = job.envelope.frozen;
  const contract = operations[supplyOperation]!;
  if (typeof key !== "string" || binding.environment !== "production" ||
      normalizeBase(binding.baseUrl, false) !== binding.baseUrl || !/^ctx_[a-f0-9]{64}$/u.test(binding.contextId) ||
      !frozen || frozen.baseUrl !== binding.baseUrl || frozen.path !== "/v1/supplies" ||
      frozen.query !== "" || frozen.method !== "POST" ||
      frozen.semanticHeaders["x-vat-expected-context"] !== binding.contextId ||
      frozen.semanticHeaders["content-type"] !== "application/json" ||
      frozen.semanticHeaders.accept !== "application/json" || Object.keys(frozen.semanticHeaders).length !== 3) {
    throw new VatTransportError("invalid_request");
  }
  const runtime = createTransportRuntime({ baseUrl: binding.baseUrl, apiKey: key, maxResponseBytes: 64 * 1024 });

  return {
    async verify(deadlineAt: number, signal: AbortSignal) {
      const invocation = runtime.capture(contextOperation, {}, key);
      const response = await runtime.send({ ...invocation, deadlineAt }, signal);
      const { context_id: contextId, environment, scopes } = fields(response);
      const noStore = response.metadata.cacheControl?.split(",")
        .some(directive => directive.trim().toLowerCase() === "no-store");
      if (response.metadata.status !== 200 || !noStore || contextId !== binding.contextId ||
          environment !== binding.environment || response.metadata.environment !== binding.environment ||
          !Array.isArray(scopes) || !scopes.every(scope => typeof scope === "string" && scope !== "") ||
          !scopes.includes("full")) {
        throw new VatTransportError("context_unverified", response.metadata);
      }
    },
    async send(deadlineAt: number, signal: AbortSignal, consume: () => void): Promise<Omit<DeliveryReceipt, "acceptedAt">> {
      const startedAt = performance.now();
      const response = await runtime.send({
        operation: supplyOperation, deadlineAt, startedAt, timeout: Math.max(1, deadlineAt - startedAt), caller: signal,
        prepared: {
          url: new URL(binding.baseUrl + "/v1/supplies").href,
          contract,
          init: {
            method: "POST", headers: { ...frozen.semanticHeaders, "x-api-key": key }, body: frozen.bodyUtf8,
            redirect: "manual", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store",
          },
        },
      }, signal, consume);
      const { status: httpStatus, environment } = response.metadata;
      if (environment !== undefined && environment !== binding.environment) {
        throw new VatTransportError("context_mismatch", response.metadata);
      }
      const { id, result, source_profile_id: sourceProfileId, event_version: revision, event_type: eventType,
        supply_date: supplyDate, source_id: sourceId, provenance } = fields(response);
      if (!((httpStatus === 201 && result === "imported") || (httpStatus === 200 && result === "duplicate")) ||
          typeof id !== "string" || !uuid.test(id) || sourceProfileId !== job.identity.sourceProfileId ||
          revision !== job.identity.revision || eventType !== job.identity.eventType || supplyDate !== job.facts.supplyDate ||
          typeof sourceId !== "string" || !sourceId || provenance !== "api_committed_supply/v1") {
        throw new VatTransportError("malformed_response", response.metadata);
      }
      return { id, httpStatus, result, sourceProfileId, revision, eventType: job.identity.eventType, supplyDate };
    },
  };
}
