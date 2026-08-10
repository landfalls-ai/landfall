---

description: "Task list for feature 088: Derive the egress gate from what the tenant configured"
---

# Tasks: Derive the Egress Gate From What the Tenant Configured

**Input**: Design documents from `/specs/088-egress-gate-tenant/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/egress-status.md, quickstart.md

**Tests**: Included — the originating issue (#301) states its acceptance criteria as tests, and
SC-002/FR-010 require the pre-existing `oncall-egress-mode.integration-spec.ts` to pass unmodified
as a hard regression gate, which itself must be re-run (not just left alone) to prove the point.

**Organization**: This feature is small enough that its three user stories share nearly all of
their implementation in one function; tasks are still labeled per story per the workflow's
format, but Phase 3 (US1) intentionally carries the bulk of the real work, with Phase 4/5 adding
their own dedicated proof rather than new production code.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1/US2/US3)

## Path Conventions

Single NestJS monorepo app — all paths relative to repo root, rooted at `apps/core-api/src/integrations/` and `libs/integrations/src/` per plan.md's Project Structure.

---

## Phase 1: Setup

**Purpose**: Confirm the existing surfaces this feature reuses are present and unmodified before touching anything — no project scaffolding is needed, this is a change to an existing service.

- [ ] T001 Read `apps/core-api/src/integrations/integrations.service.ts:395-461` (the `getEgressStatus`/`isRealEgress`/`setRealEgress` block) in full and confirm line numbers against research.md's citations still match current `dev`; note any drift before writing code.
- [ ] T002 [P] Read `libs/integrations/src/registry.ts:16-33` (`IntegrationRegistry.describe`) and confirm it still filters by `Capability` with no I/O, as research.md R1/R2 assume.
- [ ] T003 [P] Run the existing regression gate once, before any change, to record its current green baseline: `pnpm nx run core-api:test:integration --testPathPattern=oncall-egress-mode`.

**Checkpoint**: Baseline confirmed green; line-number citations in plan.md/research.md verified current.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The one shared, non-story-specific piece every user story's proof depends on — a pure helper that derives the eligible-provider-id set from the registry. No user story can be implemented or tested until this exists.

**⚠️ CRITICAL**: Do not start Phase 3 until this phase is complete.

- [ ] T004 Add a small private helper `eligibleProviderIds(capability: Capability): Set<string>` to `IntegrationsService` in `apps/core-api/src/integrations/integrations.service.ts`, implemented as `new Set(this.registry.describe(capability).map((d) => d.id))` — no new file, no new export, colocated with `getEgressStatus` since nothing outside this service needs it yet.

**Checkpoint**: Foundation ready — `getEgressStatus`'s rewrite (Phase 3) and every story's tests can now build on `eligibleProviderIds`.

---

## Phase 3: User Story 1 - A non-Slack chat provider actually arms outbound messages (Priority: P1) 🎯 MVP

**Goal**: `getEgressStatus` reports `realEgressEnabled: true` for a tenant with a configured non-Slack chat-capable provider and the enablement flag on.

**Independent Test**: Configure a tenant with only a non-Slack `'chat'`-capability provider connection (`configured: true`) and the real-egress flag enabled; call `getEgressStatus`; assert `realEgressEnabled === true`.

### Tests for User Story 1 ⚠️

> Write these first; they must fail against the current `slackConfigured && flag` logic before T009 lands.

- [ ] T005 [P] [US1] Unit test in `apps/core-api/src/integrations/integrations.service.spec.ts`: a tenant with a configured `'teams'` connection (no Slack) and the enablement flag on → `getEgressStatus().realEgressEnabled === true` (spec Acceptance Scenario US1.1).
- [ ] T006 [P] [US1] Unit test in the same file: the same tenant with the enablement flag left off → `realEgressEnabled === false` (spec Acceptance Scenario US1.2, guards against T009 accidentally dropping the flag check).
- [ ] T007 [P] [US1] Unit test in the same file, mirroring FR-013/SC-001: assert this works using a `'teams'`-capability connection specifically (no dependency on issue #197's real Teams send adapter — only the `configured` row in the store and the adapter's declared `capabilities` matter).

### Implementation for User Story 1

- [ ] T008 [US1] In `apps/core-api/src/integrations/integrations.service.ts`, replace the `slackConfigured` term inside `realEgressEnabled`'s computation with a check against `eligibleProviderIds('chat')` (T004): a tenant is eligible when `list.some((c) => eligibleProviderIds('chat').has(c.integrationId) && c.configured)`. Keep `slackConfigured`/`pagerDutyConfigured` computed exactly as today (informational fields, per data-model.md — unchanged wire shape).
- [ ] T009 [US1] Update the docstring at `apps/core-api/src/integrations/integrations.service.ts:422-430` (currently asserting "Slack creds exist") to describe the new eligibility rule accurately (FR-012) — any eligible configured provider, not Slack specifically.
- [ ] T010 [US1] Run T005-T007 and confirm green; run the full `integrations.service.spec.ts` file to confirm no other existing unit test broke.

**Checkpoint**: User Story 1 is fully functional and independently testable — a non-Slack chat provider now correctly arms real egress.

---

## Phase 4: User Story 2 - An org with no eligible provider connected stays honestly unarmed (Priority: P1)

**Goal**: Prove the broadened eligibility rule did not also broaden "armed" to cases that were never armed before — the flag alone, or an ineligible provider, must still yield `false`.

**Independent Test**: Configure a tenant with the flag on but zero configured chat-capable providers (or only a non-chat-capable provider, e.g. an AWS/telemetry-only connection); call `getEgressStatus`; assert `realEgressEnabled === false`.

### Tests for User Story 2 ⚠️

- [ ] T011 [P] [US2] Unit test in `integrations.service.spec.ts`: flag on, zero configured providers at all → `realEgressEnabled === false` (spec Acceptance Scenario US2.1, FR-005).
- [ ] T012 [P] [US2] Unit test in the same file: flag on, a configured provider that is NOT `'chat'`-capable (e.g. a configured `'aws'`/`'datadog'` connection) → `realEgressEnabled === false` — proves the eligibility check is capability-scoped, not "any configured provider" (spec Edge Cases, FR-001).
- [ ] T013 [P] [US2] Unit test in the same file: flag never turned on, but multiple eligible providers configured → `realEgressEnabled === false` (spec Acceptance Scenario US2.2, FR-004 — the flag remains a hard precondition).
- [ ] T014 [P] [US2] Unit test in the same file: a stored connection exists for an eligible provider but with `configured: false` → does not count toward eligibility (spec Edge Cases).
- [ ] T015 [P] [US2] Unit test in the same file: two connections for the same eligible provider, neither `configured: true` → `realEgressEnabled === false`; at least one `configured: true` among several → `true` (spec Edge Cases, multi-connection case).

### Implementation for User Story 2

- [ ] T016 [US2] Run T011-T015 against the T008 implementation with no further code change expected — if any fail, fix `eligibleProviderIds`/the `some()` predicate in `getEgressStatus` (T008) until all pass. This story is a proof story: its tests must pass against Phase 3's implementation, not add new production logic.

**Checkpoint**: User Stories 1 and 2 both hold — the gate arms exactly the intended set, no wider.

---

## Phase 5: User Story 3 - Adding a new provider to the catalog requires no gate change (Priority: P2)

**Goal**: Prove FR-002/SC-003 — a new registry entry becomes eligible with zero edits to `getEgressStatus`'s decision logic.

**Independent Test**: Register a small test-double adapter declaring `capabilities: ['chat']` into a registry instance, configure a tenant with only that provider, and confirm eligibility — without touching `getEgressStatus`.

### Tests for User Story 3 ⚠️

- [ ] T017 [US3] Unit test in `integrations.service.spec.ts`: construct an `IntegrationsService` (or a test harness around its registry) with an added minimal test-double adapter (`id: 'test-chat-provider'`, `capabilities: ['chat']`), configure only that provider for a tenant, turn the flag on, and assert `realEgressEnabled === true` with no change to `getEgressStatus` itself (spec Acceptance Scenario US3.1, SC-003). If `IntegrationsService`'s registry is constructed inline (not injectable), add the smallest seam needed to substitute a registry instance in tests — do not restructure the production registration list in `integrations.service.ts:112-123`.

### Implementation for User Story 3

- [ ] T018 [US3] If T017 requires a test seam (e.g. an optional constructor param for the registry, defaulting to today's hardcoded list), add the minimal such seam — no behavior change to the production registry construction. If no seam is needed (the registry is already reachable in tests), skip this task and mark T017 as satisfied directly.

**Checkpoint**: All three user stories independently pass. The core defect (US1), the non-widening guarantee (US2), and the maintainability property (US3) are all proven.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: The regression proof and documentation-accuracy checks that apply across all three stories.

- [ ] T019 Run the full existing regression gate unmodified and confirm it is still green with zero assertion changes: `pnpm nx run core-api:test:integration --testPathPattern=oncall-egress-mode` (SC-002, FR-010 — `git diff` on this test file must be empty).
- [ ] T020 [P] Run the four existing fail-closed call sites' own tests if any exist (`comms.service.spec.ts`, `oncall.service.spec.ts`, `channel-mirror.service.spec.ts`) to confirm their `.catch(() => false)` behavior is unaffected (FR-009) — no edit expected in any of these three files.
- [ ] T021 [P] Add a unit test in `integrations.service.spec.ts` asserting FR-008: force `store.list()` to throw/reject and confirm `getEgressStatus` still resolves to `realEgressEnabled: false` rather than throwing to the caller (fail-closed asserted directly at the computation point, not only inferred from callers' `.catch`).
- [ ] T022 [P] Add a unit test in `integrations.service.spec.ts` asserting SC-004/FR-006/FR-007: with the secrets backend (not the config store) forced to throw, `getEgressStatus` still returns a posture — proving no secret-manager read was introduced.
- [ ] T023 Run `pnpm nx test core-api --testPathPattern=integrations.service` for the full updated spec file and confirm all new and pre-existing tests pass together.
- [ ] T024 Execute `quickstart.md`'s manual smoke test steps (Teams connection → enable flag → GET egress status) against a local `pnpm nx serve core-api` to confirm the behavior end-to-end outside the unit-test harness.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — read-only verification, can start immediately.
- **Foundational (Phase 2)**: Depends on Phase 1's line-number/behavior confirmation — BLOCKS all user stories (T008 needs T004).
- **User Story 1 (Phase 3)**: Depends on Phase 2 (T004). This is the MVP — it alone fixes the reported defect.
- **User Story 2 (Phase 4)**: Depends on Phase 3's implementation (T008) existing to test against — its tasks are pure proof, not new logic.
- **User Story 3 (Phase 5)**: Depends on Phase 3 (T008) and Phase 2 (T004); independent of Phase 4.
- **Polish (Phase 6)**: Depends on Phases 3-5 being complete.

### User Story Dependencies

- **US1 (P1)**: The only story with real production-code changes (T008/T009). No dependency on US2/US3.
- **US2 (P1)**: Depends on US1's implementation existing (tests run against T008) but adds no new production code of its own — it is the non-widening proof for US1's change.
- **US3 (P2)**: Depends on US1's implementation (T008) and the Phase 2 helper (T004); may need a small test seam (T018) but no change to `getEgressStatus`'s logic.

### Parallel Opportunities

- T002/T003 (Phase 1) can run in parallel with T001.
- T005-T007 (US1 tests) can be written in parallel — same file, but independent test cases, safe to author together before T008 lands (they will fail until T008 lands, which is expected/required).
- T011-T015 (US2 tests) can be written in parallel with each other, and in parallel with T005-T007 (both phases target the same file but distinct test cases with no shared mutable state).
- T020-T022 (Phase 6) can run in parallel with each other.

---

## Parallel Example: User Story 1

```bash
# Author all three US1 tests together (all in integrations.service.spec.ts, independent cases):
Task: "Unit test: teams-only tenant + flag on -> realEgressEnabled true"
Task: "Unit test: teams-only tenant + flag off -> realEgressEnabled false"
Task: "Unit test: eligibility uses declared capability, not a real Teams send path"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (verify current code matches plan.md's citations).
2. Complete Phase 2 (the `eligibleProviderIds` helper).
3. Complete Phase 3 (US1) — the actual defect fix, with its own tests.
4. **STOP and VALIDATE**: run T010; the reported issue (#301) is now fixed and provable.
5. This alone is a mergeable, demoable increment — Phases 4/5 add non-regression and maintainability proof on top, not new user-facing behavior.

### Incremental Delivery

1. Setup + Foundational → helper ready.
2. US1 → the fix itself, independently testable and the MVP.
3. US2 → non-widening proof layered on, no new production code.
4. US3 → maintainability proof (new-provider-requires-no-gate-edit) layered on.
5. Polish → the full regression gate (SC-002) plus the two fail-closed guarantees (FR-008, SC-004) get their own direct tests rather than resting only on inference from callers.

## Notes

- This feature intentionally has ONE real production-code task (T008, with its docstring
  companion T009) — the rest of the task list is tests and verification, matching the shape of a
  narrowly-scoped bug-class fix rather than new feature construction. Do not expand T008 into
  multiple tasks; splitting a five-line predicate change across tasks would fragment, not clarify,
  the change.
- Every task that touches `apps/core-api/src/integrations/integrations.service.ts` (T001, T004,
  T008, T009) is **not** parallelizable against the others in that set — same file.
- Commit after each phase checkpoint, not after every individual task.
