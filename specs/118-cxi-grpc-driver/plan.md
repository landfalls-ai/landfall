# Implementation Plan: CXI-2 gRPC Context Driver

**Branch**: `118-cxi-grpc-driver` | **Date**: 2026-08-17 (revised) | **Spec**: `specs/118-cxi-grpc-driver/spec.md`
**Input**: Feature specification from `/specs/118-cxi-grpc-driver/spec.md`

**Revision note**: this plan was substantially reworked after an Opus review of the first draft found real, load-bearing bugs — most seriously that the in-process `PostgresContextDriver`'s realtime broadcast (feature 117's own post-merge fix) would silently die in a separate process with no bound Socket.IO server, that the first draft's `capabilities()` caching design could not actually work (an async RPC cannot populate a value a synchronous constructor returns), and that an existing structural test would fail on the very first change this feature makes. All three, plus several smaller corrections, are addressed below and in `research.md`'s own revision note.

## Summary

CXI-1 (feature 117, merged) shipped the `ContextDriver` TypeScript interface and two in-process implementations. This feature adds the first out-of-process form: a proto3/gRPC contract mirroring `ContextDriver`'s five operations, a `CxiGrpcServerModule` — a second NestJS bootstrap entry point living inside the EXISTING `apps/core-api` project, importing a deliberately narrow slice of its module graph (research.md R1) — exposing the real `PostgresContextDriver` over that contract, and a `GrpcContextDriver` client adapter (constructed via an async `connect()` factory, research.md R5) implementing `ContextDriver` so `RoomStateService`/`EdgeService` need zero code change. Selection is `CONTEXT_DRIVER=grpc` + `CXI_ENDPOINT=unix:///...`, read once at NestJS module-init, failing bootstrap fast and clearly on any misconfiguration or unreachable endpoint (FR-008, research.md R10). The server process binds `RealtimePublisher` to a Redis-backed emitter so the existing post-commit realtime broadcast genuinely reaches every replica's real Socket.IO server, not a silent no-op (research.md R9). The existing `libs/cxi/conformance/conformance-suite.ts` — unmodified — is the primary correctness bar, run against the gRPC pair via a new integration spec that spawns a real, separate server process under `ts-node` (research.md R8).

Explicitly not built: a `tacnode` driver (CXI-3), any public-repo split, Space/Semantic/Feed RPCs, a Helm/sidecar manifest, or enabling this in any real environment.

## Technical Context

**Language/Version**: TypeScript 5.x (Node 20). Proto3 for the wire contract.
**Primary Dependencies**: `@nestjs/microservices` (NEW), `@grpc/grpc-js`/`@grpc/proto-loader` (NEW, pinned to the versions already resolved in `pnpm-lock.yaml` as `@nestjs/terminus`'s own peers — research.md R2), `@socket.io/redis-emitter` (NEW — the companion package to `@socket.io/redis-adapter`, already a dependency, that makes the server process's realtime publish real — research.md R9).
**Storage**: None new — the server process wraps `PostgresContextDriver` verbatim, using the same Postgres/Redis this codebase already runs.
**Testing**: Jest; a new integration spec spawning a real server subprocess via `ts-node/register/transpile-only` (research.md R8) and running `libs/cxi/conformance/conformance-suite.ts` — unmodified — against a `GrpcContextDriver.connect()`-constructed client.
**Target Platform**: `apps/core-api`'s existing Nx project; a second bootstrap entry point importing a narrow, explicitly-enumerated module slice (research.md R1) — not `EdgeModule`, not a new Nx app.
**Project Type**: Backend addition inside the existing monorepo. Zero new Nx projects.
**Performance Goals**: No new latency budget; the gRPC hop is a real cross-process round trip, accepted because this form is opt-in and not enabled in any real environment by this feature.
**Constraints**: Zero change to `RoomStateService`/`EdgeService` (FR-011). The default (`CONTEXT_DRIVER` unset or `postgres`) is byte-identical to today (FR-005). No new durable event type, no new database table. `setPresence`/`listPresence` must never throw across the gRPC boundary, matching the interface's existing contract (data-model.md, research.md's B4 finding).
**Scale/Scope**: One new `.proto` file, one new server module + controller + bootstrap entry point, one new client adapter, three new shared `libs/cxi/src/grpc/*` modules (error codes, payload codec, loader options), one new error class, two new `AppConfigService` accessors, one MODIFIED structural test, one new integration spec, zero new Nx projects.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **Principle I (Buy/Adopt Over Build)**: PASS. `@nestjs/microservices`' gRPC transport is the Constitution's own named building block (research.md R2); `@socket.io/redis-emitter` is the official companion to `@socket.io/redis-adapter`, which this codebase already depends on and already uses for the identical cross-replica fan-out problem (research.md R9) — not a new pattern, the SAME one already proven, extended to a process with no Socket.IO server of its own.
- **Principle II (Security & Multi-Tenant Isolation First)**: PASS, unchanged from the first draft's reasoning — the gRPC server is a thin RPC-to-method adapter over `PostgresContextDriver`, which already carries its own explicit tenantId check (feature 117 R12b), inherited by construction. Two operational notes recorded in research.md R7 (Unix-socket filesystem permissions are the access-control boundary for the form this feature actually builds; mTLS remains deferred for any real TCP deployment, out of scope).
- **Principle III (Scale & Statelessness)**: PASS. The server process itself is stateless; research.md R1 explicitly names and accepts that it also runs a second, independent `OutboxRelayWorker` instance — a duplicate of a pattern Principle III already requires to be safe under multiple concurrent replicas, not a new risk.
- **Principle IV (Event-Sourced Truth)**: PASS, unchanged — no new event type, no new write path; the server delegates to the exact same `appendEventInTx`/realtime-publish-after-commit logic feature 117 already proved correct, now genuinely reachable (research.md R9) rather than silently dropped.
- **Principle V (Human-in-the-Loop)**: N/A.
- **Principle VI (Monorepo & Framework Discipline)**: PASS, with the same recorded structural decision as the first draft (a second bootstrap entry point, not a new Nx app) — but now backed by the ACTUAL, verified module-dependency cost (research.md R1: five `@Global` modules `IncidentsService` genuinely requires, not an unverified "reconstruct AppModule's globals" estimate) rather than an unverified claim of cheapness.
- **Principle VII (Spec-Driven, Test-Backed Delivery)**: PASS. FR-010/SC-002 reuse feature 117's own proven conformance suite verbatim; SC-001 is now backed by a concrete verification step (running `edge-live-investigation.integration-spec.ts` under the gRPC form specifically, added because that is the exact spec that would have caught the realtime-fan-out gap research.md R9 fixes — see quickstart.md).

No violations requiring Complexity Tracking beyond the one recorded structural decision (Principle VI, scope-fit justification).

## Project Structure

### Documentation (this feature)

```text
specs/118-cxi-grpc-driver/
├── plan.md              # This file
├── research.md          # Phase 0 output (revised)
├── data-model.md         # Phase 1 output (revised)
├── quickstart.md         # Phase 1 output (revised)
├── contracts/
│   └── cxi.proto                  # Phase 1 output (revised — payload_json, not Struct)
└── tasks.md              # Phase 2 output
```

### Source Code (repository root)

```text
libs/cxi/
├── proto/
│   └── cxi.proto                          # NEW — the actual @grpc/proto-loader source of truth
├── src/
│   ├── driver.ts                          # MODIFIED — adds ContextDriverUnavailableError
│   └── grpc/
│       ├── error-codes.ts                 # NEW — the ContextDriver error <-> gRPC status mapping (data-model.md's corrected table), shared by client AND server
│       ├── payload-codec.ts               # NEW — DriverEvent.payload <-> payload_json string (research.md R3 — plain JSON, not Struct)
│       ├── loader-options.ts              # NEW — CXI_PROTO_LOADER_OPTIONS (research.md R6), shared by client AND server
│       └── proto-path.ts                  # NEW — one resolution helper for cxi.proto's filesystem path (data-model.md, closes gap M2)
└── test/
    ├── grpc-error-codes.spec.ts           # NEW — pure unit tests for the mapping, both directions
    └── grpc-payload-codec.spec.ts         # NEW — pure unit tests, incl. a round-trip fidelity case (the exact values Struct would have lost)

apps/core-api/src/edge/
├── postgres-context-driver.ts             # UNCHANGED — wrapped verbatim
├── grpc-context-driver.ts                 # NEW — GrpcContextDriver, async connect() factory (research.md R5)
├── grpc-context-driver.spec.ts            # NEW — unit tests (mocked gRPC client), incl. instanceof assertions on thrown errors
├── cxi-grpc-server.module.ts              # NEW — CxiGrpcServerModule (research.md R1's exact import/provider list)
├── cxi-grpc-server.controller.ts          # NEW — ContextDriverGrpcController, @GrpcMethod handlers delegating to PostgresContextDriver
├── cxi-grpc-server.main.ts                # NEW — the bootstrap entry point: createMicroservice, stale-socket unlink (R7), RealtimePublisher/Emitter binding BEFORE listen() (R9)
├── edge.module.ts                         # MODIFIED — CONTEXT_DRIVER provider factory (AppConfigService-driven; default unchanged)
└── room-state-exclusivity.structural.spec.ts  # MODIFIED — the third assertion (previously asserting NO DI-token indirection for CONTEXT_DRIVER at all) is rewritten to guard what still matters: the default branch returns PostgresContextDriver directly, InMemoryContextDriver never appears in production wiring, and no THIRD candidate implementation is silently wired in. The property (a small, closed, reviewable set of bindings — never a fourth added quietly) is preserved, not weakened; the file's own header comment records why CXI-1's original "zero DI-token indirection" framing was specific to CXI-1 not yet needing selection, superseded by design the moment CXI-2 legitimately needs it.

libs/config/src/
└── config.schema.ts / app-config.service.ts  # MODIFIED — contextDriver/cxiEndpoint accessors (research.md R10)

apps/core-api/webpack.config.js             # MODIFIED — a second webpack config for a genuine production build of cxi-grpc-server.main.ts (data-model.md — NOT needed for this feature's own Testcontainers verification, which spawns via ts-node; recorded as its own task since a real build is part of "the mechanism actually works", not deferred silently)

apps/core-api/test/integration/
├── cxi-grpc-driver-conformance.integration-spec.ts   # NEW — spawns a real server subprocess (research.md R8), runs the UNMODIFIED conformance suite against GrpcContextDriver
├── cxi-grpc-server-process.ts                        # NEW — the real-subprocess spawn/health-check/teardown helper (mirrors McpProcess's shape, corrected spawn command per R8)
├── edge-context-frame.integration-spec.ts             # RE-RUN under CONTEXT_DRIVER unset (unmodified) AND, in a new companion spec below, under CONTEXT_DRIVER=grpc
└── edge-live-investigation-grpc.integration-spec.ts   # NEW — the SAME cross-instance-fan-out scenario edge-live-investigation.integration-spec.ts already proves for the in-process driver, run once against the gRPC form specifically — this is what actually verifies SC-001/research.md R9's fix, not merely a passing conformance suite
```

**Structure Decision**: The wire contract and its codec/mapping modules live in `libs/cxi` (pure, shared by client and server, matching that library's existing purity discipline). The server bootstrap, controller, module, and client adapter live in `apps/core-api` alongside `PostgresContextDriver`. No new Nx project.

## Complexity Tracking

*No Constitution Check violations — the one structural decision (second bootstrap entry point vs. new Nx app) is a scope-fit justification within Principle VI, now backed by a verified cost accounting rather than an estimate.*
