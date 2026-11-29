# VAT Engine Durable

`@vat-engine/durable` is an opt-in server-side enqueue API for CORE committed supplies. It uses a
storage adapter supplied by the application. `@vat-engine/durable-postgres` is the PostgreSQL 18
reference adapter. This candidate persists jobs and exposes their local status. It has no worker or
credential resolver. Keep using the independent Direct SDK for immediate requests.

Enroll a binding using a destination and context identity verified by a trusted operator. Give the
binding a non-secret application alias such as `ref:secrets/vat-merchant-a`. The application owns
enrollment authorization and access to the queue. The queue accepts the operational data environment
`production`, which is also reported by DEVELOP operational credentials. Treat the exact enrolled base
URL, including its path prefix, as part of the identity.

Use the verified binding ID to enqueue sales and corrections. Supply bigint or safe integer values
for int64 fields. A correction supplies a local `saleJobId` for the exact original sale revision.
Capture source facts, including supplier establishment and dispatch, when recording the business event.
An omitted or effectively blank country leaves the job in `needs_attention`. The check uses the
CORE whitespace and assigned ISO alpha-2 rules. Invalid country input is rejected. Supplied values
remain unchanged in the immutable intent, and enqueue never looks up mutable Source Profile defaults.
A correction whose sale has no receipt enters `waiting_dependency` once its historical facts are
complete.

Enqueue issues zero API calls. An identical normalized intent returns the original job and retained
status even at capacity. On `local_outcome_unknown`, retry exactly the same intent on the authoritative
writer. Persist the identity and payload in the application's own transaction or outbox if an
application restart must reconstruct that retry. Use the error code for diagnostics and keep input
bodies, credential aliases and durable database contents in the application’s private storage.

JavaScript strings must already have been decoded from valid UTF-8. Decode bytes with a fatal UTF-8
decoder before constructing the input. JavaScript strings with unpaired surrogates are rejected.
