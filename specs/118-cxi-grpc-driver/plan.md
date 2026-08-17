# Implementation Plan: CXI-2 gRPC Context Driver

**Branch**: `118-cxi-grpc-driver` | **Date**: 2026-08-17 | **Spec**: `specs/118-cxi-grpc-driver/spec.md`
**Input**: Feature specification from `/specs/118-cxi-grpc-driver/spec.md`

## Summary

CXI-1 (feature 117, merged) shipped the `ContextDriver` TypeScript interface and exactly two in-process implementations. This feature adds the first out-of-process form: a proto3/gRPC service contract mirroring `ContextDriver`'s five operations exactly, a `GrpcContextDriverServer` (a new NestJS microservice bootstrap living inside the EXISTING `apps/core-api` project — not a new Nx app, see Constitution Check/research.md R1 for why) that exposes the real `PostgresContextDriver` over that contract, and a `GrpcContextDriver` client adapter implementing `ContextDriver` by making gRPC calls — so `RoomStateService`/`EdgeService` need zero code change. Selection is `CONTEXT_DRIVER=grpc` + `CXI_ENDPOINT=unix:///...`, read once at NestJS module-init in `edge.module.ts`, with a startup connectivity check (FR-008). The existing `libs/cxi/conformance/conformance-suite.ts` — unmodified — is the primary correctness bar, run against the gRPC pair via a new Testcontainers-style integration spec that spawns a real, separate server process (mirroring `McpProcess`'s established real-subprocess discipline).

Explicitly not built: a `tacnode` driver (CXI-3), any public-repo split, Space/Semantic/Feed RPCs, a Helm/sidecar manifest, or enabling this in any real environment.

## Technical Context

**Language/Version**: TypeScript 5.x (Node 20), matching the rest of the monorepo. Proto3 for the wire contract.
**Primary Dependencies**: `@nestjs/microservices` (NEW — the framework's own gRPC transport, Constitution Principle VI names it explicitly as an adopt-don't-reinvent building block), `@grpc/grpc-js` + `@grpc/proto-loader` (NEW — `@nestjs/microservices`' own required peer dependencies for its gRPC transport; not a second, competing gRPC stack). See research.md R2 for the buy-vs-build evidence.
**Storage**: None new — the server process wraps the EXISTING `PostgresContextDriver`, which uses the same Postgres/Redis this codebase already runs.
**Testing**: Jest; a new Testcontainers-style integration spec spawning a real server subprocess (mirroring `apps/core-api/test/integration/mcp-bridge.ts`'s `McpProcess` pattern) and running `libs/cxi/conformance/conformance-suite.ts` — unmodified — against a `GrpcContextDriver` client pointed at it.
**Target Platform**: `apps/core-api`'s existing Nx project, with a second bootstrap entry point (`cxi-grpc-server.main.ts`) built and runnable as a genuinely separate OS process — not a new Nx app (research.md R1).
**Project Type**: Backend addition inside the existing monorepo — one new pure-ish proto/contract surface in `libs/cxi`, one new bootstrap entry point + client adapter in `apps/core-api`, zero new Nx projects.
**Performance Goals**: No new latency budget stated; the gRPC hop adds a real cross-process round trip the in-process form never had — acceptable because this form is opt-in and not enabled in any real environment by this feature.
**Constraints**: Zero change to `RoomStateService`/`EdgeService` or any other code above the driver boundary (FR-011). The default (`CONTEXT_DRIVER` unset) must remain byte-identical to today (FR-005). No new durable event type, no new database table.
**Scale/Scope**: One new `.proto` file, one new server bootstrap entry point, one new client adapter class, one new error class (`ContextDriverUnavailableError` — see research.md R4), one new integration spec, zero new Nx projects, zero changes to `RoomStateService`/`EdgeService`.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **Principle I (Buy/Adopt Over Build)**: PASS. `@nestjs/microservices`' gRPC transport is the framework's own already-endorsed building block for exactly this (Constitution's own Platform Constraints list names it alongside `@nestjs/cqrs`/`@nestjs/terminus`); research.md R2 records the evaluation against a raw `@grpc/grpc-js` client (rejected: would duplicate what the framework already provides) and third-party alternatives like `nice-grpc`/`connectrpc` (rejected: not framework-endorsed, no reason to add a second RPC stack when NestJS ships one).
- **Principle II (Security & Multi-Tenant Isolation First)**: PASS, unchanged. The gRPC server is a thin RPC-to-method adapter over `PostgresContextDriver`, which already carries its own explicit, RLS-independent `tenantId` check (feature 117, research.md R12b) — that check is NOT reimplemented at the RPC layer, it is inherited by construction, because the server calls the SAME class's SAME methods. The gRPC transport itself is scoped to a Unix domain socket (no network-reachable TCP by default) or, for the documented alternative, mTLS is named as a requirement for any real TCP deployment (deferred — this feature does not enable a real deployment at all).
- **Principle III (Scale & Statelessness)**: PASS. The server process itself is stateless (all durable state stays in Postgres/Redis via the wrapped `PostgresContextDriver`); nothing here assumes a single server instance beyond what the underlying driver already assumes.
- **Principle IV (Event-Sourced Truth)**: PASS, unchanged — no new event type, no new write path; the server delegates to the exact same `appendEventInTx`/realtime-publish-after-commit logic feature 117 already proved correct.
- **Principle V (Human-in-the-Loop)**: N/A — no state-changing/production action is added; this is a transport-layer addition underneath existing propose-only writes.
- **Principle VI (Monorepo & Framework Discipline)**: PASS, with one recorded, deliberate structural decision: the gRPC server is a SECOND BOOTSTRAP ENTRY POINT inside the EXISTING `apps/core-api` Nx project, not a new Nx `apps/` project. research.md R1 records why: `PostgresContextDriver` depends on `IncidentsService`/`RealtimePublisher`, both `core-api`-internal NestJS providers with their own substantial dependency graphs (Prisma, the outbox, mailer, analytics); extracting them into a shared library to support a genuinely separate Nx app would be a large, risky refactor wildly out of proportion to this feature's actual scope (proving the out-of-process MECHANISM works, not standing up a new production topology). A second bootstrap entry point, built from the same project and reusing its existing modules, is genuinely a "separately-deployable process" (a different container command) without that refactor — the same kind of choice CXI-1 itself made when it chose a DI-token seam over a network boundary for CXI-1's own scope.
- **Principle VII (Spec-Driven, Test-Backed Delivery)**: PASS. FR-010/SC-002's "the existing conformance suite passes, unmodified" is this feature's own instance of the eval-doubles-as-regression-suite discipline — reusing feature 117's own proven battery rather than writing a new, competing one.

No violations requiring Complexity Tracking beyond the one recorded structural decision above (which is a scope-fit justification, not a principle violation).

## Project Structure

### Documentation (this feature)

```text
specs/118-cxi-grpc-driver/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/
│   └── cxi.proto                  # Phase 1 output — the actual proto3 wire contract
└── tasks.md              # Phase 2 output (/speckit-tasks — not created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/cxi/
├── proto/
│   └── cxi.proto                          # NEW — checked-in copy of the wire contract (also the contracts/ doc's source of truth)
├── src/
│   ├── driver.ts                          # MODIFIED — adds ContextDriverUnavailableError (research.md R4)
│   └── grpc/
│       ├── error-codes.ts                 # NEW — the ContextDriver error class <-> gRPC status code mapping, shared by client AND server (one place, never two competing mappings)
│       └── payload-codec.ts               # NEW — DriverEvent.payload <-> google.protobuf.Struct conversion, shared by client AND server
└── test/
    └── grpc-error-codes.spec.ts           # NEW — pure unit tests for the mapping

apps/core-api/src/edge/
├── postgres-context-driver.ts             # UNCHANGED — wrapped verbatim by the new server, not modified
├── grpc-context-driver.ts                 # NEW — GrpcContextDriver implements ContextDriver (the client adapter)
├── grpc-context-driver.spec.ts            # NEW — unit tests (mocked gRPC client)
├── cxi-grpc.module.ts                     # NEW — the NestJS microservice module exposing ContextDriverService, backed by PostgresContextDriver
├── cxi-grpc-server.main.ts                # NEW — the second bootstrap entry point (the "separately-deployable process")
└── edge.module.ts                         # MODIFIED — CONTEXT_DRIVER/CXI_ENDPOINT-driven provider factory (defaults unchanged) + startup connectivity check

apps/core-api/project.json                 # MODIFIED — a new build/serve target for cxi-grpc-server.main.ts (a second entry point, same Nx project)

apps/core-api/test/integration/
├── cxi-grpc-driver-conformance.integration-spec.ts   # NEW — spawns a real server subprocess (mirrors mcp-bridge.ts's McpProcess), runs the UNMODIFIED conformance suite against GrpcContextDriver
└── cxi-grpc-server-process.ts                        # NEW — the real-subprocess spawn/health-check/teardown helper (mirrors McpProcess's shape)
```

**Structure Decision**: The wire contract and its error/payload codecs live in `libs/cxi` (pure, shared by both client and server — no NestJS/Prisma dependency in the codec/mapping code itself, matching `libs/cxi`'s existing purity discipline). The server bootstrap, the client adapter, and the DI wiring live in `apps/core-api` alongside `PostgresContextDriver`, which they wrap/consume respectively — no new Nx project (see Constitution Check).

## Complexity Tracking

*No Constitution Check violations — table intentionally empty. The one structural decision recorded above (second bootstrap entry point vs. a new Nx app) is a scope-fit justification within Principle VI, not a deviation from it.*
