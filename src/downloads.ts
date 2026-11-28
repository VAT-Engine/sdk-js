import type { ApiResult } from "./api-types.js";
import { sha256Hex } from "./digest.js";
import type { ExportMethodName } from "./generated/api-modules.js";
import { VatTransportError } from "./http-error.js";
import type { HttpResponseMetadata } from "./http-error.js";

/** A documented CSV, structured JSON or immutable export response from this SDK. */
export type ExportResponse = ApiResult<ExportMethodName>;

export interface DownloadIntegrity {
  /** Digest obtained from the corresponding trusted export manifest. */
  readonly expectedSha256Hex?: string;
  /** Decoded artifact byte size, such as byte_size on a locked export record. */
  readonly expectedByteLength?: number;
}

export interface PreparedDownload {
  readonly bytes: Uint8Array;
  readonly byteLength: number;
  readonly sha256Hex: string;
  /** Suggested basename only. Choose and control the destination directory. */
  readonly filename: string;
  readonly metadata: HttpResponseMetadata;
}

const record = new WeakMap<object, { bytes: Uint8Array; metadata: HttpResponseMetadata }>();
const encoder = new TextEncoder();

/** Retain the bounded response bytes for a documented export, keyed by the actual response object. */
export function retainExport(response: object, bytes: Uint8Array, metadata: HttpResponseMetadata): void {
  record.set(response, { bytes, metadata });
}

function dispositionFilename(disposition: string | undefined): string | undefined {
  if (!disposition || disposition.length > 4096) return undefined;
  const prefix = /^(?:attachment|inline)\s*(?=;|$)/iu.exec(disposition);
  if (!prefix) return undefined;
  const parameters = new Map<string, string>();
  const pattern = /;\s*([a-z0-9!#$%&'*+.^_`|~-]+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^;,"\s]+))\s*(?=;|$)/iuy;
  pattern.lastIndex = prefix[0].length;
  while (pattern.lastIndex < disposition.length) {
    const match = pattern.exec(disposition);
    if (!match) return undefined;
    const name = match[1]!.toLowerCase();
    if (parameters.has(name)) return undefined;
    const value = match[2] ?? match[3]!;
    if ((name === "filename" || name === "filename*") && value.includes("\\")) return undefined;
    parameters.set(name, value);
  }
  const extended = parameters.get("filename*");
  if (extended === undefined) return parameters.get("filename");
  const unicode = /^utf-8'[^']*'(.*)$/iu.exec(extended);
  if (!unicode) return undefined;
  try {
    return decodeURIComponent(unicode[1]!);
  } catch {
    return undefined;
  }
}

function downloadFilename(metadata: HttpResponseMetadata): string {
  const type = metadata.contentType?.split(";", 1)[0]?.trim().toLowerCase();
  const extension = type === "text/csv" ? "csv" : type === "application/json" ? "json" : "bin";
  const fallback = `vat-engine-export.${extension}`;
  const candidate = dispositionFilename(metadata.contentDisposition)?.normalize("NFC").trim();
  if (!candidate || !/^[\p{L}\p{N}][\p{L}\p{N}\p{M}._ -]*$/u.test(candidate) ||
      encoder.encode(candidate).byteLength > 128 || !candidate.toLowerCase().endsWith("." + extension) ||
      /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:[ .]|$)/iu.test(candidate)) return fallback;
  return candidate;
}

/** Prepare original, bounded response bytes and verify any independently supplied manifest values. */
export async function prepareDownload(response: ExportResponse, integrity: DownloadIntegrity = {}): Promise<PreparedDownload> {
  const exportRecord = record.get(response);
  if (!exportRecord) throw new VatTransportError("invalid_request");
  const { metadata } = exportRecord;
  const { expectedByteLength, expectedSha256Hex } = integrity;
  if (expectedByteLength !== undefined && (!Number.isSafeInteger(expectedByteLength) || expectedByteLength < 0)) {
    throw new VatTransportError("invalid_request");
  }
  if (expectedSha256Hex !== undefined &&
      (typeof expectedSha256Hex !== "string" || expectedSha256Hex.length !== 64 || !/^[a-f0-9]+$/iu.test(expectedSha256Hex))) {
    throw new VatTransportError("invalid_request");
  }
  if (expectedByteLength !== undefined && exportRecord.bytes.byteLength !== expectedByteLength) {
    throw new VatTransportError("integrity_mismatch", metadata);
  }
  const bytes = Uint8Array.from(exportRecord.bytes);
  const digest = await sha256Hex(bytes);
  if (expectedSha256Hex !== undefined && digest !== expectedSha256Hex.toLowerCase()) {
    throw new VatTransportError("integrity_mismatch", metadata);
  }
  return Object.freeze({ bytes, byteLength: bytes.byteLength, sha256Hex: digest, filename: downloadFilename(metadata), metadata });
}
