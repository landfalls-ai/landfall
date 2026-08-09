# Tasks: Maintenance / Suppression Windows Per Organization

**Input**: Design documents from `/specs/069-maintenance-suppression-windows/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/maintenance-windows.md, quickstart.md

**Tests**: Included — this repo's convention (sibling stories #229/#207/#206) is unit tests for pure
predicates plus a Testcontainers integration spec; this feature follows the same pattern.

**Organization**: Tasks are grouped by user story (US1/US2/US3, matching spec.md's priorities) so
each is independently implementable and testable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: US1 / US2 / US3, per spec.md

---

## Phase 1: Setup

- [ ] T001 Confirm branch `069-maintenance-suppression-windows` is rebased on latest `dev` and the existing `apps/core-api` typecheck/test baseline is green before making any change (no code change — verification only).

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The shared schema and types both US1 and US2 build on. No user-story work starts before this completes.

- [ ] T002 [P] Add `MaintenanceWindow` and `SuppressedTrigger` models to `libs/persistence/prisma/schema.prisma` per data-model.md — fields, `@@index([tenantId, deletedAt])`, `@@index([tenantId, scopeSource, scopeService])`, `@@index([tenantId, suppressedAt])`.
- [ ] T003 Generate and commit the Postgres migration in `libs/persistence/prisma/migrations/00NN_maintenance_windows/` (depends on T002; migration number follows the next available sequence at merge time — see research.md Decision 2/data-model.md).
- [ ] T004 [P] Create `apps/core-api/src/triggers/maintenance-windows.types.ts` — `ScopeFilter`, `Recurrence` (`once` | `weekly` variants), `MaintenanceWindowDto`, `SuppressedTriggerDto`, `SuppressionCheckResult` shapes per data-model.md and contracts/maintenance-windows.md.
- [ ] T005 Regenerate the Prisma client (`pnpm nx run persistence:db:generate`) and confirm the existing trigger integration specs (feature 002/206/207/040) still pass unmodified against the new schema with zero `MaintenanceWindow` rows (depends on T002, T003).

**Checkpoint**: Schema, migration, and shared types exist — US1 and US2 can now proceed.

---

## Phase 3: User Story 1 - An administrator schedules a recurring maintenance window (Priority: P1) 🎯 MVP

**Goal**: An organization administrator can create, list, edit, and delete maintenance windows; non-admins are refused; malformed windows are rejected with a clear reason.

**Independent Test**: As an admin, create/list/edit/delete a window via the API (or the settings UI) and confirm persistence, attribution, and audit entries; confirm a non-admin session is refused; confirm a malformed window (empty scope, `endsAt <= startsAt`) is rejected at creation.

### Tests for User Story 1

- [ ] T006 [P] [US1] Unit tests for window validation (FR-011) — empty scope, `endsAt <= startsAt`, empty `recurDaysOfWeek`, malformed `HH:mm`, both/neither recurrence shape set — in `apps/core-api/src/triggers/maintenance-windows.spec.ts`.

### Implementation for User Story 1

- [ ] T007 [US1] Implement `MaintenanceWindowsService` create/list/update/(soft-)delete — validation, `AuditService.record()` on every mutation (`maintenance_window.created`/`.updated`/`.deleted`) — in `apps/core-api/src/triggers/maintenance-windows.service.ts` (depends on T002–T005).
- [ ] T008 [US1] Implement `MaintenanceWindowsController` admin-gated routes `POST` / `GET` / `PATCH /:id` / `DELETE /:id` under `/o/:slug/maintenance-windows`, guarded by `SessionAuthGuard, PoliciesGuard` + `@RequirePermission('admin', { objectType: 'organization', param: 'slug' })` (matching `IntegrationsController`) — in `apps/core-api/src/triggers/maintenance-windows.controller.ts` (depends on T007).
- [ ] T009 [US1] Register `MaintenanceWindowsService`/`MaintenanceWindowsController` in `apps/core-api/src/triggers/triggers.module.ts` (depends on T007, T008).
- [ ] T010 [P] [US1] Add a typed web client (`createWindow`, `listWindows`, `updateWindow`, `deleteWindow`) in `apps/web/src/api/maintenance-windows.ts` per contracts/maintenance-windows.md.
- [ ] T011 [US1] Build the admin CRUD UI (`MaintenanceWindowsSettings.tsx`) — create/edit form (recurrence + scope), list with active/inactive state, delete confirmation — in `apps/web/src/features/org/MaintenanceWindowsSettings.tsx` (depends on T010).
- [ ] T012 [US1] Integration test: admin-only CRUD (403 for non-admin), audit entries recorded, cross-tenant isolation (org A cannot read/edit/delete org B's windows), validation rejections — in `apps/core-api/test/integration/maintenance-windows.integration-spec.ts` (depends on T008, T009).

**Checkpoint**: Windows can be fully managed by an administrator, end to end. Nothing suppresses a trigger yet (US2).

---

## Phase 4: User Story 2 - A suppressed trigger is recorded but opens nothing (Priority: P1)

**Goal**: An active, matching window silences automated trigger ingest (no incident) and records what it suppressed; a human-initiated trigger is never suppressed.

**Independent Test**: With an active window scoped to a service, send a matching trigger through each automated path (ingest-token, PagerDuty, Opsgenie) and confirm no incident opens and a `SuppressedTrigger` row exists; send a non-matching trigger and confirm normal incident creation; send a manual/edge-investigation trigger matching the same scope and confirm it still opens.

### Tests for User Story 2

- [ ] T013 [P] [US2] Unit tests for the pure `isWindowActive`/`matchesScope` predicates — one-off span, weekly recurrence, midnight-crossing (`recurEndTime <= recurStartTime`), AND-scope matching (both fields / source-only / service-only), UTC default when the org has no timezone configured — in `apps/core-api/src/triggers/maintenance-windows.spec.ts`.

### Implementation for User Story 2

- [ ] T014 [US2] Implement the clockless `isWindowActive(window, now, tz)` / `matchesScope(window, trigger)` predicates and `checkSuppression(tenantId, normalizedTrigger, resolvedEntity)` in `apps/core-api/src/triggers/maintenance-windows.service.ts` (depends on T007, T013).
- [ ] T015 [US2] Implement suppression recording — on `checkSuppression` returning matched window(s), insert one `SuppressedTrigger` row naming every matched `windowId` (Edge Cases: overlapping windows recorded once) — in `apps/core-api/src/triggers/maintenance-windows.service.ts` (depends on T014).
- [ ] T016 [US2] Wire `checkSuppression` into `TriggersService.ingestAutomated` / `ingestPagerDuty` / `ingestOpsgenie` in `apps/core-api/src/triggers/triggers.service.ts` — on suppression, record via T015 and return a suppressed result without calling the shared private `ingest()` (research.md Decision 1); `ingest()` itself is untouched (depends on T015).
- [ ] T017 [US2] Confirm `ingestManual`/`ingestEdgeInvestigation` call sites are untouched by T016 (FR-008) — code-review/diff check, no implementation change; verified by T018.
- [ ] T018 [US2] Integration test: suppression fires correctly across all three automated paths (ingest-token/PagerDuty/Opsgenie) scoped by source and/or service; a non-matching trigger opens normally; `ingestManual`/`ingestEdgeInvestigation` are NEVER suppressed even with a fully matching scope+time (FR-008/SC-005); overlapping windows produce one `SuppressedTrigger` row naming both — in `apps/core-api/test/integration/maintenance-windows.integration-spec.ts` (depends on T016).
- [ ] T019 [US2] Verification task: run the existing feature 002/206/207/040 trigger integration specs unmodified against an organization with zero maintenance windows and confirm byte-identical behavior (spec.md Edge Cases baseline) (depends on T016).
- [ ] T020 [US2] Implement admin-gated `GET /o/:slug/maintenance-windows/suppressed?since=&until=&windowId=` (paginated) in `maintenance-windows.controller.ts` + `.service.ts` (FR-007/SC-003) (depends on T015).

**Checkpoint**: Maintenance windows now actually suppress automated ingest, are recorded, and never touch human-initiated triggers.

---

## Phase 5: User Story 3 - Active suppression is visible, not just discoverable (Priority: P2)

**Goal**: Anyone viewing the organization's incident list sees an unambiguous indicator whenever a maintenance window is currently active.

**Independent Test**: With an active window, load the incident list and confirm a visible indicator naming the active window(s); confirm it disappears once no window is active; confirm a non-admin member can see it.

### Tests for User Story 3

- [ ] T021 [P] [US3] Integration test: `GET /o/:slug/maintenance-windows/active` returns only currently-active windows (member session, not admin-gated), reflects multiple simultaneously-active windows, returns `windows: []` when none active, and is cross-tenant isolated — in `apps/core-api/test/integration/maintenance-windows.integration-spec.ts`.

### Implementation for User Story 3

- [ ] T022 [US3] Implement member-readable `GET /o/:slug/maintenance-windows/active` (ordinary session guard, no `admin` permission) computing `active` at request time via T014's predicate — in `maintenance-windows.controller.ts` + `.service.ts` (depends on T014).
- [ ] T023 [P] [US3] Add the `listActiveWindows` call to the typed web client in `apps/web/src/api/maintenance-windows.ts` (depends on T022's contract).
- [ ] T024 [US3] Build `SuppressionActiveBanner.tsx` — renders nothing when `windows: []`, otherwise a visible banner naming each active window's label/scope — in `apps/web/src/features/org/SuppressionActiveBanner.tsx` (depends on T023).
- [ ] T025 [US3] Mount `SuppressionActiveBanner` above the incident list in `apps/web/src/pages/OrgDashboardPage.tsx`, refetched on the same interval the incident list already uses (depends on T024).

**Checkpoint**: All three user stories are independently functional — the feature is complete.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T026 [P] Reconcile quickstart.md's manual verification steps against the final route/response shapes if any drifted during implementation.
- [ ] T027 Run the full affected-scoped suite (`pnpm nx affected -t lint typecheck test test:integration`) across `core-api`, `persistence`, and `web` and confirm green.
- [ ] T028 [P] Add a short module-doc comment atop `maintenance-windows.service.ts` pointing future readers at `specs/069-maintenance-suppression-windows/`, matching this repo's existing per-module doc-comment convention (e.g. `TriggersService`'s own header).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS US1 and US2 (both need the schema/types).
- **US1 (Phase 3)**: Depends on Foundational. No dependency on US2/US3.
- **US2 (Phase 4)**: Depends on Foundational and on US1's `MaintenanceWindowsService` existing (T007) to add the match/suppression methods to — but does NOT depend on US1's controller routes or web UI (T008/T010–T012 can be in flight in parallel with US2's T013–T015).
- **US3 (Phase 5)**: Depends on T014 (US2's match predicate) for its `active` computation — cannot start implementation (T022) before US2's Phase 4 T014, though its test (T021) can be written in parallel.
- **Polish (Phase 6)**: Depends on US1, US2, US3 all complete.

### User Story Dependencies

- **US1 (P1)**: Independently testable once Foundational is done (CRUD only, no suppression behavior yet).
- **US2 (P1)**: Independently testable once Foundational + T007 (US1's service scaffold) exist; is the feature's actual payoff (spec.md: "cannot ship separately from US1").
- **US3 (P2)**: Depends on US2's match predicate (T014) for correctness, but is otherwise additive — the incident list works today without it.

### Parallel Opportunities

- T002 and T004 (Phase 2) — different files.
- T006 (US1 tests) can be written in parallel with T007–T009 (US1 implementation), per this repo's "write tests first" convention within a story.
- T010 (web client) can start as soon as contracts/maintenance-windows.md is final — does not need T007–T009 to be done first.
- T013 (US2 predicate tests) in parallel with T006 (US1 validation tests) — different concerns, same file, sequenced by task order to avoid merge conflicts within `maintenance-windows.spec.ts`.
- T021 (US3 test) can be drafted in parallel with T018–T020 (US2 implementation) since it targets a different endpoint.
- T026 and T028 (Polish) — different files.

---

## Parallel Example: User Story 2

```bash
# T013 (predicate unit tests) can be written while T007-T009 (US1 CRUD) are still in flight:
Task: "Unit tests for isWindowActive/matchesScope in apps/core-api/src/triggers/maintenance-windows.spec.ts"

# T020 (suppression-history endpoint) can proceed in parallel with T018 (cross-path integration test)
# once T015 (suppression recording) is done — different concerns, same service file, sequence to avoid
# merge conflicts if worked by the same implementer.
```

---

## Implementation Strategy

### MVP First (User Story 1 + User Story 2)

US1 alone (window CRUD with no suppression wired in) is not independently valuable to an end user —
per spec.md, "US2... cannot ship separately from US1." Treat **US1 + US2 together** as the MVP:

1. Complete Phase 1 (Setup) → Phase 2 (Foundational).
2. Complete Phase 3 (US1) — admins can manage windows.
3. Complete Phase 4 (US2) — windows actually suppress automated ingest. **STOP and VALIDATE** against quickstart.md steps 1–6.
4. Deploy/demo: an admin can silence a known-noisy period end to end.

### Incremental Delivery

1. Setup + Foundational → foundation ready.
2. US1 + US2 → MVP (suppression genuinely works, auditable).
3. US3 → visibility polish (suppression is no longer silent-looking-like-health).
4. Polish.
