# Feature Specification: CXI-2 gRPC Context Driver

**Feature Branch**: `118-cxi-grpc-driver`
**Created**: 2026-08-17
**Status**: Draft
**Input**: User description: "CXI-2: an out-of-process gRPC driver for the CXI-1 ContextDriver interface (libs/cxi, feature 117, merged to dev), per docs/architecture/context-sharing-interface.md §4/§11's own staging ('CXI-2: gRPC adapter + CXI_ENDPOINT; the postgres driver runnable out-of-process; conformance run in CI's workflow_dispatch integration job'). CXI-1 shipped exactly two in-process TypeScript implementations of the ContextDriver interface, bound at compile time with explicitly no runtime selection (FR-014 in that feature's own spec). This feature adds the first out-of-process driver form: a gRPC service contract for ContextDriver's five operations (append/read/head/setPresence/listPresence), a driver-side gRPC server wrapping PostgresContextDriver's existing logic verbatim, and a core-api-side gRPC client adapter implementing the same ContextDriver TypeScript interface — so RoomStateService/EdgeService need zero code change. Scoped to only what CXI-1 actually shipped (no Space/Semantic/Feed RPCs). Selection via CONTEXT_DRIVER=grpc + CXI_ENDPOINT=unix:///path (the CSI CSI_ENDPOINT convention), default unchanged (PostgresContextDriver, compile-time bound). Error classes (ContextDriverConflictError/ContextDriverNotFoundError) must round-trip losslessly through gRPC status codes. Out of scope: a tacnode driver (CXI-3), publishing outside the monorepo, Space/Semantic/Feed RPCs, actually enabling this in any real environment, a Helm/sidecar manifest."

## Clarifications

### Session 2026-08-17

- Q: The existing `libs/cxi/conformance/conformance-suite.ts` is the feature's own primary correctness bar. Should the gRPC client/server pair be exercised by (a) running the exact same suite a third time via a new thin harness spec (mirroring how `postgres-context-driver-conformance.integration-spec.ts` already runs it against `PostgresContextDriver`), or (b) modifying the suite itself to also spin up a server process internally? → A: **(a) — a new thin harness spec, suite unmodified.** This is the ONLY option consistent with the feature's own stated success criterion ("the SAME conformance suite... with zero modification to that suite") and with how CXI-1 itself already proved two drivers this way — the suite stays driver-agnostic and process-topology-agnostic; a spec file owns starting/stopping the real server process and constructing the client adapter, exactly like the existing Postgres harness already owns opening a Testcontainers connection.
- Q: `CXI_ENDPOINT=unix:///path/to/socket` needs a real path at test time. Should the Testcontainers integration harness run the gRPC server as (a) an actual separate OS process (spawned via Node's `child_process`, listening on a socket file in a temp directory), or (b) an in-process gRPC server bound to a local socket within the SAME Jest worker (skipping real process isolation for speed)? → A: **(a) — a real separate process.** The feature's whole point is proving the OUT-OF-PROCESS form works — an in-process gRPC server would prove the wire protocol's shape but not the actual failure modes (a crashed/slow server process, a stale socket file, connection-refused) an operator would hit in production. `apps/core-api/test/integration/mcp-bridge.ts`'s existing `McpProcess` helper (a real `landfall serve` subprocess wrapper, used by `edge-live-investigation.integration-spec.ts`) is the established precedent for spawning and cleanly tearing down a real child process from a Testcontainers spec, and this feature reuses that same discipline rather than a lighter-weight shortcut.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A platform engineer runs the context store out-of-process without touching product code (Priority: P1)

An engineer needs the context driver to run as its own separately-deployable, separately-scalable process — for example, to place it behind a resource boundary distinct from `core-api`, or as a first step toward eventually swapping in a non-Postgres backend without a second rewrite — without modifying `RoomStateService`, `EdgeService`, or any other code above the driver interface CXI-1 already established.

**Why this priority**: This is the entire reason CXI-2 exists. If running the driver out-of-process required touching application code, the interface boundary CXI-1 built would not have actually paid for itself yet.

**Independent Test**: Start a real, separate gRPC server process wrapping the existing Postgres driver logic; point `core-api` at it via `CONTEXT_DRIVER`/`CXI_ENDPOINT`; run the application's existing edge/context-sharing behavior against it with zero changes to any code above the driver boundary; confirm behavior is identical to the in-process driver.

**Acceptance Scenarios**:

1. **Given** a running gRPC driver server process wrapping the Postgres driver, **When** `core-api` is started with `CONTEXT_DRIVER=grpc` pointed at that server, **Then** every existing edge/context-frame behavior (join, contribute, heartbeat, read the frame, read a delta, search) works exactly as it does against the in-process driver, with no code change in `RoomStateService`/`EdgeService`. This is verified concretely, not just asserted: the existing `edge-context-frame.integration-spec.ts` scenario is re-run under `CONTEXT_DRIVER=grpc`, and the existing `edge-live-investigation.integration-spec.ts` cross-instance-fan-out scenario is re-run in a dedicated `CONTEXT_DRIVER=grpc` companion spec (`edge-live-investigation-grpc.integration-spec.ts`) — this second one is the specific check that catches a realtime-broadcast regression a merely-passing conformance suite would miss, since the conformance suite makes no realtime assertions of its own (a real gap an Opus review of this feature's own plan found: the gRPC server process runs with no Socket.IO server of its own bound to it, so its realtime publish would otherwise silently no-op).
2. **Given** `core-api` is started with `CONTEXT_DRIVER` unset (or explicitly `postgres`), **When** the application runs, **Then** it uses the in-process `PostgresContextDriver` exactly as it does today — byte-identical default behavior, proven by the existing `edge-context-frame.integration-spec.ts` and `edge-live-investigation.integration-spec.ts` passing unmodified.
3. **Given** the gRPC driver server process is unreachable (not started, crashed, or the socket path does not exist), **When** `core-api` attempts to start with `CONTEXT_DRIVER=grpc`, **Then** it fails fast with a clear, actionable error at startup rather than a confusing failure the first time a request is served.

---

### User Story 2 - The gRPC form is exactly as correct as the in-process form (Priority: P1)

Whoever is responsible for this interface's correctness guarantees needs assurance that moving a driver out-of-process does not silently weaken any behavior CXI-1 already proved — ordering, idempotency under concurrency, tenant isolation, and honest capability declaration must all hold identically for a driver reached over gRPC.

**Why this priority**: An out-of-process transport is exactly the kind of change that could silently break error propagation, ordering guarantees, or concurrency behavior through serialization boundaries the in-process form never had to cross; without this proof, CXI-2 would be trading a correctness property CXI-1 spent real effort establishing for an operational convenience.

**Independent Test**: Run the existing, unmodified driver-agnostic conformance suite (already proven against the two CXI-1 drivers) against the gRPC client adapter talking to a real server process; every check passes identically, with zero modification to the suite itself.

**Acceptance Scenarios**:

1. **Given** a real gRPC driver server process wrapping the Postgres driver, **When** the existing conformance suite is run against the gRPC client adapter, **Then** every check (ordering, idempotent replay under genuine concurrency, conditional-append conflict handling, presence TTL, cross-tenant refusal) passes without any change to the suite's own code.
2. **Given** two concurrent client-side append calls sharing the same idempotency key, both reaching the driver over gRPC, **When** both resolve, **Then** the recorded knowledge contains exactly one entry — the SAME guarantee already proven for the in-process form, now proven across a real process boundary.

---

### User Story 3 - A driver-specific error is never flattened into a generic transport failure (Priority: P2)

A developer working against the gRPC-fronted driver needs to be able to tell "this write conflicted with another one, retry" apart from "this incident doesn't exist" apart from "the driver process is unreachable" — the same three distinguishable outcomes the in-process form already provides — rather than a single opaque RPC-failed error that forces guessing.

**Why this priority**: `EdgeService`'s own error handling (a real regression found and fixed earlier in this same session, in the in-process form) depends on distinguishing these error classes by type, not by parsing a message string; losing that distinction across the gRPC boundary would silently reintroduce the exact class of bug the in-process form's own fix just closed, one layer further out.

**Independent Test**: Trigger each of the driver's distinguishable error conditions (a stale conditional-append seq, an unknown/cross-tenant incident id, a genuinely unreachable server process) through the gRPC client adapter; confirm each produces the correct, distinguishable client-side error type — not a single generic failure shape for all three.

**Acceptance Scenarios**:

1. **Given** a gRPC-fronted driver, **When** a conditional append is attempted with a stale `expectedSeq`, **Then** the client-side call throws the SAME `ContextDriverConflictError` type the in-process driver throws for the identical condition.
2. **Given** a gRPC-fronted driver, **When** `read`/`head`/`append` is attempted against an unknown or cross-tenant incident id, **Then** the client-side call throws the SAME `ContextDriverNotFoundError` type the in-process driver throws for the identical condition.
3. **Given** the gRPC server process is genuinely unreachable mid-session (crashed after a successful startup check), **When** any driver call is attempted, **Then** the failure is distinguishable from both error types above — a caller can tell "the driver refused this specific request" apart from "the driver could not be reached at all."

### Edge Cases

- What happens when the gRPC server process restarts while `core-api` holds an open connection? The client adapter must reconnect and subsequent calls must succeed once the server is back — a transient outage must not require a `core-api` restart to recover from.
- What happens when a very large read (a long incident timeline) is requested over gRPC? The response must not silently truncate — either it completes correctly or it fails with a clear, distinguishable error, never a partial result presented as complete.
- What happens if two different `core-api` instances (replicas) are each configured with `CONTEXT_DRIVER=grpc` pointed at the same server process? Every existing multi-replica guarantee (a single shared source of truth, no per-replica drift) must hold exactly as it does for two replicas sharing one Postgres database today.
- What happens when the idempotency-table advisory lock the Postgres driver already relies on is held by a request that arrives via gRPC at the same moment as one arriving in-process (a mixed deployment mid-migration)? Both must serialize correctly against the SAME lock — the transport a request arrived over must not create a second, uncoordinated concurrency domain.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST define a gRPC service contract covering exactly the five operations the existing `ContextDriver` TypeScript interface already defines (append, read, head, setPresence, listPresence) — no additional RPCs for capabilities the in-process interface does not yet have.
- **FR-002**: The system MUST provide a gRPC server that fulfills this contract by delegating to the EXISTING `PostgresContextDriver` class's logic, without reimplementing its idempotency, concurrency, or isolation behavior a second time.
- **FR-003**: The system MUST provide a gRPC client adapter that implements the SAME `ContextDriver` TypeScript interface every existing in-process driver implements, so no code above the driver boundary requires any change to use it.
- **FR-004**: The system MUST let a deployment select the gRPC driver via configuration (`CONTEXT_DRIVER=grpc` plus an endpoint address), read once at application startup — never selected per-request or changed at runtime without a restart.
- **FR-005**: The system MUST preserve today's default behavior exactly: when the gRPC driver is not explicitly selected, the application MUST use the existing in-process `PostgresContextDriver`, unchanged.
- **FR-006**: The system MUST translate the driver's two distinguishable error conditions (a stale conditional-append, an unknown/cross-tenant scope) across the gRPC boundary such that the client-side caller receives the SAME distinguishable error type the in-process driver already produces for each condition — never a single generic transport-failure shape for both. "Same type" means the actual class (verifiable via `instanceof ContextDriverConflictError`/`instanceof ContextDriverNotFoundError`, the exact check `EdgeService`/`room-state.port.ts` perform in production), not merely a matching `.name` or message string.
- **FR-007**: The system MUST distinguish "the driver refused this specific request" (a real error response) from "the driver could not be reached at all" (a transport-level failure) as two different outcomes a caller can tell apart.
- **FR-008**: The system MUST fail fast and clearly at application startup if the gRPC driver is selected but its endpoint is unreachable, rather than allowing the application to start and fail confusingly on the first real request.
- **FR-009**: The system MUST support a local, non-networked endpoint form (a Unix domain socket) suitable for a same-host deployment without requiring a routable network address.
- **FR-010**: The existing driver-agnostic conformance suite MUST pass, unmodified, when run against the gRPC client adapter talking to a real, separately-running server process.
- **FR-011**: The system MUST NOT change any existing behavior of `RoomStateService`, `EdgeService`, or any other code above the driver interface boundary.
- **FR-012**: The system MUST NOT introduce a third-party out-of-process backend (e.g., a `tacnode` driver), publish any part of this outside the monorepo, add RPCs for capabilities with no in-process counterpart (Space/Semantic/Feed), or enable this driver form in any real deployed environment — all explicitly deferred to later, separately-scoped work.

### Key Entities

- **gRPC Service Contract**: The proto3 definition of the five `ContextDriver` operations, their request/response shapes, and the error/status-code mapping — the wire-level counterpart to `libs/cxi/src/driver.ts`'s existing TypeScript interface.
- **Driver Server Process**: A separately-deployable process fulfilling the gRPC contract by wrapping the existing `PostgresContextDriver` — the out-of-process counterpart to today's in-process binding.
- **Driver Client Adapter**: The in-process TypeScript class implementing `ContextDriver` by making gRPC calls to a Driver Server Process — what `core-api` is actually bound to when the gRPC form is selected.
- **Endpoint**: The address (a Unix socket path, or a documented TCP alternative) a Driver Client Adapter connects to.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of the application's existing edge/context-sharing behavioral tests pass, re-run specifically under `CONTEXT_DRIVER=grpc` (`edge-context-frame.integration-spec.ts`, and the cross-instance realtime-fan-out scenario via `edge-live-investigation-grpc.integration-spec.ts`), with zero code change above the driver boundary. Naming both by name matters: a passing conformance suite alone (SC-002) would not have caught the realtime-fan-out gap this feature's own planning review found, since that suite asserts no realtime behavior.
- **SC-002**: The existing driver-agnostic conformance suite passes 100% against the gRPC client/server pair, with zero modification to the suite's own code.
- **SC-003**: In a concurrent-retry test conducted entirely over the gRPC transport, the recorded knowledge contains exactly one entry per unique retry identifier, with zero duplicates — identical to the in-process guarantee.
- **SC-004**: 100% of the three distinguishable error conditions (stale conditional-append, unknown/cross-tenant scope, unreachable server) produce the correct, distinguishable outcome on the client side, verified by a direct test that asserts the concrete error CLASS via `instanceof` (matching how `EdgeService`/`room-state.port.ts` actually branch in production) — not merely a matching `.name` string, which would pass against a shape-compatible-but-wrong class.
- **SC-005**: With the gRPC driver form not explicitly selected, 100% of existing default-configuration behavior is unchanged, verified by the pre-existing regression suite passing with at most one narrow, deliberate exception: `room-state-exclusivity.structural.spec.ts`'s assertion that no DI-token indirection exists for `CONTEXT_DRIVER` is superseded by this feature's own necessary runtime-selection change (FR-004) and is updated, not left to fail — its replacement assertion continues to guard the property that actually matters (the default resolves to `PostgresContextDriver` directly, `InMemoryContextDriver` never appears in production wiring, no undocumented third implementation is silently wired in). No other pre-existing spec is modified.

## Assumptions

- This feature formalizes CXI-2 exactly as staged in `docs/architecture/context-sharing-interface.md` §11, building directly on CXI-1 (feature 117, merged) rather than re-deriving the driver interface from scratch.
- "The existing conformance suite" means `libs/cxi/conformance/conformance-suite.ts` exactly as CXI-1 shipped it (plus this session's own post-merge Fable-review fixes) — this feature is a new consumer of that suite, not a modifier of it.
- The gRPC server process wraps `PostgresContextDriver` specifically (the one production in-process driver) — it does not need its own independent storage logic; a future driver targeting a genuinely different backend (CXI-3) is separately scoped.
- Actually enabling `CONTEXT_DRIVER=grpc` in any real deployed environment (`dev` or `prod`), and any Helm/sidecar/Docker Compose manifest for running the server process alongside `core-api` in a real deployment, is explicitly out of scope — this feature proves the mechanism via Testcontainers-backed integration tests only, the same posture CXI-1's own migration held (applied to Testcontainers, never to a live environment, within this session).
- No new npm dependency is assumed pre-approved — the gRPC library choice (and the buy-vs-build evidence for it, per Constitution Principle I) is a `research.md` decision for the planning phase, not decided here.
- One pre-existing structural test (`room-state-exclusivity.structural.spec.ts`) asserts today that `CONTEXT_DRIVER` has no DI-token indirection at all — a property FR-004 necessarily supersedes the moment runtime selection exists. That assertion is updated (not left red, and not silently deleted) to guard what still matters instead; every OTHER pre-existing test is expected to pass with zero modification, and this is the one named, deliberate exception, not an unnamed one discovered during implementation.
