# Implementation Plan: CXI Context Driver Interface (CXI-1)

**Branch**: `117-cxi-context-driver-interface` | **Date**: 2026-08-17 | **Spec**: `specs/117-cxi-context-driver-interface/spec.md`
**Input**: Feature specification from `/specs/117-cxi-context-driver-interface/spec.md`

## Summary

Feature 116 built `RoomStateService` as a narrow internal port (Redis presence + a read-only projection over the incident timeline) deliberately shaped so it could later become a real, swappable driver contract without an inline-to-abstracted rewrite (116 plan.md's own load-bearing constraint). This feature (CXI-1, scoped from `docs/architecture/context-sharing-interface.md`) does exactly that: extracts a pure `libs/cxi` TypeScript interface (`ContextDriver`) — `append`/`read`/`head`/`setPresence`/`listPresence`, capability-declared, idempotent on retry — ships two implementations (`PostgresContextDriver`, refactored from `RoomStateService`'s and `EdgeService.append()`'s existing code with zero behavior change; `InMemoryContextDriver`, new, test-only), and moves `RoomStateService`/`EdgeService` onto the interface so neither touches Prisma or Redis directly for this surface anymore. A conformance suite (`libs/cxi/conformance`) runs the same behavioral battery — ordering, idempotency, tenant isolation, honest capability declaration — against both drivers, and `edge-context-frame.integration-spec.ts` (116's own regression gate) is re-run against `InMemoryContextDriver` to prove the port is genuinely swappable, not just internally refactored.

This is in-process TypeScript only (CXI v0 per the architecture doc, in-process binding form). No gRPC, no `.proto`, no `tacnode` driver, no runtime driver selection via external config, no publishing outside this repo — all explicitly deferred (FR-014, spec Assumptions) to CXI-2/CXI-3, separate future specs.

**Honest cost/benefit, stated plainly (research.md R3/S4)**: FR-004's retry-safety guarantee is real and conformance-suite-verified at the driver/interface level — a real, previously-nonexistent property this feature adds, not merely formalizes. Its actual production value today is narrower: `EdgeService`'s own internal seq-conflict retries never needed it to be safe (a lost seq race means the prior attempt wrote nothing), and no genuine end-to-end HTTP retry (a dropped connection, re-POSTed by the CLI) is deduplicated by this feature, because that requires a client-supplied idempotency key threaded through `external/landfall-cli`'s HTTP layer — cross-repo, separately-scoped work. This feature ships the guarantee the CONTRACT needs (so a future driver author, and a future feature that DOES thread a client-supplied key, can rely on it), not a claim that today's one caller already gets end-to-end production protection from it.

## Technical Context

**Language/Version**: TypeScript 5.x (Node 20), matching the rest of the monorepo.
**Primary Dependencies**: `@nestjs/common` (DI tokens, module wiring), `ioredis` (already a core-api dependency, reused by the Postgres driver's presence half), `@landfall/persistence` (`PrismaService`, `withTenant`) for the Postgres driver only — `libs/cxi` itself has zero NestJS/Prisma/Redis dependency, matching every other pure lib in this repo (`libs/context-frame`, `libs/edge-consolidation`, `libs/vetting`).
**Storage**: PostgreSQL (existing `timeline_events` table, unchanged, plus one new small table for append idempotency — see data-model.md) + Redis (existing `presence:*` keys, unchanged). No new external stores.
**Testing**: Jest (`libs/cxi` unit + conformance suite, run against both drivers), the existing Testcontainers integration suite (`apps/core-api/test/integration`) re-run against the refactored `PostgresContextDriver`, plus a new `edge-context-frame-inmemory.integration-spec.ts` that swaps in `InMemoryContextDriver` via `overrideProvider` and re-runs the exact same assertions as feature 116's own `edge-context-frame.integration-spec.ts`.
**Target Platform**: `apps/core-api` (NestJS server), same as feature 116.
**Project Type**: Backend refactor + one new pure library (`libs/cxi`), inside the existing monorepo — no new deployable app.
**Performance Goals**: No new latency budget; the Postgres driver's implementation is unchanged (a direct extraction of today's code), so p95 for the `context/*` routes must not regress (SC-001 covers this via unmodified existing tests).
**Constraints**: Zero change to identity, tenancy resolution, vetting/admission rules, or approval requirements (FR-013) — the driver receives an opaque `ContextScope {tenantId, incidentId}` and never a raw org/session object. Zero new event type on the shared `timeline_events` table's `type` column.
**Scale/Scope**: One new pure library, one new small Postgres table + migration, two existing files refactored (`room-state.port.ts`, `edge.service.ts`), zero new deployable service.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **Principle I (Buy/Adopt Over Build)**: PASS. `docs/architecture/context-sharing-interface.md` §2 already records the buy-vs-build evidence at the architecture level (no existing vendor-neutral standard for a multi-tenant, ordered, presence-aware context log — evaluated and rejected: Hermes `MemoryProvider`, LangGraph `BaseStore`, Mem0/Letta/Cognee backends, all single-agent key/value-or-vector models). This feature does not re-litigate that; it builds the smallest CXI-1 slice (in-process TS interface + two drivers) the doc scoped, and explicitly defers the gRPC/proto machinery (§4, CXI-2) rather than adopting or building it early.
- **Principle II (Security & Multi-Tenant Isolation First)**: PASS, and this feature adds a SECOND, storage-implementation-independent isolation check (FR-011/FR-012) on top of the existing one — `withTenant`/RLS remains the source of truth (spec Assumptions), and the conformance suite's isolation battery (research.md) is a NEW automated proof that runs against both drivers, including the one (`InMemoryContextDriver`) that does not itself enforce isolation the way Postgres RLS does, verifying the app-level `ContextScope` check catches it regardless.
- **Principle III (Scale & Statelessness)**: PASS, unchanged from 116 — both drivers are stateless with respect to the service instance; durable state stays in Postgres, ephemeral state in Redis.
- **Principle IV (Event-Sourced Truth)**: PASS. The timeline stays the sole source of truth; `libs/cxi`'s `append()` is a thinner, idempotent front door onto the SAME `IncidentsService.appendEvent()` write path 116 already used (not a second, parallel write mechanism) — see research.md D1. The one new table (append-idempotency mapping) is a dedup index, never itself a source of truth for incident content.
- **Principle V (Human-in-the-Loop)**: N/A — no state-changing/production action is added; this is a storage-layer refactor underneath existing propose-only writes.
- **Principle VI (Monorepo & Framework Discipline)**: PASS. `libs/cxi` is a new Nx pure library (no NestJS in the interface itself, matching `libs/context-frame`/`libs/edge-consolidation`); `PostgresContextDriver` is a NestJS `@Injectable()` in `apps/core-api`, bound via a DI token exactly like `SecretsBackend` (041) and `AdmissionGateService`'s direct-provide pattern.
- **Principle VII (Spec-Driven, Test-Backed Delivery)**: PASS. FR-010's conformance suite is this feature's own eval-doubles-as-regression-suite instance of this principle — every required behavior (ordering, idempotency, isolation, capability honesty) is a named, automated, per-behavior check, not a single opaque pass/fail.

No violations requiring Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/117-cxi-context-driver-interface/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/
│   └── cxi-driver-interface.md   # Phase 1 output — the TS interface contract (no gRPC/proto in CXI-1)
└── tasks.md              # Phase 2 output (/speckit-tasks — not created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/cxi/                                    # NEW pure library — the CXI-1 interface + conformance suite
├── src/
│   ├── driver.ts                            # ContextDriver interface, ContextScope, DriverCapabilities
│   ├── types.ts                             # DriverEvent, PresenceRecord, AppendResult, HeadResult
│   ├── in-memory-driver.ts                  # InMemoryContextDriver (test-only; refuses NODE_ENV=production)
│   └── index.ts
├── conformance/
│   └── conformance-suite.ts                 # runContextDriverConformance(driver, factory) — Jest, driver-agnostic
└── test/
    ├── in-memory-driver.conformance.spec.ts # conformance suite run against InMemoryContextDriver
    └── driver.spec.ts                       # pure unit tests (capability shape, scope equality helpers)

apps/core-api/src/edge/
├── postgres-context-driver.ts               # NEW — ContextDriver, extracted from room-state.port.ts + edge.service.ts's append()/nextSeq(), reworked per research.md R3 (advisory-lock-serialized idempotent append)
├── postgres-context-driver.conformance.spec.ts  # the SAME conformance suite run against the Postgres driver (Testcontainers)
├── room-state.port.ts                       # MODIFIED — reads go through ContextDriver.read()/head(); presence through setPresence()/listPresence(); tenantId resolved once per public method (research.md R9)
├── room-state.port.spec.ts                  # MODIFIED — constructor gains the injected ContextDriver (research.md R2's data-model.md note)
├── room-state-exclusivity.structural.spec.ts # MODIFIED — the "only file X touches presence: keys" guard re-points at postgres-context-driver.ts, preserving the one-owner property
├── edge.service.ts                          # MODIFIED — append()/nextSeq() replaced by a single ContextDriver.append() call with a per-operation idempotency key
├── edge.service.spec.ts                     # MODIFIED — asserts against the driver call instead of roomState.setPresence directly
├── edge.module.ts                           # MODIFIED — binds the CONTEXT_DRIVER token to PostgresContextDriver
└── test/integration/
    └── edge-context-frame-inmemory.integration-spec.ts  # NEW — the honest, narrower swap proof (research.md R6): edge join/contribute/presence only, CONTEXT_DRIVER overridden to InMemoryContextDriver

apps/core-api/src/incidents/
└── incidents.service.ts                     # MODIFIED — appendEvent()/appendSystemEvent()/getTimeline() split into a tenantId-keyed, tx-scoped core (appendEventInTx/getTimelineByTenant) plus a thin slug-resolving wrapper; EVERY existing caller's signature and behavior is unchanged (research.md R2)

libs/persistence/prisma/
├── schema.prisma                            # MODIFIED — new ContextAppendIdempotency model, scalar tenantId/incidentId columns (data-model.md)
└── migrations/00NN_context_append_idempotency/  # NEW migration — table + raw-SQL FKs + FORCE ROW LEVEL SECURITY
```

**Structure Decision**: `libs/cxi` is a new pure Nx library (interface + in-memory driver + conformance suite — zero NestJS/Prisma/Redis dependency), mirroring `libs/context-frame`'s exact shape from feature 116. `apps/core-api/src/edge/` gains one new file (`postgres-context-driver.ts`, the reference driver) and modified files (`room-state.port.ts`/`edge.service.ts` lose their direct Prisma/Redis calls for this surface, gaining calls through the injected `ContextDriver` instead; three existing unit/structural specs updated to match, each with the property it guards preserved — see Project Structure above). `IncidentsService` also gains a small, additive internal split (tenantId-keyed cores alongside its unchanged public slug-based API) so the driver has something tenantId-scoped to call at all — every one of its many EXISTING callers across every other domain is unaffected. No new deployable app; no change to `apps/web` or `external/landfall-cli` (FR-013's "zero change to who sees what" holds because nothing above the driver boundary — identity, tenancy, vetting, ranking — changes; the HTTP contract from 116, `contracts/edge-context-api.md`, is untouched).

## Complexity Tracking

*No Constitution Check violations — table intentionally empty.*
