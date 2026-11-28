# Changelog

## 0.1.0-rc.1

Unpublished Gate A review candidate for direct HTTP use. Hosted strict-context acceptance and contract reconfirmation remain pending.

- Add typed server-side methods for the 55 operations in the pinned public CORE contract.
- Preserve declared signed 64-bit integers as bigint, decimal strings as strings and original export bytes.
- Provide opt-in strict context protection, immutable request snapshots, operation-specific replay, bounded deadlines and circuit breaker diagnostics.
- Add cursor iterators, download integrity checks and server-side usage guidance.
- Support Node.js 22.13+, 24.x and 26.x through a synchronous ESM entry point that supports import and require.

Durable delivery is unavailable in this package.
