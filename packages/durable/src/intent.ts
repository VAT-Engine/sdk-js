import { Ajv } from "ajv";
import addFormats from "ajv-formats";
import { sha256Hex } from "../../../src/digest.js";
import { decodeRequestJson, encodeRequestJson } from "../../../src/exact-json.js";
import { normalizeBase } from "../../../src/http-request.js";
import { normalizeSupplyReferences } from "../../../src/supply-references.js";
import { committedSupplySchema, contractSha256 } from "./committed-supply-schema.js";
import { hasExplicitCountry } from "./historical-country.js";
import type { FrozenSupply, PreparedIntent, ReceiptAttempt, StoredJob, SupplyFacts, SupplyIdentity } from "./storage.js";
import { DurableError } from "./types.js";
import type { BindingEnrollment, CommittedSupplyIntent, DeliveryReceipt, SupplyEventType, SupplyKind, TrustedBinding } from "./types.js";

const media = "application/json";
const operation = "POST /v1/supplies";
const maxWireBytes = 64 * 1024;
const maxEvidenceBytes = 16 * 1024;
const utf8 = new TextEncoder();
const shaPattern = /^[0-9a-f]{64}$/u;
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const surrogate = /[\uD800-\uDFFF]/u;
const ajv = new Ajv({ ownProperties: true });
addFormats.default(ajv);
const validateWire = ajv.compile(committedSupplySchema);
const unresolvedUuid = "00000000-0000-0000-0000-000000000000";

interface CanonicalBinding {
  readonly baseUrl: string;
  readonly contextId: string;
  readonly environment: "production";
}

class NumberLexeme {
  constructor(readonly token: string) {}
}

function exactTokens(text: string): unknown {
  const parse = JSON.parse as (text: string,
    reviver: (key: string, value: unknown, context: { source?: string }) => unknown) => unknown;
  return parse(text, (_key, value, context) => {
    if (typeof value !== "number") return value;
    if (context.source === undefined || !Number.isFinite(value)) throw new TypeError();
    return new NumberLexeme(context.source);
  });
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const difference = a[i]! - b[i]!;
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}

function jsonString(value: string): string {
  if (surrogate.test(value)) throw new TypeError();
  return JSON.stringify(value);
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new TypeError();
  return value as Record<string, unknown>;
}

function canonical(value: unknown): string {
  if (value instanceof NumberLexeme) return value.token;
  if (value === null || typeof value === "boolean") return String(value);
  if (typeof value === "string") return jsonString(value);
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const object = record(value);
  const keys = Object.keys(object).map(key => ({ key, bytes: utf8.encode(key) }));
  keys.sort((a, b) => compareBytes(a.bytes, b.bytes));
  return "{" + keys.map(({ key }) => jsonString(key) + ":" + canonical(object[key])).join(",") + "}";
}

function semanticHeaders(binding: CanonicalBinding) {
  return { accept: media, "content-type": media, "x-vat-expected-context": binding.contextId };
}

function canonicalBinding(binding: CanonicalBinding): CanonicalBinding {
  return { baseUrl: binding.baseUrl, contextId: binding.contextId, environment: binding.environment };
}

function domainHash(kind: "intent" | "request" | "receipt" | "compacted", text: string): Promise<string> {
  return sha256Hex(utf8.encode("vat-engine.durable." + kind + ".v1\0" + text));
}

async function freezeBody(bodyUtf8: string, binding: CanonicalBinding): Promise<FrozenSupply> {
  const bytes = utf8.encode(bodyUtf8);
  const bodyLength = bytes.length;
  const bodySha256 = await sha256Hex(bytes);
  const request = {
    baseUrl: binding.baseUrl, method: "POST", path: "/v1/supplies", query: "",
    semanticHeaders: semanticHeaders(binding), bodyLength, bodySha256,
  } as const;
  const requestSha256 = await domainHash("request", canonical(request));
  return { ...request, bodyUtf8, requestSha256 };
}

export function normalizeEnrollment(input: BindingEnrollment): BindingEnrollment {
  try {
    const { baseUrl, contextId, environment, credentialRef, maxRetainedJobs } = input;
    if (typeof baseUrl !== "string" || baseUrl.length > 1024 || typeof contextId !== "string" ||
        !/^ctx_[0-9a-f]{64}$/u.test(contextId) || environment !== "production" ||
        typeof credentialRef !== "string" || !/^ref:[a-zA-Z0-9][a-zA-Z0-9._/-]{0,123}$/u.test(credentialRef) ||
        !Number.isSafeInteger(maxRetainedJobs) || maxRetainedJobs < 1 || maxRetainedJobs > 2147483647) {
      throw new TypeError();
    }
    return { baseUrl: normalizeBase(baseUrl, false), contextId, environment, credentialRef, maxRetainedJobs };
  } catch {
    throw new DurableError("invalid_binding");
  }
}

function identityAndFacts(text: string, saleJobId: string | null): { identity: SupplyIdentity; facts: SupplyFacts } {
  const body = record(decodeRequestJson(operation, media, text));
  const event = record(body.event);
  const sourceProfileId = body.source_profile_id as string;
  if (sourceProfileId.length > 19 || BigInt(sourceProfileId) > 9223372036854775807n) throw new TypeError();
  const identity: SupplyIdentity = {
    sourceProfileId, externalOrderId: event.external_order_id as string,
    externalLineId: event.external_line_id as string, externalEventId: (event.external_event_id as string) ?? null,
    revision: String(event.event_version), eventType: event.event_type as SupplyEventType, saleJobId,
  };
  const facts: SupplyFacts = {
    currency: event.currency as string, supplyKind: event.supply_kind as SupplyKind,
    supplyDate: event.supply_date as string,
  };
  return { identity, facts };
}

function validateBody(bodyUtf8: string, saleJobId: string | null): Record<string, unknown> {
  if (utf8.encode(bodyUtf8).length > maxWireBytes) throw new TypeError();
  // The exact codec has already bounded declared int64 values. This projection checks shape only.
  const structural = record(JSON.parse(bodyUtf8));
  if (Object.hasOwn(structural, "original_supply_event_id")) throw new TypeError();
  const event = record(structural.event);
  if (saleJobId !== null && !uuid.test(saleJobId)) throw new TypeError();
  if ((event.event_type === "sale") !== (saleJobId === null)) throw new TypeError();
  if (saleJobId !== null && event.classification !== undefined) throw new TypeError();
  if (!validateWire(saleJobId === null ? structural : { ...structural, original_supply_event_id: unresolvedUuid })) {
    throw new TypeError();
  }
  const tokens = record(exactTokens(bodyUtf8));
  const evidence = record(tokens.event).evidence;
  if (evidence !== undefined && utf8.encode(canonical(evidence)).length > maxEvidenceBytes) throw new TypeError();
  if (saleJobId !== null &&
      utf8.encode(bodyUtf8).length + ',"original_supply_event_id":""'.length + unresolvedUuid.length > maxWireBytes) {
    throw new TypeError();
  }
  return tokens;
}

function hasHistoricalFacts(event: Record<string, unknown>): boolean {
  const supplier = hasExplicitCountry(event.supplier_establishment_country);
  const dispatch = hasExplicitCountry(event.dispatch_country);
  return supplier && dispatch;
}

export function snapshotIntent(input: CommittedSupplyIntent) {
  try {
    const { saleJobId = null, ...candidate } = input;
    if (saleJobId !== null && typeof saleJobId !== "string") throw new TypeError();
    const bodyUtf8 = encodeRequestJson(operation, media, normalizeSupplyReferences(candidate));
    const body = validateBody(bodyUtf8, saleJobId);
    const { identity, facts } = identityAndFacts(bodyUtf8, saleJobId);
    const state = !hasHistoricalFacts(record(body.event)) ? "needs_attention" :
      saleJobId === null ? "queued" : "waiting_dependency";
    return { bodyUtf8, body, identity, facts, state } as const;
  } catch {
    throw new DurableError("invalid_intent");
  }
}

export async function prepareIntent(binding: TrustedBinding, snapshot: ReturnType<typeof snapshotIntent>): Promise<PreparedIntent> {
  try {
    const { body, identity, facts, state } = snapshot;
    // Serializer v2 gives fresh records canonical wire key order. Comparison remains v1.
    const bodyUtf8 = canonical(body);
    const { saleJobId } = identity;
    const canonicalIntent = canonical({
      operation, binding: canonicalBinding(binding), semanticHeaders: semanticHeaders(binding), body,
      dependency: saleJobId === null ? null : { saleJobId },
    });
    const intentSha256 = await domainHash("intent", canonicalIntent);
    const frozen = state === "queued" ? await freezeBody(bodyUtf8, binding) : null;
    const bodySha256 = frozen?.bodySha256 ?? await sha256Hex(utf8.encode(bodyUtf8));
    return {
      binding, identity, facts, state,
      envelope: {
        envelopeVersion: 1, normalizationVersion: 1, comparisonVersion: 1, serializerVersion: 2, wireVersion: 1,
        contractSha256, intentSha256, canonicalIntent, bodyUtf8, bodySha256, frozen,
      },
    };
  } catch {
    throw new DurableError("invalid_intent");
  }
}

/** Hash only verified receipt fields and the accepted attempt's exact immutable identity. */
export function receiptSha256(binding: TrustedBinding, job: StoredJob, receipt: DeliveryReceipt,
  attempt: ReceiptAttempt): Promise<string> {
  const { id, httpStatus, result, sourceProfileId, revision, eventType, supplyDate, acceptedAt } = receipt;
  const { id: attemptId, generation, epoch, requestSha256 } = attempt;
  if (!uuid.test(id) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u.test(acceptedAt) ||
      !Number.isFinite(Date.parse(acceptedAt)) ||
      !((httpStatus === 200 && result === "duplicate") || (httpStatus === 201 && result === "imported")) ||
      sourceProfileId !== job.identity.sourceProfileId || revision !== job.identity.revision ||
      eventType !== job.identity.eventType || supplyDate !== job.facts.supplyDate ||
      !uuid.test(attemptId) || !uuid.test(generation) || !/^[1-9]\d*$/u.test(epoch) ||
      !shaPattern.test(requestSha256) || requestSha256 !== (job.envelope.frozen?.requestSha256 ?? job.compactedIntegrity?.requestSha256)) {
    throw new DurableError("corrupt_record");
  }
  return domainHash("receipt", canonical({
    binding: { id: binding.id, ...canonicalBinding(binding) },
    jobId: job.jobId,
    attempt: { id: attemptId, generation, epoch, requestSha256 },
    receipt: { id, httpStatus, result, sourceProfileId, revision, eventType, supplyDate, acceptedAt },
  }));
}

async function verifyReceipt(binding: TrustedBinding, job: StoredJob): Promise<void> {
  const { receipt, receiptIntegrity } = job;
  if (receipt === null) {
    if (job.state === "delivered" || receiptIntegrity != null) throw new TypeError();
    return;
  }
  if (job.state !== "delivered" || !receiptIntegrity?.attempt ||
      await receiptSha256(binding, job, receipt, receiptIntegrity.attempt) !== receiptIntegrity.sha256) {
    throw new TypeError();
  }
}

/** Seal only after validating the full record. The receipt proof remains independently verifiable. */
export function compactedSha256(binding: TrustedBinding, job: StoredJob, requestSha256: string): Promise<string> {
  const { envelopeVersion, normalizationVersion, comparisonVersion, serializerVersion, wireVersion,
    contractSha256, intentSha256, bodySha256 } = job.envelope;
  if (!job.receiptIntegrity || !job.receipt || !shaPattern.test(requestSha256) ||
      !shaPattern.test(intentSha256) || !shaPattern.test(bodySha256)) throw new DurableError("corrupt_record");
  return domainHash("compacted", canonical({
    binding: { id: binding.id, ...canonicalBinding(binding) },
    jobId: job.jobId,
    identity: job.identity,
    facts: job.facts,
    envelopeVersion, normalizationVersion, comparisonVersion, serializerVersion, wireVersion,
    contractSha256, intentSha256, bodySha256, requestSha256,
    receiptSha256: job.receiptIntegrity.sha256,
  }));
}

/** Fail closed for unknown record versions, corrupted bytes and invalid retained receipts. */
export async function verifyStoredJob(binding: TrustedBinding, job: StoredJob): Promise<void> {
  const { envelope, identity, facts } = job;
  if (envelope.envelopeVersion !== 1 || envelope.normalizationVersion !== 1 || envelope.comparisonVersion !== 1 ||
      ![1, 2].includes(envelope.serializerVersion) || envelope.wireVersion !== 1 || envelope.contractSha256 !== contractSha256) {
    throw new DurableError("unsupported_record");
  }
  const stored = envelope.canonicalIntent;
  const compacted = stored === null && envelope.bodyUtf8 === null && envelope.frozen === null;
  const proof = job.compactedIntegrity;
  if ((compacted && proof?.version !== 1) || (proof != null && proof.version !== 1)) {
    throw new DurableError("unsupported_record");
  }
  if (job.receipt !== null && job.receiptIntegrity?.version !== 1) {
    throw new DurableError("unsupported_record");
  }
  try {
    if (compacted && proof) {
      if (job.state !== "delivered" ||
          await compactedSha256(binding, job, proof.requestSha256) !== proof.sha256) throw new TypeError();
      await verifyReceipt(binding, job);
      return;
    }
    if (proof != null || typeof stored !== "string" || !shaPattern.test(envelope.intentSha256) ||
        !shaPattern.test(envelope.bodySha256)) throw new TypeError();
    if (await domainHash("intent", stored) !== envelope.intentSha256) throw new TypeError();
    const parsed = record(exactTokens(stored));
    if (typeof envelope.bodyUtf8 !== "string" ||
        await sha256Hex(utf8.encode(envelope.bodyUtf8)) !== envelope.bodySha256) throw new TypeError();
    const body = validateBody(envelope.bodyUtf8, identity.saleJobId);
    if (!hasHistoricalFacts(record(body.event)) && job.state !== "needs_attention") throw new TypeError();
    const encoded = canonical(body);
    if (canonical(parsed.body) !== encoded) throw new TypeError();
    const expected = canonical({
      operation, binding: canonicalBinding(binding), semanticHeaders: semanticHeaders(binding), body,
      dependency: identity.saleJobId === null ? null : { saleJobId: identity.saleJobId },
    });
    const retained = identityAndFacts(envelope.bodyUtf8, identity.saleJobId);
    if (stored !== expected || canonical(retained.identity) !== canonical(identity) ||
        canonical(retained.facts) !== canonical(facts)) {
      throw new TypeError();
    }
    const frozen = envelope.frozen;
    if (frozen !== null) {
      if (identity.saleJobId === null) {
        if (frozen.bodyUtf8 !== envelope.bodyUtf8) throw new TypeError();
      } else {
        const { original_supply_event_id: remoteId, ...wire } = record(exactTokens(frozen.bodyUtf8));
        if (typeof remoteId !== "string" || !uuid.test(remoteId) || canonical(wire) !== encoded) throw new TypeError();
      }
      const digest = await freezeBody(frozen.bodyUtf8, binding);
      if (canonical(digest) !== canonical(frozen)) throw new TypeError();
    } else if (job.state === "queued" && identity.saleJobId === null) {
      throw new TypeError();
    }
    await verifyReceipt(binding, job);
  } catch {
    throw new DurableError("corrupt_record");
  }
}

/** Resolve only against the authoritative receipt for the previously verified sale anchor. */
export async function freezeForDispatch(binding: TrustedBinding, job: StoredJob, originalId: string | null): Promise<FrozenSupply> {
  await verifyStoredJob(binding, job);
  if (job.state === "delivered" || job.state === "quarantined") throw new DurableError("corrupt_record");
  if (job.identity.saleJobId === null) {
    if (!job.envelope.frozen || originalId !== null) throw new DurableError("corrupt_record");
    return job.envelope.frozen;
  }
  if (originalId === null || !uuid.test(originalId)) throw new DurableError("corrupt_record");
  const body = job.envelope.bodyUtf8;
  if (body === null || !body.endsWith("}")) throw new DurableError("corrupt_record");
  if (job.envelope.frozen) {
    const frozen = job.envelope.frozen;
    if (record(exactTokens(frozen.bodyUtf8)).original_supply_event_id !== originalId) {
      throw new DurableError("corrupt_record");
    }
    return frozen;
  }
  // The enqueue codec already validated and encoded every fact. Insert the one resolved UUID.
  return freezeBody(body.slice(0, -1) + ',"original_supply_event_id":' + JSON.stringify(originalId) + "}", binding);
}
