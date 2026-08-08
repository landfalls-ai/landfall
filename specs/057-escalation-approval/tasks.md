---

description: "Task list template for feature implementation"
---

# Tasks: Standing Pre-Approval for Automated Escalation Pages

**Input**: Design documents from `/specs/057-escalation-approval/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/escalation-approval.md, quickstart.md

**Tests**: Included — plan.md's Testing section calls for both pure unit tests and a Testcontainers integration spec, matching sibling story #210's own testing shape.

**Organization**: Tasks are grouped by user story (spec.md: US1-US4, all P1).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: US1 (grant), US2 (revoke), US3 (invalidate on edit), US4 (automated-sender integration)
- File paths are exact per plan.md's Project Structure

## Path Conventions

Single project (NestJS monorepo) — `libs/oncall/src/`, `apps/core-api/src/oncall/`, `libs/persistence/prisma/`.

---

## Phase 1: Setup

- [ ] T001 Confirm the next available Prisma migration number against the current `dev` HEAD **after** sibling story #210's own `OnCallEscalationConfig` migration has landed (this feature's migration reads that table, per plan.md Complexity Tracking) and scaffold `libs/persistence/prisma/migrations/00NN_oncall_escalation_approval/` (directory + empty `migration.sql`). `[BLOCKED: #210's migration must be merged first]`.

---

## Phase 2: Foundational (Blocking Prerequisites)

- [ ] T002 [P] Add the `OnCallEscalationApproval` Prisma model to `libs/persistence/prisma/schema.prisma` — tenant-scoped, `FORCE ROW LEVEL SECURITY`, `@@unique([tenantId])`, fields per data-model.md (`approvedPolicyVersion`, `grantedBy`, `grantedAt`, `revokedBy?`, `revokedAt?`).
- [ ] T003 Write `libs/persistence/prisma/migrations/00NN_oncall_escalation_approval/migration.sql`: create the table + its RLS policy (mirror `0017_integration_configs`/#210's own `OnCallEscalationConfig` migration policy shape). Depends on: T001, T002.
- [ ] T004 [P] Unit tests for `isApprovalValid()`/`policyVersionOf()` in `libs/oncall/test/approval.spec.ts` (new file): no row → invalid; `revokedAt` set → invalid regardless of version match; version mismatch → invalid; matching version + no `revokedAt` → valid. Write first; must fail before T005.
- [ ] T005 Implement `isApprovalValid(approval, currentPolicyVersion)` and `policyVersionOf(config)` in `libs/oncall/src/approval.ts` (new file, data-model.md) — pure, no I/O. Depends on: T004.

**Checkpoint**: Foundation ready.

---

## Phase 3: User Story 1 - An admin grants standing approval (Priority: P1)

**Goal**: An admin can grant standing approval for the org's current escalation policy, recorded and auditable.

### Tests for User Story 1

- [ ] T006 [P] [US1] Integration test in `apps/core-api/test/integration/oncall-escalation-approval.integration-spec.ts` (new file): admin grants successfully (response includes `approvedPolicyVersion` matching the config's current version); non-admin request is rejected with no state change; grant attempted with no escalation policy configured is rejected (FR-005). Write first; must fail before T007-T009.

### Implementation for User Story 1

- [ ] T007 [US1] Implement `EscalationApprovalService.grant(tenantId, adminId)` in `apps/core-api/src/oncall/escalation-approval.service.ts` (new file) — reads #210's `OnCallEscalationConfig` (reject per FR-005 if absent), upserts the `OnCallEscalationApproval` row with the current `policyVersionOf(config)`, `revokedAt: null`, inside `withTenant`. Depends on: T005, T003.
- [ ] T008 [US1] Implement `EscalationApprovalController` (`GET /o/:slug/oncall/escalation-approval`, `POST .../grant`) in `apps/core-api/src/oncall/escalation-approval.controller.ts` (new file), mirroring `oncall-egress.controller.ts`'s guard shape (contracts/escalation-approval.md). Depends on: T007.
- [ ] T009 [US1] Register `EscalationApprovalService`/`EscalationApprovalController` in `apps/core-api/src/oncall/oncall.module.ts`. Depends on: T008.

**Checkpoint**: An admin can grant approval and see it reflected via GET.

---

## Phase 4: User Story 2 - An admin revokes standing approval (Priority: P1)

**Goal**: An admin can revoke approval at any time; a repeated revoke is a graceful no-op, distinguishable in the audit trail.

### Tests for User Story 2

- [ ] T010 [P] [US2] Integration test additions in `oncall-escalation-approval.integration-spec.ts`: a real revoke sets state to not-approved and is audited as a real revocation; a revoke with no prior valid approval is a no-op (`revoked: false` in the response), produces no error, and is audited distinctly from a real revocation (FR-012). Write first; must fail before T011-T012.

### Implementation for User Story 2

- [ ] T011 [US2] Implement `EscalationApprovalService.revoke(tenantId, adminId)` — sets `revokedAt`/`revokedBy` if a valid unrevoked row exists; otherwise is a no-op, both paths returning a response distinguishing which happened (data-model.md). Depends on: T007.
- [ ] T012 [US2] Add `POST /o/:slug/oncall/escalation-approval/revoke` to `EscalationApprovalController`. Depends on: T011, T008.

**Checkpoint**: Grant + revoke fully functional (US1+US2).

---

## Phase 5: User Story 3 - Editing the policy invalidates the approval (Priority: P1)

**Goal**: Any edit to the org's escalation policy (sibling story #210's config) invalidates the existing approval on the very next check — including a revert to a byte-identical prior value.

### Tests for User Story 3

- [ ] T013 [P] [US3] Integration test additions: grant approval, edit the policy via #210's `escalation-config` endpoint (timeout change, fallback-list change, and source change if #212 has landed), verify `GET .../escalation-approval` immediately reports not-approved; then revert the edit to the exact prior value and verify it STILL reports not-approved (FR-008). Also assert the inverse: with NO edit made, `GET .../escalation-approval` still reports approved after an elapsed interval (simulated via a manually-backdated `grantedAt` in the test fixture) — proving there is no separate, undocumented expiration clock (FR-009, spec Acceptance Scenario 3.3). Write first; must fail before T014.

### Implementation for User Story 3

- [ ] T014 [US3] Implement `EscalationApprovalService.getValidApproval(tenantId)` (used by both the `GET` route and, later, `StandingApprovalPort`) using `isApprovalValid()`/`policyVersionOf()` (T005) against a live read of #210's `OnCallEscalationConfig` — no caching of the comparison result (research.md R4: invalidation is inherent in the comparison, not a separate mechanism). Depends on: T005, T007.

**Checkpoint**: US1+US2+US3 — grant/revoke/invalidate-on-edit all functional and correctly interacting.

---

## Phase 6: User Story 4 - Automated senders can reliably check for a valid approval (Priority: P1)

**Goal**: `getValidApproval` is a trustworthy, fail-closed read any automated caller (sibling story #210's sweep) can depend on; #210's DI binding is swapped to this real implementation.

### Tests for User Story 4

- [ ] T015 [P] [US4] Integration test additions: `getValidApproval` for a nonexistent organization or across a tenant boundary resolves to `null`, never throws and never returns another tenant's data; a simulated internal error (e.g. a forced DB failure in a unit-level test of the catch wrapper) also resolves to `null` (FR-011). Write first; must fail before T016.

### Implementation for User Story 4

- [ ] T016 [US4] Harden `getValidApproval` with the fail-closed `.catch(() => null)` wrapper (data-model.md) so no internal error ever propagates to the caller. Depends on: T014.
- [ ] T017 [US4] Swap `apps/core-api/src/oncall/oncall.module.ts`'s `StandingApprovalPort` DI binding from story #210's `AlwaysRefuseApprovalPort` stub to `EscalationApprovalService` — this closes #210's own tracked task, GitHub issue #489. No change to `libs/oncall/src/escalation-sweep.ts` or `escalation-sweep.service.ts` (owned by #210) is needed or permitted — DI-binding-only change. Depends on: T016, T009.
- [ ] T018 [US4] Integration test: with a real granted approval, `getValidApproval(tenantId)` returns `{ version }` matching the current policy; after revoke, returns `null` — the exact contract #210's sweep depends on, verified end-to-end through the real DI binding from T017 (not a mock). Depends on: T017.

**Checkpoint**: All four user stories functional; story #210's escalation sends are now genuinely gate-able by a real admin approval, closing the loop plan.md's Constitution Check (Principle V) describes.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [ ] T019 [P] Concurrency test (FR-013): concurrent grant/revoke/policy-edit operations against the same organization resolve to one coherent final state (approval record and audit trail agree), in `oncall-escalation-approval.integration-spec.ts`. Depends on: T007, T011.
- [ ] T020 [P] Edge case test: downgrading the granting admin's permissions after grant does NOT invalidate the existing approval (spec Edge Cases). Depends on: T007.
- [ ] T021 Edge case test: the org's escalation policy is deleted (reverted to unconfigured) after being approved — the approval is invalidated exactly as an edit would (not left dangling as valid for a nonexistent policy). Depends on: T014.
- [ ] T022 Run `quickstart.md` end-to-end (locally or via the same Testcontainers harness, including step 7's cross-story check against #210's sweep if #210 has landed) and confirm every step's expected outcome; fix any drift found. Depends on: T009, T012, T014, T017, T018, T019, T020, T021.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: `[BLOCKED]` until story #210's `OnCallEscalationConfig` migration is merged (this feature's own migration and service read that table).
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS all user stories.
- **User Story 1 (Phase 3)**: Depends on Foundational only.
- **User Story 2 (Phase 4)**: Depends on Foundational + US1 (extends the same service/controller US1 created).
- **User Story 3 (Phase 5)**: Depends on Foundational + US1 (extends the same service). Independent of US2.
- **User Story 4 (Phase 6)**: Depends on US1/US3 (`getValidApproval` from T014) and US1 (module registration from T009). T017 is the point where sibling story #210's own escalation-sending behavior becomes real — this is the single task that "turns on" story #210's epic-level promise.
- **Polish (Phase 7)**: Depends on all four user stories.

### Parallel Opportunities

- T002/T004 (Foundational, different files) run in parallel.
- T006/T010/T013/T015 (each story's own test task, different assertions in the same growing integration-spec file, but logically independent) can be drafted in parallel and merged; implementation tasks within each story remain sequential (service before controller before module wiring).
- T019/T020 (Polish, independent edge cases) run in parallel.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (Setup, blocked on #210) + Phase 2 (Foundational).
2. Complete Phase 3 (US1) — grant works and is auditable.
3. **STOP and VALIDATE**: T006's integration test + `quickstart.md` steps 1-3.
4. Note: US1 alone does not yet make story #210's sweep able to send (that needs T017/US4) — but it is still an independently valuable, independently testable increment (an admin can grant approval and see it recorded, even before the sweep is wired to check it).

### Incremental Delivery

1. Setup + Foundational → foundation ready (once #210 has landed its config table).
2. US1 → grant works.
3. US2 → revoke works.
4. US3 → invalidate-on-edit works (the load-bearing safety property).
5. US4 → the real port is wired in, closing #210's task #489 — story #210's escalation timer becomes capable of actually sending for the first time.
6. Polish → concurrency, permission-downgrade, policy-deletion edge cases, full `quickstart.md` pass.
