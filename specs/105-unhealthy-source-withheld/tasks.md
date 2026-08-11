---
description: "Task list for Withhold a Known-Failing Telemetry Source From the Investigator"
---

# Tasks: Withhold a Known-Failing Telemetry Source From the Investigator

**Input**: Design documents from `/specs/105-unhealthy-source-withheld/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md

**Tests**: Included. Every acceptance scenario in `spec.md` is a directly testable property of
either `TenantCredentialResolver`/`TenantPluginRegistry` (unit) or the real per-connection
listing under RLS (integration) — and FR-006/SC-003's regression gate (existing refusal
messages byte-identical) can only be trusted with an explicit passing test, not inspection.

**Organization**: Tasks are grouped by user story (US1/US2/US3 map to spec.md's three
priorities) so each can be implemented and verified independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Which user story this task belongs to (US1/US2/US3)

## Path Conventions

Backend-only, existing `apps/core-api` project. No `apps/web` change, no migration.

---

## Phase 1: Foundational (Blocking Prerequisites)

**Purpose**: The one real code change every user story's tests depend on — the precedence rule
itself, applied at both places the story's acceptance criteria name. **No user story task can
start until this phase is complete.**

- [ ] T001 In `apps/core-api/src/signals/tenant-credential-resolver.ts`, widen
  `RefusedSource['status']` to add `'unhealthy'` as a new member, per `data-model.md`'s "Widened
  type" section. Added at the end of the union so any exhaustive `switch` without a `default`
  arm fails to compile until its consumers are updated.
- [ ] T002 In `apps/core-api/src/signals/tenant-credential-resolver.ts`'s private `build()`
  method, add the health-check branch immediately after `store.get()` returns the entry and
  BEFORE `buildRegistry()` is called: if `entry.lastHealthStatus === 'failed'`, return `{status:
  'unhealthy', source, reason: ...}` per `data-model.md`'s exact reason-string template. Do NOT
  consult `lastHealthCheckAt`/staleness here — only the recorded pass/fail outcome. Depends on
  T001.
- [ ] T003 [P] In `apps/core-api/src/signals/tenant-credential-resolver.ts`'s `configuredSources()`
  method, apply the same rule: after `resolveConnection` returns `{status: 'ok', connectionId}`
  for a source, look up that `connectionId`'s row in the already-fetched `stored` array and skip
  pushing the source onto the result if that row's `lastHealthStatus === 'failed'`. Depends on
  T001. Independent of T002 (different method, same file — safe to author in parallel).

**Checkpoint**: The precedence rule is implemented in both places `spec.md` names. Every user
story below only adds test coverage (US1/US2) or the `live-data.ts` reason pass-through (US3).

---

## Phase 2: User Story 1 - A failing connection is not offered to the agent (Priority: P1) 🎯 MVP

**Goal**: A connection whose last recorded health check failed is absent from the agent-visible
capability set, without hiding an unrelated healthy connection.

**Independent Test**: Configure two connections (one healthy, one failing) for an organization;
list available capabilities; confirm the healthy one is offered and the failing one is not.

### Tests for User Story 1

- [ ] T004 [P] [US1] Create `apps/core-api/src/signals/tenant-credential-resolver.spec.ts` (new
  file — verified during research to not exist today despite the class being the safety-critical
  center of 046/079's design). Following `tenant-plugin-registry.spec.ts`'s existing
  `InMemoryConfigStore` + fixture-builder pattern (`awsEntry(connectionId, over)`), unit-test:
  (a) `resolve()` against a single failing connection returns `{status: 'unhealthy', ...}`; (b)
  `resolve()` unnamed, with two connections for the same source — one failing, one healthy —
  resolves the healthy one `'ok'` (the failing one is not a candidate the ambiguity math needs
  to consider, per `research.md` R1); (c) `configuredSources()` excludes a source whose only
  connection is failing, and includes a source with a healthy connection.
- [ ] T005 [US1] Extend `apps/core-api/src/signals/tenant-plugin-registry.spec.ts` with a
  `healthFailed` fixture variant (extending the existing `awsEntry` builder pattern with
  `lastHealthStatus: 'failed'`) and a case proving `listFor()` excludes that connection's entry
  while still listing an unrelated healthy connection — with **zero code change to
  `tenant-plugin-registry.ts` itself** (the point being tested is that R1's fix is inherited, not
  re-implemented). Depends on T002, T003.

### Implementation for User Story 1

- [ ] T006 [US1] Extend `apps/core-api/test/integration/signals-multi-connection.integration-spec.ts`
  with a real-Postgres/RLS-backed case: two connections for an organization, one with a recorded
  `failed` health check via the store, confirming `TenantPluginRegistry.listFor()` excludes only
  that one. Depends on T002, T003.

**Checkpoint**: A failing connection is provably excluded from the capability listing, in both
an in-memory unit test and a real-database integration test, without collateral damage to a
healthy sibling connection.

---

## Phase 3: User Story 2 - Staleness alone never withholds a source (Priority: P1)

**Goal**: A connection that is merely stale, or has never been checked, is still offered —
proving the precedence rule is exactly "failed demotes, nothing else does."

**Independent Test**: Configure a stale-but-passing connection and a never-checked connection;
confirm both are still offered.

### Tests for User Story 2

- [ ] T007 [P] [US2] In `tenant-credential-resolver.spec.ts` (from T004), add cases: (a) a
  connection with `lastHealthStatus: 'connected'` and an old `lastHealthCheckAt` (stale) is
  still offered by both `resolve()` and `configuredSources()`; (b) a connection with no
  `lastHealthStatus` at all (never checked) is still offered by both. Depends on T002, T003.
- [ ] T008 [US2] Extend `tenant-plugin-registry.spec.ts` (from T005) with the same two cases at
  the `listFor()` level, confirming the capability listing treats stale and never-checked
  identically to a fresh pass. Depends on T005.

**Checkpoint**: The precedence rule is proven symmetric — a real failure withholds, nothing else
does — closing the over-withholding failure mode this story exists to prevent.

---

## Phase 4: User Story 3 - A withheld source's reason is distinguishable (Priority: P2)

**Goal**: An explicit read attempt against a known-failing source gets a refusal that names the
credential failure, distinct from the existing "never connected" wording — with every existing
refusal message for every other case unchanged.

**Independent Test**: Attempt a read against a failing-only source; confirm the distinguishable
message. Attempt a read against a genuinely unconfigured source; confirm the message is
byte-identical to today's.

### Implementation for User Story 3

- [ ] T009 [US3] Add a thin passthrough method, `SignalsService.resolveSource(tenantId, source,
  connectionId?, accountId?): Promise<SourceResolution>`, in `apps/core-api/src/signals/signals.service.ts`,
  delegating to a new `TenantPluginRegistry.resolveSource()` method in
  `apps/core-api/src/signals/tenant-plugin-registry.ts`, which itself delegates to the already-
  injected `this.resolver.resolve(...)`. No new logic — purely exposes the existing resolution
  one layer up, matching this file's existing façade-method pattern (`listPlugins`/`invoke`).
- [ ] T010 [US3] In `apps/core-api/src/diagnosis/live-data.ts`, replace the boolean `offers()`
  helper with a resolution-aware lookup (using T009's `resolveSource()`) in both `query()`'s and
  `discover()`'s pre-check. Per `data-model.md`'s branching: `status === 'ok'` proceeds exactly
  as today; `status === 'unhealthy'` returns `{error: resolution.reason}` (the new,
  distinguishable message); every OTHER non-`'ok'` status returns the exact existing hardcoded
  string, `` `not-configured: this organization has no "${source}" connection"` `` —
  **byte-identical, unchanged**. Depends on T009.

### Tests for User Story 3

- [ ] T011 [P] [US3] In `apps/core-api/src/diagnosis/live-data.spec.ts`, add a case: a `query()`
  or `discover()` call against a source whose only connection is failing returns an `error`
  naming the credential failure (not the generic string). Depends on T010.
- [ ] T012 [US3] In the same file, run (or re-confirm, if already covered by the existing suite)
  every pre-existing pinned literal-string assertion (`not-configured: this organization has no
  "..." connection` — currently at lines 224, 353, 400, 470, 479, 483) and confirm each is
  **unmodified and still passing** — this is the FR-006/SC-003 regression gate made explicit as
  a task rather than left implicit. Depends on T010.

**Checkpoint**: The agent's discover/read boundary now distinguishes "known-broken credential"
from "never connected," with zero regression to any of the four pre-existing refusal messages.

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Final verification against the spec's success criteria.

- [ ] T013 [P] Run `pnpm nx test core-api` and `pnpm nx lint core-api`; fix any failures
  introduced by T001-T012.
- [ ] T014 Run the Testcontainers integration suite covering `signals`
  (`pnpm nx run core-api:test:integration` or the scoped equivalent) and confirm
  `signals-multi-connection.integration-spec.ts` (T006's new case included) is green, alongside
  the full pre-existing 046/079 suite in that file passing unmodified (SC-004's spirit — no
  collateral regression to the admin-facing/per-connection listing behavior those tests cover).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Foundational (Phase 1)**: No dependencies. BLOCKS every user story — T004-T012 all exercise
  behavior T001-T003 implement.
- **User Story 1 (Phase 2)**: Depends on Phase 1. No dependency on US2/US3.
- **User Story 2 (Phase 3)**: Depends on Phase 1. T008 depends on T005 (extends the same file) —
  a soft, file-sharing dependency, not a logical one; the acceptance scenario itself is
  independently verifiable.
- **User Story 3 (Phase 4)**: Depends on Phase 1 only (not on US1/US2) for its own new code
  (T009-T010); its regression-gate task (T012) is logically independent of US1/US2 but shares a
  file with T011.
- **Polish (Phase 5)**: Depends on all three user stories.

### Parallel Opportunities

- T002 and T003 (Phase 1) touch the same file but different methods with no shared logic — safe
  to author in parallel, both depend only on T001.
- T004 and T007 (both add cases to the same new spec file) can be authored together once Phase 1
  lands, since they test independent branches of the same already-complete precedence rule.
- T011 and T013 can run in parallel (different files/concerns).

---

## Parallel Example: Foundational Phase

```bash
# Both depend on T001 (the type widening) but touch independent methods:
Task: "Add the health-check branch to build() in tenant-credential-resolver.ts"
Task: "Add the same check to configuredSources() in tenant-credential-resolver.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (T001-T003) — the precedence rule, in both places the spec names.
2. Complete Phase 2 (T004-T006) — proven excluded, at both the unit and integration level.
3. **STOP and VALIDATE**: `pnpm nx test core-api`. This alone already closes the story's
   headline defect — a broken connection is no longer offered to the agent.

### Incremental Delivery

1. Foundational → the precedence rule exists and is exercised by nothing yet.
2. US1 (T004-T006) → the core defect is fixed and proven, at both unit and integration level →
   demo-able.
3. US2 (T007-T008) → the symmetric over-withholding failure mode is proven absent → demo-able.
4. US3 (T009-T012) → the discover/read boundary speaks distinguishably, with zero regression to
   every pre-existing message → demo-able, closes FR-005/FR-006/SC-003.
5. Polish (T013-T014) → full regression pass across unit + Testcontainers.

## Notes

- No task in this file adds a migration, a new npm dependency, or a new cache — that absence is
  itself part of FR-008's regression gate.
- `resolveConnection`/`describeResolution` in `libs/integrations/src/connection-resolver.ts` are
  touched by NO task here — research.md R1 records why that pure function stays untouched.
- T012 exists specifically because "the existing message is unchanged" is a claim that needs a
  passing assertion, not just an unmodified diff — a subtly wrong string concatenation could
  still compile and still technically "not modify the file's other lines" while silently
  breaking the literal text at runtime.
