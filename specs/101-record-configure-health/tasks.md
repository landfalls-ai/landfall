---

description: "Task list for: Record Health at Configure Time"
---

# Tasks: Record Health at Configure Time

**Input**: Design documents from `/specs/101-record-configure-health/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Included — every acceptance scenario in spec.md is a direct, cheap unit-test assertion against `IntegrationsService.configure()`; there is no reason to skip test coverage on a change this size and this security-adjacent (credential-verification bookkeeping).

**Organization**: Tasks are grouped by user story (US1–US3, from spec.md) to enable independent implementation and testing.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US3)
- File paths are exact and relative to the repo root

## Path Conventions

Single NestJS backend project. All changes live in `apps/core-api/src/integrations/` and `apps/core-api/test/integration/`, per plan.md's Project Structure. This is a small, single-file-plus-tests change — there is no separate frontend/backend split to account for.

---

## Phase 1: Setup

**Purpose**: Ground the change in the exact current state of the file before editing it (line numbers drift as the pipeline's other in-flight stories land).

- [ ] T001 Re-read `apps/core-api/src/integrations/integrations.service.ts`'s `configure()` method in full at implementation time and confirm the `VERIFY_BEFORE_SAVE` set, the `check` variable's scope, and the exact line the existing `store.save(...)` call ends on still match research.md R1's citations (`:239-246` verify, `:249-258` save) — adjust the plan's line citations in this task's own PR description if they've drifted, rather than editing blind.

**Checkpoint**: The exact insertion point is confirmed against the live tree.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The one core code change every user story's acceptance criteria depend on.

**⚠️ CRITICAL**: No user story's tests can pass until this task is complete.

- [ ] T002 In `apps/core-api/src/integrations/integrations.service.ts`'s `configure()` method, immediately after the existing `await this.store.save(tenantId, {...})` call, add: `if (VERIFY_BEFORE_SAVE.has(id)) { await this.store.recordHealth(tenantId, id, connectionId, check.status, check.checkedAt ?? new Date().toISOString()); }` — reusing the `check` result already computed earlier in the same method (per research.md R1). Add a short comment at the new call site explaining why this is safe to be unconditional on `check.status` (a non-`'connected'` result already threw before reaching this point, per the existing code at `:241-245`) and why it is guarded by the same `VERIFY_BEFORE_SAVE.has(id)` condition rather than a duplicated check (research.md R2 — one decision point, not two).

**Checkpoint**: The core fix exists. User story tests can now be written and should pass.

---

## Phase 3: User Story 1 - The integrations page reflects what the product already verified (Priority: P1) 🎯 MVP

**Goal**: A successful, verified `configure()` call immediately records the connection as healthy.

**Independent Test**: Configure a `VERIFY_BEFORE_SAVE` provider with valid credentials; read its health back and confirm it shows as recently, successfully checked with no separate manual action.

### Tests for User Story 1

- [ ] T003 [P] [US1] Unit test in `apps/core-api/src/integrations/integrations.service.spec.ts` (extend existing file): "configuring a VERIFY_BEFORE_SAVE provider with valid credentials records lastHealthStatus: 'connected' and a lastHealthCheckAt matching the verification's own checkedAt, in the same call" — assert `store.recordHealth` (or the store's resulting row, depending on how the existing spec mocks/exercises the store) is invoked exactly once with `status: 'connected'`.
- [ ] T004 [P] [US1] Integration test in the existing integrations Testcontainers spec under `apps/core-api/test/integration/` (confirm exact filename against the tree — likely `integrations.integration-spec.ts` or similar): configure a real (mock-adapter-backed) `VERIFY_BEFORE_SAVE` connection end-to-end, then immediately call `GET /o/:slug/integrations` and assert the connection's `healthFreshness` is `'fresh'` and `lastHealthStatus` is `'connected'` — never `'never'`.

### Implementation for User Story 1

- [ ] T005 [US1] If T003/T004 reveal any gap in T002's implementation (e.g. the store mock in the existing unit spec needs a new assertion helper, or the integration spec's fixture doesn't yet exercise a `VERIFY_BEFORE_SAVE` provider), close it here. Expected to require no further production code beyond T002 — this task exists to make that expectation explicit and falsifiable rather than assumed.

**Checkpoint**: A verified configure now visibly and immediately shows as healthy — the epic's core success criterion (SC-001) for this story is met and independently demonstrable.

---

## Phase 4: User Story 2 - A connection that was never actually checked keeps saying so (Priority: P1)

**Goal**: Configuring a provider with no verification step never fabricates a health status.

**Independent Test**: Configure a non-`VERIFY_BEFORE_SAVE` provider; confirm its health stays "never checked" both immediately after save and on a later read.

### Tests for User Story 2

- [ ] T006 [P] [US2] Unit test in `integrations.service.spec.ts`: "configuring a provider NOT in VERIFY_BEFORE_SAVE records no health status" — assert `store.recordHealth` is NOT called for such a provider's `configure()` invocation.
- [ ] T007 [P] [US2] Integration test: configure a non-`VERIFY_BEFORE_SAVE` provider end-to-end, then `GET /o/:slug/integrations` and assert `healthFreshness: 'never'` and `lastHealthStatus` absent/null — byte-identical to this story's pre-existing behavior.

### Implementation for User Story 2

- [ ] T008 [US2] No production code expected beyond T002 (the guard is inherent in reusing the existing `VERIFY_BEFORE_SAVE.has(id)` conditional, per research.md R2) — this task is the explicit verification step, not a code change. If T006/T007 fail, that is a signal T002's placement is wrong (outside vs. inside the conditional) and must be corrected, not worked around.

**Checkpoint**: The "never invent a status" asymmetry (FR-004) is proven, not just assumed. Both P1 stories (US1 + US2) are now complete — this pair is the epic's minimum trustworthy fix.

---

## Phase 5: User Story 3 - Re-connecting refreshes health, not just credentials (Priority: P2)

**Goal**: Reconfiguring an already-configured connection with new, verified credentials replaces its stale health record with the newest result.

**Independent Test**: Configure a connection, then reconfigure it with different valid credentials; confirm the displayed health timestamp advances.

### Tests for User Story 3

- [ ] T009 [P] [US3] Unit test in `integrations.service.spec.ts`: "reconfiguring an existing VERIFY_BEFORE_SAVE connection overwrites its prior recorded health with the new verification's result" — configure once, capture the recorded `lastHealthCheckAt`, reconfigure with different valid credentials, assert the second `lastHealthCheckAt` is later than the first and `recordHealth` was called again.
- [ ] T010 [P] [US3] Integration test: configure a connection, note its `lastHealthCheckAt` via `GET /o/:slug/integrations`, reconfigure with new valid credentials, `GET` again, and assert the timestamp advanced (not merely unchanged-but-still-fresh).

### Implementation for User Story 3

- [ ] T011 [US3] No production code expected beyond T002 — `store.recordHealth()`'s existing `updateMany` semantics (research.md R3) already overwrite unconditionally on any call, including a reconfigure. This task is the explicit verification step; if T009/T010 fail, investigate whether `configure()`'s existing update-in-place behavior for an existing `connectionId` has a gap, not whether a new code path is needed.

**Checkpoint**: All three user stories are independently proven. The fix is complete.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: The regression bar (FR-007) and the failure-path guarantee (FR-005), both spanning every story.

- [ ] T012 [P] Unit test in `integrations.service.spec.ts`: "a configure() call whose verification fails writes no row, no secret, and no health record" — extend or confirm the EXISTING feature-046 FR-027 test already covers "no row, no secret"; add the explicit "no health record" assertion (`store.recordHealth` not called) this story adds.
- [ ] T013 Run the full existing `apps/core-api/src/integrations/*.spec.ts` suite and the existing integrations Testcontainers integration spec end-to-end and confirm **zero pre-existing assertions needed to change** — the bar FR-007 sets, not merely "still green."
- [ ] T014 [P] Run `quickstart.md`'s manual smoke test locally end-to-end and correct any stale file/step references found (e.g. the exact integration-spec filename referenced in T004/T007/T010, confirmed against the real tree).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — can start immediately.
- **Foundational (Phase 2)**: Depends on Setup (confirms the exact insertion point first) — BLOCKS all user stories.
- **User Stories (Phase 3-5)**: All depend on Foundational (T002) — the single code change every story's tests exercise.
  - US1 (P1) and US2 (P1) are independent of each other (different providers, same guard) and can be tested in either order or in parallel.
  - US3 (P2) depends only on T002, independent of US1/US2's own test files (though it reuses the same `configure()` code path).
- **Polish (Phase 6)**: Depends on all three user stories being complete — T012 in particular overlaps conceptually with US2 but is framed as the pre-existing-behavior regression guarantee (FR-005) rather than a new-behavior proof.

### Parallel Opportunities

- T003/T004 (US1), T006/T007 (US2), and T009/T010 (US3) can all be written in parallel once T002 exists, since they're independent test additions to (mostly) the same two files with no shared mutable fixture state implied.
- T012 and T014 (Polish) are independent of each other and can run in parallel.

---

## Implementation Strategy

### MVP First

1. Complete Phase 1 (Setup) + Phase 2 (Foundational) — the entire fix is one small, well-understood code change.
2. Complete Phase 3 (US1) — the epic's headline defect (a freshly-connected integration shows no health) is fixed and independently demonstrable.
3. **STOP and VALIDATE**: run T003/T004; confirm a verified configure now shows fresh health immediately.

### Incremental Delivery

1. Setup + Foundational → the fix exists.
2. US1 → independently testable → the defect described in the issue is fixed.
3. US2 → independently testable → the fix is proven not to overreach (no fabricated status for unverified providers).
4. US3 → independently testable → reconfiguration correctness is proven.
5. Polish → the full regression bar (FR-007) is proven, not assumed.
