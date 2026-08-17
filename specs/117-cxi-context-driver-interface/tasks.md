# Tasks: CXI Context Driver Interface (CXI-1)

**Input**: Design documents from `/specs/117-cxi-context-driver-interface/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/cxi-driver-interface.md, quickstart.md — all reviewed by an Opus pass (2026-08-17) and corrected before this file was generated (six blocking issues fixed: the idempotency race, the false single-transaction claim, the missing tenantId-keyed `IncidentsService` core, the Read/Append asymmetry's effect on the swap proof, three unaccounted-for spec updates, and a silent 404→200 behavior change).

**Tests**: Included — this feature's own Success Criteria (SC-001–SC-006) and Constitution Principle VII require a test-backed conformance suite; tests are not optional here.

**Organization**: Tasks are grouped by user story (US1/US2/US3, spec.md priorities P1/P1/P2) after a Setup + Foundational phase both stories depend on.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

**Purpose**: Scaffold the new pure library.

- [ ] T001 Create `libs/cxi` Nx library scaffold — `project.json`, `package.json` (`@landfall/cxi`), `tsconfig.json`/`tsconfig.lib.json`/`tsconfig.spec.json`, `jest.config.ts` — mirroring `libs/context-frame`'s exact shape (feature 116 precedent). Add `@landfall/cxi` to `tsconfig.base.json`'s path map.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The interface, both driver implementations' shared groundwork, the `IncidentsService` split, and the migration — nothing in Phase 3+ can start until these exist.

⚠️ No user story below is independently testable until this phase is complete.

- [ ] T002 [P] `libs/cxi/src/types.ts` — `ContextScope`, `DriverEvent`, `AppendResult`, `HeadResult`, `PresenceRecord`, `DriverCapabilities` (data-model.md's exact shapes)
- [ ] T003 [P] `libs/cxi/src/driver.ts` — the `ContextDriver` interface (data-model.md) plus `ContextDriverConflictError`/`ContextDriverNotFoundError` (contracts/cxi-driver-interface.md's Errors section)
- [ ] T004 `libs/cxi/src/index.ts` — barrel export (`ContextDriver`, all types, error classes)
- [ ] T005 `apps/core-api/src/incidents/incidents.service.ts` — split `appendEvent`/`appendSystemEvent` into a tenantId-keyed, transaction-accepting core (`appendEventInTx(tx, tenantId, incidentId, dto, actorType, actorId)`) plus a thin slug-resolving wrapper that opens `withTenant`, calls the core, commits, then runs the existing post-commit effects (realtime fan-out, resolved-email notice) — every existing public-method caller keeps its exact current signature and behavior (research.md R2). Split `getTimeline(slug, ...)` the same way into `getTimelineByTenant(tenantId, incidentId)` + a thin wrapper, preserving `assertIncidentExists`'s existing `NotFoundException` for both.
- [ ] T006 [P] `apps/core-api/src/incidents/incidents.service.spec.ts` — unit tests proving: the slug-based wrappers still 100% delegate to the new cores with identical behavior (existing assertions must still pass unmodified); the new tenantId-keyed cores are independently callable and throw the same `NotFoundException` for an unknown/wrong-tenant incident id.
- [ ] T007 `libs/persistence/prisma/schema.prisma` — add the `ContextAppendIdempotency` model exactly as data-model.md specifies: scalar `tenantId`/`incidentId` columns, no Prisma `@relation` (matches `voice_recordings`' existing precedent), `@@unique([incidentId, idempotencyKey])`.
- [ ] T008 `libs/persistence/prisma/migrations/00NN_context_append_idempotency/migration.sql` — `CREATE TABLE context_append_idempotency`, raw-SQL `ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY` for both `tenant_id`→`organizations(id)` and `incident_id`→`incidents(id)`, `FORCE ROW LEVEL SECURITY` + tenant-scoped policy mirroring `voice_recordings`/`org_memory_events`'s existing migration shape exactly (copy their policy SQL, don't re-derive it).
- [ ] T009 [P] `libs/cxi/src/in-memory-driver.ts` — `InMemoryContextDriver`: one process-local `Map<string, DriverEvent[]>` + a presence `Map`, keyed `${tenantId}:${incidentId}`; `capabilities()` declares `nativeTenantIsolation: false` (research.md R5 — deliberately no native partitioning); throws in its constructor when `process.env.NODE_ENV === 'production'`, mirroring `InMemorySecretsBackend`'s exact precedent (feature 041); a scope with no data throws `ContextDriverNotFoundError` (matching the Postgres driver's contract, not a bare empty read) UNLESS the scope was previously seen by a successful `append()`/`setPresence()` call in this process, in which case an empty `read()` returns `[]` as normal — mirrors "the incident must exist" without a real incidents table to check against, by treating "never touched" the same as Postgres's "genuinely unknown."
- [ ] T010 `libs/cxi/conformance/conformance-suite.ts` — `runContextDriverConformance(makeDriver: () => Promise<ContextDriver>)`: one `it()` per behavior in contracts/cxi-driver-interface.md — append uniqueness/strict-increase (baseline-relative, never absolute seq values, per research.md R6's correction), idempotent replay under genuine concurrency (`Promise.all` of N calls sharing one key; SC-003), `expectedSeq` conflict handling for a driver declaring `logConditionalAppend`, `head().version`/`seq` never decreasing and unaffected by a `setPresence()` call, presence TTL expiry, cross-tenant refusal for `append`/`read`/`head` (`ContextDriverNotFoundError`, uniform for "unknown" and "wrong tenant" — SC-004), and a capability-driven skip (not fail) for any capability a driver's `capabilities()` declares `false`.
- [ ] T011 [P] `libs/cxi/test/in-memory-driver.conformance.spec.ts` — run T010's suite against `InMemoryContextDriver`.
- [ ] T012 [P] `libs/cxi/test/driver.spec.ts` — pure unit tests: `DriverCapabilities` shape, `ContextDriverConflictError`/`ContextDriverNotFoundError` are distinguishable `instanceof` checks (not string-message matching, per the contract's own "future out-of-process driver" note).

**Checkpoint**: `pnpm nx test cxi` green; `pnpm nx test core-api -- --testPathPattern=incidents.service` green. No core-api wiring yet — `RoomStateService`/`EdgeService` still call Prisma/Redis directly.

---

## Phase 3: User Story 1 — A platform engineer changes context storage without touching product code (P1) 🎯 MVP

**Goal**: `RoomStateService`/`EdgeService` go through `ContextDriver` instead of Prisma/Redis directly; a second, independently-built implementation exists and is proven swappable for the surface it covers.

**Independent Test** (spec.md): provide `InMemoryContextDriver`; run the application's existing edge/context-sharing behavior against it with zero changes outside the storage layer; confirm identical behavior wherever both drivers support the same capability.

- [ ] T013 [US1] `apps/core-api/src/edge/postgres-context-driver.ts` — `PostgresContextDriver implements ContextDriver`: `append()` per research.md R3/data-model.md's final write order (ONE `withTenant` transaction: `pg_advisory_xact_lock(hashtextextended(incident_id || idempotency_key, 0))` → idempotency-table `SELECT` → on miss, `incidents.appendEventInTx(tx, ...)` (T005) → `INSERT ... ON CONFLICT (incident_id, idempotency_key) DO UPDATE ... RETURNING seq` → commit → realtime fan-out after commit); `read()`/`head()` via `incidents.getTimelineByTenant()` (T005); `setPresence()`/`listPresence()` extracted near-verbatim from `room-state.port.ts`'s current Redis code (lazy `ioredis` client, `presence:{tenantId}:{incidentId}` hash, fail-as-miss); `capabilities()` declares `{logConditionalAppend: true, presence: true, nativeTenantIsolation: true}`; `name: 'postgres'`.
- [ ] T014 [US1] `apps/core-api/src/edge/postgres-context-driver.conformance.spec.ts` — T010's suite run against `PostgresContextDriver` via Testcontainers (real Postgres + Redis), same harness `apps/core-api/test/integration` already uses.
- [ ] T015 [US1] `apps/core-api/src/edge/edge.module.ts` — bind the `CONTEXT_DRIVER` injection token directly to `PostgresContextDriver` (compile-time constant, research.md R7 — NO environment-variable selection, FR-014).
- [ ] T016 [US1] `apps/core-api/src/edge/room-state.port.ts` — inject `ContextDriver` (via `CONTEXT_DRIVER` token); `presenceWithFallback`/`readFrame`/`readDelta`/`search` each resolve `tenantId` from `slug` EXACTLY ONCE at the top of the method and build one `ContextScope`, never resolving per-driver-call (research.md R9); `timeline()` calls `driver.read(scope)` instead of `this.incidents.getTimeline(slug, ...)`; `listPresence`/`setPresence` calls go through the driver; `readFrame` maps `frame.version = head.seq + 1`, `frame.asOfSeq = head.seq`, `frame.freshnessMs = head.freshnessMs` EXPLICITLY (research.md R10 — do not pass `head().version` straight through).
- [ ] T017 [US1] `apps/core-api/src/edge/room-state.port.spec.ts` — update the constructor call site for the newly-injected `ContextDriver` (a fake driver, not real Prisma/Redis mocks); add a unit case asserting the `version = asOfSeq + 1` mapping from T016 holds.
- [ ] T018 [US1] `apps/core-api/src/edge/room-state-exclusivity.structural.spec.ts` — re-point the "only ONE file matches `presence:` key patterns" structural guard's `OWNER_FILE` constant at `postgres-context-driver.ts` (the property — exactly one file owns the presence key namespace — is PRESERVED, just re-homed; do not delete or weaken the assertion).
- [ ] T019 [US1] `apps/core-api/src/edge/edge.service.ts` — replace the private `append()`/`nextSeq()` pair with a single call to `this.contextDriver.append(scope, event, idempotencyKey, expectedSeq?)`; generate ONE idempotency key per logical operation (`join`/`leave`/`contribute`, e.g. `randomUUID()` at the top of each public method) and reuse the SAME key across the method's own retry attempts if the driver reports a conflict — this is what makes `EdgeService`'s own internal retries safe (research.md R3's "scope of the guarantee" section); resolve `tenantId` once per method, same discipline as T016.
- [ ] T020 [US1] `apps/core-api/src/edge/edge.service.spec.ts` — update the presence assertion to check the driver's `setPresence`/`listPresence` calls (via the injected `ContextDriver` fake) instead of `roomState.setPresence` directly; add a case proving a seq-conflict retry inside one `join()`/`contribute()` call reuses the same idempotency key across attempts.
- [ ] T021 [US1] Verify `apps/core-api/test/integration/edge-context-frame.integration-spec.ts` passes UNMODIFIED against the now-`PostgresContextDriver`-backed `RoomStateService` (no code change to this file — a verification checkpoint proving SC-001's Postgres half holds after the refactor, not a new implementation task).
- [ ] T022 [US1] `apps/core-api/test/integration/edge-context-frame-inmemory.integration-spec.ts` (NEW) — the honest, narrower swap proof (research.md R6): with `CONTEXT_DRIVER` overridden to `InMemoryContextDriver` via `TestingModule.overrideProvider`, join via `POST /edge/join`, post `edge.finding`/`edge.hypothesis` contributions via `POST /edge/contributions`, heartbeat via `POST /edge/heartbeat`; assert `readFrame`'s `participants` list and `readDelta`'s items reflect those correctly — proving the port is genuinely swappable for the edge/presence surface both drivers implement (US1's Independent Test), without claiming full incident-lifecycle parity the Read/Append asymmetry makes structurally impossible.

**Checkpoint**: US1 independently complete and testable — `RoomStateService`/`EdgeService` touch neither Prisma nor Redis directly for this surface; a second, working driver exists; T021+T022 together are the swap proof.

---

## Phase 4: User Story 2 — A storage change can never widen who sees what (P1)

**Goal**: Cross-tenant isolation holds for both drivers, regardless of native support, and is verified at more than one layer for the production driver.

**Independent Test** (spec.md): attempt to read one tenant's context using a request scoped to a different tenant, against each storage implementation; every attempt is refused (or returns nothing), never real content.

- [ ] T023 [P] [US2] `libs/cxi/conformance/conformance-suite.ts` — extend T010's isolation battery with the exact acceptance scenarios from spec.md US2: two tenants each have their own scope's data; a request scoped to tenant A attempting `append`/`read`/`head` against tenant B's `(tenantId, incidentId)` combination is refused via `ContextDriverNotFoundError` for BOTH drivers; assert `capabilities().nativeTenantIsolation` reads `true` for Postgres and `false` for in-memory (US2 Acceptance Scenario 2 — "MUST be identifiable... as not natively enforcing that isolation").
- [ ] T024 [US2] `apps/core-api/test/integration/postgres-context-driver-isolation.integration-spec.ts` (NEW) — a live, real-Postgres adversarial test independent of the conformance suite (mirrors feature 043's adversarial-battery pattern): two real tenants, two real incidents, direct calls into `PostgresContextDriver` with a deliberately mismatched `ContextScope`, proving RLS itself (not just app-level scoping) refuses the cross-tenant read at the database layer — a second, independent proof beyond T023's driver-agnostic assertion.

**Checkpoint**: US2 independently complete and testable — cross-tenant refusal proven for both drivers via the conformance suite (T023) and, for the production driver specifically, via a live adversarial integration test (T024).

---

## Phase 5: User Story 3 — Every claimed capability is actually verified (P2)

**Goal**: The conformance suite itself is proven correct — it fails loudly and specifically on a real violation, and never penalizes an honestly-undeclared capability.

**Independent Test** (spec.md): run the suite against a deliberately broken implementation (e.g. one that occasionally reorders entries); confirm it fails specifically on that behavior, not silently elsewhere.

- [ ] T025 [US3] `libs/cxi/test/conformance-suite.spec.ts` — a small, deliberately-broken TEST-ONLY driver (in this spec file, never shipped) that violates exactly ONE behavior at a time (e.g. returns entries out of seq order; claims `logConditionalAppend: true` but ignores `expectedSeq`; drops a presence record before its TTL); run T010's suite against each variant and assert it fails on THAT specific `it()` block while every other block still passes (SC-006, spec.md US3 Acceptance Scenario 2).
- [ ] T026 [P] [US3] `libs/cxi/test/conformance-suite.spec.ts` (same file, additional cases) — a driver that correctly declares a capability `false` (e.g. `presence: false`) is NOT penalized: the suite SKIPS (not fails) that capability's tests (SC-002, US3 Acceptance Scenario 3).

**Checkpoint**: US3 independently complete and testable — the conformance suite has been proven correct by making it fail on purpose, not merely assumed correct because it currently passes.

---

## Phase 6: Polish & Cross-Cutting

**Purpose**: Full regression, honest verification, and closing the loop on `spec.md`/`plan.md`'s own claims.

- [ ] T027 Root `pnpm typecheck && pnpm lint && pnpm test` — full monorepo regression; zero new failures against the pre-117 baseline.
- [ ] T028 Re-run every existing edge/vetting Testcontainers integration spec INDIVIDUALLY (`edge-consolidation`, `edge-context-enforcement`, `edge-live-investigation`, `edge-vetting-quorum`, `attention`, `admission`, `incident-lifecycle`) — same discipline feature 116 held; distinguish any failure as a real regression vs. this codebase's already-documented Testcontainers resource-ceiling flakiness via a `git stash` A/B comparison, not assumed.
- [ ] T029 Manually perform quickstart.md's three verification steps (the idempotency race by hand, the driver-swap sanity check, a live cross-tenant refusal) and record the outcome in this file's own implementation-status note (T030), the same "genuinely verified, not just asserted" discipline every prior feature in this session held.
- [ ] T030 Mark this file's tasks `[x]` as completed and append a final implementation-status paragraph (tests green, regression counts, anything explicitly deferred) — mirroring every prior spec's own closing summary in `CLAUDE.md`.

---

## Dependencies

- **Phase 1 → Phase 2 → Phase 3/4/5 → Phase 6.** Phase 2 (the interface, both drivers' groundwork, the `IncidentsService` split, the migration) blocks every user story — none of US1/US2/US3 has anything to test without it.
- **US1 (Phase 3) blocks nothing else structurally**, but in practice US2/US3's conformance-suite extensions (T023, T025, T026) are most naturally written and run once T010/T011 (Phase 2) exist — they do NOT depend on US1's core-api wiring (T013-T022) being done first, since they test `libs/cxi`'s own conformance suite and drivers directly. **T024 (US2's live Postgres adversarial test) DOES depend on US1's T013 (`PostgresContextDriver` must exist).**
- Within Phase 3: T013 → T014; T005 (Phase 2) → T013; T013 → T015 → T016/T019; T016 → T017/T018; T019 → T020; T013+T015+T016+T019 → T021 → T022.
- Within Phase 4: T010 (Phase 2) → T023; T013 (Phase 3) → T024.
- Within Phase 5: T010 (Phase 2) → T025/T026.

## Parallel Execution Notes

- Phase 2: T002/T003 in parallel (different files); T006/T009/T011/T012 in parallel once their prerequisites (T005/T009/T010 respectively) land.
- Phase 3: T017/T018 in parallel once T016 lands (different spec files, same source file dependency).
- Phase 4: T023 can start as soon as Phase 2 completes, in parallel with all of Phase 3.
- Phase 5: T025/T026 can start as soon as Phase 2 completes, in parallel with Phase 3 and Phase 4.

## Implementation Strategy

**MVP = Phase 1 + Phase 2 + Phase 3 (US1)**: the swappable port itself, proven for the surface it covers. US2 (Phase 4) and US3 (Phase 5) are additional trust/verification layers on top of an already-functioning US1 — independently valuable, independently shippable, but US1 is what makes the feature's own name ("a driver interface") true. Given the scale of correctness issues the Opus review already found and fixed at the DESIGN stage (the idempotency race in particular), Phase 3's T013/T014/T022 are the highest-risk implementation tasks in this feature and should not be rushed past their own conformance-suite proof before moving to Phase 4/5.
