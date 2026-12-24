# CAISSA residual security review — 2026-12-23

Reviewed against the published Insights baseline `1e35e2e6119e87dd5e6226cb26e25e5eba29ed1f`.
This branch changes the local controls below. It does not alter provider configuration.
Source register: `docs/security/PR117_POLYGLOT_RESIDUAL_RISK_REGISTER.md`

This review does not reinterpret a compensating control as closure. A row is
`FIXED` only for the bounded code condition named in the evidence column.
Provider-wide quotas, durable leases, retention enforcement, and legacy-host
log destruction remain `BLOCKED` until their external acceptance evidence is
available.

| Residual | Disposition | Evidence / remaining gate |
| --- | --- | --- |
| FICS connection admission | **BLOCKED** | Per-session message, idle, and lifetime controls exist. Deployment-wide and per-source connection leases require a durable edge coordination store and staged load evidence. |
| FICS password logging | **FIXED IN CODE · OPERATIONS ON HOLD** | The local bridge logs command byte counts and close codes. A loopback test verifies that browser text, TCP data and peer close reasons stay out of logs. Keep the legacy bridge offline pending an authorized review of historical PM2 logs, retention and credential rotation. |
| Scanner inference admission | **PARTIAL** | The handler shares admission across calls within a warm instance. Timed-out inference retains its slot until native completion and overload receives `503`. Distributed admission and terminable inference still need separate controls. |
| Scanner retained storage | **BLOCKED** | Ownership and private-read controls exist. Transactional rows/bytes/account quotas and a retention cleanup job require a separately reviewed migration and deployed scheduler. |
| SmallChess proxy buffering | **FIXED** | The legacy allowlisted proxy is a `410` tombstone and never contacts SmallChess. CAISSA-owned collections remain the supported source. |
| PGN Mentor deployment quota | **PARTIAL; BLOCKED** | Draft PR #161 caps decoded streaming bytes and accepts valid gzip/chunked upstream responses. A provider-wide quota/lease still requires shared infrastructure. |
| Opening cache thrash | **BLOCKED** | Pinning, timeout, same-key single-flight, and active-key guards exist. Cross-instance build leasing or precomputed pages require durable storage and deployment validation. |
| Library sync storage | **PARTIAL** | Pushes reject bodies over 1 MiB, arrays over 200 items, malformed items and items over 64 KiB. The client separates batches, checks acknowledged counts and keeps edits pending. Per-account stored-byte accounting and shared write quotas require transactional database support. |
| PGN parser post-limit | **BLOCKED** | Input is capped at 10 MiB and parsing runs in a replaceable Worker, but grammar parsing precedes structural game/node limits. Closure requires in-parse budgets or a hard wall-clock Worker termination test. |
| Scanner image decode | **BLOCKED** | Encoded-size, known-dimension, and canvas limits exist. Deterministic metadata/frame checks and isolated decode require browser/runtime implementation and adversarial fixtures. |
| Lichess relay | **PARTIAL; BLOCKED** | The relay now rejects declared or actual responses over 5 MiB and already has an eight-second abort and strict parameters. Shared quota, request coalescing, and reusable cache require durable deployment state. |

## Verification

`node --test --test-concurrency=2 tests/security-residual-controls.test.js tests/lichess-games-route.test.js tests/scanner-public-beta.test.js tests/scanner-public-image-admission.test.js tests/platform-security-policy.test.js tests/api-auth-contract.test.js tests/fics-gateway-config.test.js tests/legacy-security-containment.test.js tests/eae015a-relay-artifact.test.js tests/fics-bridge-log-privacy.test.js`

Exercise cancellation for unread responses rejected at the headers, stalled
streams, request cancellation and decoded byte limits. Library checks cover the
UTF-8 size of serialized JSON, per-array limits and object entries. Validate
the legacy PGN endpoint separately from collection attribution and links.

Stop rollout if a client still calls the retired endpoint, if payloads reach
FICS logs, or if cancellation or resource caps fail. Keep the legacy gateway
out of deployment pending operational review. A rollback must keep the
retired endpoint and sensitive logging disabled.

## Deployment gates

- Do not deploy the legacy FICS Node bridge until historical-log purge/rotation
  is attested and its network admission design is reviewed.
- Do not enable public Scanner inference without a deployment-wide concurrency
  design and cost/timeout telemetry.
- Do not claim storage-risk closure without transactional quota migrations,
  cleanup scheduling, and preview rollback evidence.
- Do not stress production providers to validate quotas. Use preview or a
  disposable environment with synthetic upstreams.
