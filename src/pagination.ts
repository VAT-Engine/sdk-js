import type { ApiInput, ApiResult } from "./api-types.js";
import { sha256Hex } from "./digest.js";
import { operations } from "./generated/wire.js";
import { VatTransportError } from "./http-error.js";
import type { HttpResponseMetadata } from "./http-error.js";
import type { HttpRequestOptions } from "./http-request.js";
import type { HttpTransportResponse } from "./http-response.js";
import { integerInRange } from "./resilience.js";

type PagedName = "transactions.list" | "supplies.list" | "customerVat.listEvents";
type Collection<Name extends PagedName> = {
  [Key in keyof ApiResult<Name>["data"]]: ApiResult<Name>["data"][Key] extends readonly unknown[] ? Key : never;
}[keyof ApiResult<Name>["data"]] & string;

export type PaginationOptions<Name extends PagedName> = ApiInput<Name> & {
  /** Bound cursor history. Exceeding the limit raises pagination_limit. Default 10,000. */
  readonly maxPages?: number;
};

interface Paginator<Name extends PagedName, Item> {
  /** Fetch pages on demand, preserving the original filters and credential generation. */
  pages(options?: PaginationOptions<Name>): AsyncIterableIterator<ApiResult<Name>>;
  /** Yield records on demand, with the same cursor and credential guards as pages(). */
  items(options?: PaginationOptions<Name>): AsyncIterableIterator<Item>;
}

type PageItem<Name extends PagedName, Key extends Collection<Name>> =
  ApiResult<Name>["data"][Key] extends readonly (infer Item)[] ? Item : never;

export type TransactionPaginator = Paginator<"transactions.list", PageItem<"transactions.list", "transactions">>;
export type SupplyPaginator = Paginator<"supplies.list", PageItem<"supplies.list", "items">>;
export type CustomerVatPaginator = Paginator<"customerVat.listEvents", PageItem<"customerVat.listEvents", "events">>;

interface IteratorContext {
  readonly expectedContext?: string;
  readonly environment: string;
}

export interface PaginationLease {
  readonly signal: AbortSignal;
  check(): void;
  context(options: HttpRequestOptions): Promise<IteratorContext>;
  request(operation: string, options: HttpRequestOptions): Promise<HttpTransportResponse>;
}

const cursorEncoder = new TextEncoder();
const uuidCursor = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const contextHeader = "X-VAT-Expected-Context";

function iterator<T>(generator: AsyncGenerator<T, void, undefined>, local: AbortController): AsyncIterableIterator<T> {
  return {
    [Symbol.asyncIterator]() { return this; },
    next() { return generator.next(); },
    return() {
      local.abort();
      return generator.return(undefined);
    },
  };
}

export function createPaginator<Name extends PagedName, Key extends Collection<Name>>(
  operation: string, collection: Key, start: () => PaginationLease,
): Paginator<Name, PageItem<Name, Key>> {
  const pagination = operations[operation]?.pagination;
  if (!pagination || pagination.collection !== collection) throw new VatTransportError("invalid_request");
  const rules = pagination;

  function checkCursor(value: unknown, metadata?: HttpResponseMetadata): asserts value is string {
    if (typeof value !== "string" || !value.trim() || (rules.uuid && !uuidCursor.test(value))) {
      throw new VatTransportError("invalid_cursor", metadata);
    }
  }

  function fingerprint(cursor: string): Promise<string> {
    // UUID spelling is case insensitive. The request still uses the original cursor.
    return sha256Hex(cursorEncoder.encode(rules.uuid ? cursor.toLowerCase() : cursor));
  }

  function create(options: PaginationOptions<Name>) {
    const lease = start();
    const local = new AbortController();
    const caller = options.signal;
    if (caller !== undefined && !(caller instanceof AbortSignal)) throw new VatTransportError("invalid_request");
    const signal = AbortSignal.any(caller === undefined ? [lease.signal, local.signal] : [lease.signal, local.signal, caller]);
    const limit = integerInRange(options.maxPages ?? 10_000, 1, 100_000);
    const filters = Object.freeze({ ...options.query });
    const headers = Object.freeze({ ...options.headers });
    const controls: HttpRequestOptions = Object.freeze({
      signal,
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      ...(options.deadlineMs === undefined ? {} : { deadlineMs: options.deadlineMs }),
    });

    function check() {
      lease.check();
      if (signal.aborted) throw new VatTransportError("aborted");
    }

    async function* sequence(): AsyncGenerator<ApiResult<Name>, void, undefined> {
      check();
      const initialCursor: unknown = Reflect.get(filters, rules.parameter);
      if (initialCursor !== undefined) checkCursor(initialCursor);
      let cursor = initialCursor;
      const seen = new Set<string>();
      if (cursor !== undefined) seen.add(await fingerprint(cursor));
      check();
      const context = await lease.context({ ...controls, headers });
      check();
      // Ordinary pagination anchors the verified starting context. Strict requests supply their own binding.
      const pageHeaders = context.expectedContext === undefined ? headers : { ...headers, [contextHeader]: context.expectedContext };

      for (let page = 1; ; page++) {
        check();
        const query = cursor === undefined ? filters : { ...filters, [rules.parameter]: cursor };
        const response = await lease.request(operation, { ...controls, query, headers: pageHeaders });
        check();
        const { metadata } = response;
        if (metadata.environment !== undefined && metadata.environment !== context.environment) {
          throw new VatTransportError("context_mismatch", metadata);
        }
        if (response.kind !== "json" || !response.data || typeof response.data !== "object" ||
            !Array.isArray(Reflect.get(response.data, collection))) {
          throw new VatTransportError("malformed_response", metadata);
        }
        const present = Object.hasOwn(response.data, rules.response);
        const next: unknown = present ? Reflect.get(response.data, rules.response) : undefined;
        const finished = (!present && rules.end.includes("omitted")) || (next === null && rules.end.includes("null"));
        if (!finished) {
          checkCursor(next, metadata);
          const nextFingerprint = await fingerprint(next);
          check();
          if (seen.has(nextFingerprint)) throw new VatTransportError("invalid_cursor", metadata);
          seen.add(nextFingerprint);
          cursor = next;
        }
        yield response as ApiResult<Name>;
        if (finished) return;
        check();
        if (page >= limit) throw new VatTransportError("pagination_limit", metadata);
      }
    }

    return { local, sequence, check };
  }

  return Object.freeze({
    pages(options: PaginationOptions<Name> = {}) {
      const { local, sequence } = create(options);
      return iterator(sequence(), local);
    },
    items(options: PaginationOptions<Name> = {}) {
      const { local, sequence, check } = create(options);
      return iterator((async function* () {
        for await (const page of sequence()) {
          const records: readonly PageItem<Name, Key>[] = Reflect.get(page.data, collection);
          for (const record of records) {
            check();
            yield record;
          }
        }
      })(), local);
    },
  });
}
