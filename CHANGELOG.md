# Changelog

## 0.1.0 — candidate

- Prepare the first stable Direct package with 55 typed CORE operations, exact financial values,
  opt-in strict context protection, and no runtime dependencies.
- Synchronize the public CORE descriptions for normalized 160-byte UTF-8 supply references.
- Include documentation for installation, authentication, downloads, and operational workflows.

Registry publication and review of the exact candidate archive are pending.

## 0.1.0-rc.3

- Synchronize the positive signed int64 path parameter for immutable Union OSS exports. A locked export record's `bigint` ID can be passed directly to the download method. Unsafe number inputs are rejected before dispatch.

## 0.1.0-rc.2

- Synchronize the public CORE contract for both sandbox Union OSS filing rejections. Each returns HTTP 403, `sandbox_filing_unavailable`, and a required `detail`.

## 0.1.0-rc.1

Historical unpublished Direct candidate. At that revision, hosted strict-context acceptance and contract reconfirmation were pending.

- Add typed server-side methods for the 55 operations in the pinned public CORE contract.
- Preserve declared signed 64-bit integers as bigint, decimal strings as strings and original export bytes.
- Provide opt-in strict context protection, immutable request snapshots, operation-specific replay, bounded deadlines and circuit breaker diagnostics.
- Add cursor iterators, download integrity checks and server-side usage guidance.
- Support Node.js 22.13+, 24.x and 26.x through a synchronous ESM entry point that supports import and require.

Separate opt-in durable packages were qualified later.
