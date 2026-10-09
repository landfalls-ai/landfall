# Tasks: Maintenance / Suppression Windows Per Organization

**Input**: Design documents from `specs/20260910-222116-maintenance-suppression-windows/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/maintenance-windows.md, quickstart.md — all revised post senior-design-review (M1-M4, S1-S8, nits)

**Tests**: Included. The senior design review explicitly requires regression tests for M1 (human
vs. automated discrimination), M2 (four callers branching on a widened outcome), and M3 (selfmon
wiring) — these are not optional polish here.

**Organization**: Tasks are grouped by user story (spec.md P1/P1/P2). Within each phase, tasks
resolving a specific review finding are tagged inline, e.g. `(M1)`, `(M2)`, `(M3)`, `(S1)`, etc.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup (Shared Infrastructure)

- [x] T001 Create the new module skeleton: `apps/core-api/src/maintenance-windows/` directory
  with an empty `maintenance-windows.module.ts` (no providers/controllers wired yet).
- [x] T002 [P] Add `MaintenanceWindow` and `SuppressedTrigger` models to
  `libs/persistence/prisma/schema.prisma` (data-model.md's exact field list), plus back-relation
  fields (`maintenanceWindows MaintenanceWindow[]`, `suppressedTriggers SuppressedTrigger[]`) on
  the `Organization` model.
- [x] T003 Verify migration number 0062 is still next-available (M4): `git fetch origin dev && git
  ls-tree origin/dev -r --name-only | grep migrations | sort | tail -3`; if `0062` is taken,
  renumber this feature's migration directory and its SQL header comments before proceeding — do
  not silently keep a colliding number. Then write
  `libs/persistence/prisma/migrations/0062_maintenance_windows/migration.sql` per data-model.md's
  DDL (both tables, indexes, RLS policies, grants), including the explicit dangling-`matched_window_ids`
  comment (nit fix) and the M4 coordination note.
- [x] T004 Run `pnpm nx run persistence:db:generate` (or the repo's equivalent Prisma
  generate/push command) and confirm the new Prisma Client types compile.
- [x] T005 [P] Create `libs/contracts/src/maintenance-windows.ts` with the S1-corrected zod
  contracts (`MaintenanceWindowCreateSchema`/`Update`/`View`, `ActiveWindowSummary`,
  `SuppressedTriggerView` — contracts.md §1, one flat `z.object` + `.superRefine()`, no
  `.and()`/`discriminatedUnion`/`interface extends`). Add `export * from
  './maintenance-windows';` to `libs/contracts/src/index.ts`.
- [x] T006 [P] Widen `TriggerOutcome` in `libs/contracts/src/trigger-events.ts` to include
  `'suppressed'` (M2), with a short comment noting the `trigger-api.yaml` citation there is
  point-in-time and needs no update (nit).

**Checkpoint**: schema/migration/contracts compile; no runtime wiring yet.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The evaluator, the service's core suppression API, and the CRUD service — every user
story's suppression check and every wiring site depends on these.

- [x] T007 [P] Implement `apps/core-api/src/maintenance-windows/window-schedule.ts`:
  `isWindowActiveAt(window, at)` and `matchesScope(window, candidate)` (data-model.md's exact pure
  functions — one-off span, recurring day-of-week/time-of-day including UTC-midnight crossing, AND
  scope semantics).
- [x] T008 [P] [Tests] `apps/core-api/src/maintenance-windows/window-schedule.spec.ts` — unit
  tests: one-off (before/during/after), recurring same-day, recurring crossing UTC midnight,
  disabled window never active, AND scope matching (both fields set, one set, neither set is
  unreachable per FR-003 but assert `matchesScope` alone doesn't enforce that — the service does).
- [x] T009 Implement `apps/core-api/src/maintenance-windows/maintenance-windows.service.ts`:
  - CRUD (`create`, `update`, `remove`, `list`, `get`) enforcing FR-003/FR-011 by re-running the
    S1 `superRefineWindow` logic against the MERGED object on update (contracts.md §1's note —
    a `PATCH` that only changes `name` must still validate against its existing recurrence/scope).
  - `isSuppressed(tenantId, candidate: {source, entityId}, at = new Date()): Promise<string[]>` —
    loads the tenant's enabled windows, filters by `isWindowActiveAt` then `matchesScope`, returns
    matched window ids.
  - `recordSuppressed(tenantId, matchedWindowIds, record: {source, entityKind, entityId,
    rawSummary, occurredAt}): Promise<void>` — the GENERIC shape from data-model.md's M3
    correction (NOT `NormalizedTrigger`-typed), inserting a `SuppressedTrigger` row AND writing a
    `trigger.suppressed` audit entry (`actorType: 'system'`).
  - Audit `maintenance_window.created`/`.updated`/`.deleted` on the CRUD writes, attributed to the
    acting admin, with a before/after diff on update (R6).
- [x] T010 [P] [Tests] `apps/core-api/src/maintenance-windows/maintenance-windows.service.spec.ts`
  — FR-003/FR-011 rejection cases against the corrected schema (empty scope; end-before-start;
  wrong-kind fields set; update merging correctly), audit calls, `isSuppressed`/`recordSuppressed`
  behavior (matching windows returned, non-matching excluded, disabled excluded).
- [x] T011 Implement `apps/core-api/src/maintenance-windows/maintenance-windows.controller.ts`
  (admin CRUD: `POST`/`PATCH`/`DELETE` + member-read `GET` list — contracts.md §1, per-method
  `@RequirePermission`).
- [x] T012 Implement `apps/core-api/src/maintenance-windows/suppressed-triggers.controller.ts`
  (`GET .../active` member-gated, `GET .../suppressed` **admin-gated** — S3 fix — keyset-paginated
  like `IncidentsController.list`).
- [x] T013 [P] [Tests] `apps/core-api/src/maintenance-windows/maintenance-windows.controller.spec.ts`
  and a sibling spec for `suppressed-triggers.controller.ts` — guard enforcement: non-admin refused
  on write routes AND on `/suppressed` (S3 regression); a member allowed on the window list and
  `/active`; a non-member refused on everything.
- [x] T014 Wire `maintenance-windows.module.ts`: providers
  (`MaintenanceWindowsService`), controllers (both above), `exports: [MaintenanceWindowsService]`.
  Import `AuditModule`. No dependency on `TriggersModule`/`SelfMonitoringModule` (avoids a cycle —
  they import this module, not the reverse).
- [x] T015 Register `MaintenanceWindowsModule` in `apps/core-api/src/app.module.ts`'s imports (so
  its controllers mount even independent of Triggers/SelfMon wiring below) — or, if the repo's
  convention is controllers-only-via-importing-feature-module (as `TriggersModule` does for its
  own controllers), confirm it is reachable once T017/T023 import it; do not leave it unregistered
  anywhere.

**Checkpoint**: `MaintenanceWindowsService`/controllers exist, are guarded correctly, and pass
their own unit/module tests — but nothing in `TriggersService`/`SelfMonService` calls them yet.

---

## Phase 3: User Story 1 — An administrator schedules a maintenance window (Priority: P1) 🎯 MVP

**Goal**: An admin can create/view/edit/delete a maintenance window; a non-admin cannot; malformed
input is rejected.

**Independent Test**: Per spec.md US1 — create a window with a recurrence + scope filter, confirm
it's persisted/listed, confirm a malformed one (bad end time, empty scope) is rejected with a
clear error, confirm a non-admin is refused.

*(Implementation for this story is Phase 2's T009/T011/T013 — CRUD + guards. This phase is the
frontend half.)*

- [x] T016 [P] [US1] Create `apps/web/src/api/maintenance-windows.ts` — `fetchJson`/`orgPath`
  wrappers for all six routes, typed against `libs/contracts`'s new types (S2 — mirrors
  `api/governanceSettings.ts`'s style, not `api/metrics.ts`'s).
- [x] T017 [US1] Create `apps/web/src/admin/MaintenanceWindowsConfig.tsx` (S2 — NOT
  `pages/settings/...`, which doesn't exist in this codebase): list of windows (name, recurrence,
  scope, active badge, edit/delete), a create form (one-off vs recurring toggle, scope
  source/serviceId inputs), following `AdminAdmitConfig.tsx`'s load/optimistic-update/error
  pattern. Include the suppression-history list (admin-only route) as a sub-section.
- [x] T018 [US1] Wire `MaintenanceWindowsConfig` into `apps/web/src/pages/OrgDashboardPage.tsx`:
  add `{ id: 'maintenance-windows', label: 'Maintenance windows' }` to `SETTINGS_SECTIONS`, render
  `<MaintenanceWindowsConfig slug={slug} />` under `settingsSection === 'maintenance-windows'`,
  the same mechanism `AdminAdmitConfig`/`RetractionDeliveryConfig` already use under `governance`.
- [x] T019 [P] [US1] [Tests] `apps/web/src/admin/MaintenanceWindowsConfig.test.tsx` — create/edit/
  delete flows, validation error surfacing, following `AdminAdmitConfig.test.tsx`'s shape.

**Checkpoint**: An admin can fully manage windows from the UI; nothing yet suppresses a trigger.

---

## Phase 4: User Story 2 — A suppressed trigger is recorded but opens nothing (Priority: P1)

**Goal**: An active, scope-matching window suppresses an automated trigger (no incident, a durable
record); a human-initiated trigger is NEVER suppressed; an already-open incident's follow-ups are
unaffected.

**Independent Test**: Per spec.md US2 — send a matching automated trigger during an active window,
confirm no incident opens and it is recorded; send a non-matching one, confirm it opens normally;
confirm human-initiated creation is never suppressed; confirm a follow-up to an open incident is
recorded regardless of window state.

### M1 fix — the human/automated discrimination axis

- [x] T020 [US2] In `apps/core-api/src/triggers/triggers.service.ts`: add `@Optional()
  maintenanceWindows?: MaintenanceWindowsService` to `TriggersService`'s constructor. Add a
  trailing `suppressible = true` parameter to the private `ingest()` method; insert the guarded
  check at its top (contracts.md §2's exact code) gated on `suppressible && this.maintenanceWindows`
  — NEVER on `ingestPath`.
- [x] T021 [US2] Add a trailing `suppressible = true` parameter to `ingestIdentityBearing()`;
  thread it into its two `this.ingest(...)` calls (the "no existing incident, kind === 'trigger'"
  branches only — the attach/repeat/recovery branches are unaffected, satisfying FR-008's last
  sentence/Edge Case 6 automatically).
- [x] T022 [US2] Update `ingestManual` and `ingestEdgeInvestigation` to pass `suppressible: false`
  explicitly into their `this.ingest(...)` calls (contracts.md §2's call-site table).
- [x] T023 (M1) [US2] Change `ingestVendorStatus`'s signature to `ingestVendorStatus(normalized,
  org, humanInitiated: boolean)` (no default) and pass `suppressible: !humanInitiated` into its
  `ingestIdentityBearing(..., 'internal', undefined, !humanInitiated)` call.
- [x] T024 (M1) [US2] Update `apps/core-api/src/vendor-status/vendor-status.service.ts`'s
  `declare()` to call `this.triggers.ingestVendorStatus(normalized, triggerOrg, true)`.
- [x] T025 (M1) [US2] Update both call sites in
  `apps/core-api/src/vendor-status/vendor-status-poll.job.ts` (the auto-incident-open path and the
  recovery path) to call `this.triggers.ingestVendorStatus(normalized, triggerOrg, false)`.
- [x] T026 [P] (M1) [US2] [Tests] Regression test: `VendorStatusService.declare()` during an
  active, scope-matching window still opens/attaches an incident (never suppressed); assert the
  match's `outcome` never lands in a state the `outcome !== 'notified'` guard would make
  permanently undeclarable. Add alongside the poller's own test asserting ITS calls (with
  `humanInitiated: false`) ARE suppressed when scope matches.

### M2 fix — the four callers that must branch on the new outcome

- [x] T027 (M2) [US2] `triggers.service.ts` — widen `ingestAlertmanager`'s return type to `{
  outcome: 'opened' | 'attached' | 'suppressed'; incidentId: string; workspaceUrl: string }` and
  branch on `result.outcome` instead of hardcoding `'opened'`. Widen
  `AlertmanagerIngestResponse.outcome` in `alertmanager-webhook.controller.ts` to match (the
  controller already passes `result.outcome` through verbatim — type-only change there).
- [x] T028 (M2) [US2] `github.service.ts` — in `GithubTriggerService.ingest()`, branch on
  `result.outcome === 'suppressed'` BEFORE writing the `github.incident.created` audit row; add a
  `{ status: 'suppressed'; httpStatus: 200 }` member to `GithubTriggerOutcome`. Update
  `github-webhook.controller.ts`'s two-way ternary to a three-way check (`created` / `suppressed`
  / `duplicate`).
- [x] T029 (M2) [US2] `pagerduty.service.ts` — in `PagerDutyWebhookService.open()`, same branch
  before writing `pagerduty.incident.created`; add `{ status: 'suppressed'; httpStatus: 200 }` to
  `PagerDutyOutcome`. (`pagerduty.controller.ts`'s `switch`'s `default` arm already handles it —
  verify with a test, no controller code change expected.)
- [x] T030 (M2) [US2] `opsgenie-webhook.controller.ts` — in `openOrAttach()`, same branch before
  the unconditional `return { outcome: 'opened', ... }`; widen `OpsgenieIngestResponse.outcome` to
  include `'suppressed'`.
- [x] T031 [P] (M2) [US2] [Tests] One regression test per T027-T030: stub/mock the underlying
  `TriggersService` call to return a `'suppressed'` `TriggerResult` and assert the caller's own
  response shape reads `'suppressed'` — never `'created'`/`'opened'`, no audit-as-created row
  written, no empty-string `incidentId` treated as a success.

### M3 fix — the fourth incident-creation path (`SelfMonService`)

- [x] T032 (M3) [US2] `apps/core-api/src/selfmon/selfmon.service.ts` — add `@Optional()
  maintenanceWindows?: MaintenanceWindowsService` to `SelfMonService`'s constructor. In
  `createIncident` ONLY (not `append_raise`/`append_recover`/`circuit_breaker`), call
  `isSuppressed(org.id, {source: 'cloudwatch', entityId: \`landfall-${entry.environment}\`})`
  before creating the incident; on a match, call `recordSuppressed(...)`, audit
  `trigger.suppressed`, and return a new `{ status: 'suppressed'; httpStatus: 200 }` member of
  `IngestOutcome` (contracts.md §2b's exact shape).
- [x] T033 (M3) [US2] `apps/core-api/src/selfmon/selfmon.module.ts` — import
  `MaintenanceWindowsModule` inside the `enabled` branch (alongside `IncidentsModule`/`AuditModule`).
- [x] T034 [P] (M3) [US2] [Tests] Regression test: `SelfMonService.createIncident` during an
  active, scope-matching window is suppressed (no incident row; a `SuppressedTrigger` +
  `trigger.suppressed` audit row instead); `append_raise`/`append_recover`/`circuit_breaker`
  branches are unaffected by the same active window (append to the existing open incident exactly
  as with no window).

### Wiring completion

- [x] T035 [US2] `apps/core-api/src/triggers/triggers.module.ts` — import
  `MaintenanceWindowsModule`.
- [x] T036 [US2] [Tests] Extend/add
  `apps/core-api/src/triggers/triggers.service.suppression.spec.ts`: suppressed when matched and
  `suppressible: true`; NOT suppressed when `suppressible: false`; NOT suppressed when no
  `MaintenanceWindowsService` is wired (fail-open); NOT suppressed for an attach/repeat/recovery on
  an already-open incident (Edge Case 6/FR-008 last sentence).
- [x] T037 [US2] [Tests] New Testcontainers integration test
  `apps/core-api/test/integration/maintenance-windows.integration-spec.ts`: create a window via
  the real HTTP API; POST a matching automated trigger (`ingestAutomated`/`POST /triggers`) and
  assert no incident row exists, a `SuppressedTrigger` row and `trigger.suppressed` audit row do;
  POST a non-matching trigger and assert an ordinary incident opens; POST via `ingestManual`
  (`POST /o/:slug/triggers`) during the same active window and assert it opens regardless (M1
  end-to-end).

**Checkpoint**: Suppression actually works end-to-end across every automated path, correctly
exempts every human path, and the four previously-broken callers report the new outcome correctly.

---

## Phase 5: User Story 3 — Active suppression is visible, not just discoverable (Priority: P2)

**Goal**: A visible, accurate, auto-refreshing indicator on the incidents tab when a window is
active; gone when none is.

**Independent Test**: Per spec.md US3 — with an active window, view the incident list and see an
indicator naming what's covered; confirm it disappears once the window ends; confirm multiple
active windows are all represented.

- [x] T038 [US3] Confirm `GET /o/:slug/maintenance-windows/active` (built in Phase 2, T012)
  returns `{ windows: ActiveWindowSummary[] }` computed via `isWindowActiveAt` at response time —
  add a unit/module test asserting multiple concurrently-active windows are ALL returned (spec.md
  US3 AC3), not just one.
- [x] T039 [US3] Create `MaintenanceWindowBanner` component (co-located in
  `apps/web/src/pages/OrgDashboardPage.tsx` or a small new file imported there, matching
  `CoverageBanner`'s own in-file placement) — a `useQuery` on `GET .../active`, `enabled: tab ===
  'incidents'`, **`refetchInterval: 30_000`** (S4 fix), rendering `null` when `windows` is empty,
  else a banner listing each active window's name + scope. When `role.isAdmin`, add a link to
  `?tab=settings&section=maintenance-windows` (S7 fix, zero new backend surface).
- [x] T040 [US3] Mount `<MaintenanceWindowBanner slug={slug} />` inside `OrgDashboardPage.tsx`'s
  `tab === 'incidents'` block, directly above `incidentRows.map(...)` — the exact position
  `<CoverageBanner slug={slug} />` occupies one line above it (S5 fix — NOT alongside
  `metricsQuery`/the `overview` tab).
- [~] T041 [P] [US3] [Tests] Frontend test: banner renders when `/active` returns non-empty
  windows, renders nothing when empty, shows the admin link only when `role.isAdmin` is true.
  **Deferred, not silently skipped**: `MaintenanceWindowBanner` is defined inline in
  `OrgDashboardPage.tsx`, whose import graph pulls in `apps/web/src/api/client.ts`
  (`import.meta.env`) transitively through sibling settings panels (Billing/SecurityPanel/
  WorkflowSettings/…) regardless of `jest.mock('../api', …)` on the barrel — ts-jest fails to
  compile `import.meta` outside Vite. This is the exact reason NO test file exists for
  `OrgDashboardPage.tsx` or its other inline component, `CoverageBanner`, today (verified: no
  such spec exists in this codebase). Consistent with that established precedent rather than a
  gap unique to this feature; `MaintenanceWindowsConfig.tsx` (a standalone file, T019) carries the
  frontend test coverage for this feature instead.

**Checkpoint**: All three user stories independently functional; FR-009/FR-010/SC-004 satisfied.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [x] T042 [P] Update `libs/contracts/src/index.ts`'s comment block if needed and confirm no other
  consumer of `TriggerOutcome`/`TriggerResult` has an exhaustive `switch` that now fails to compile
  on the new `'suppressed'` member (search: `grep -rn "outcome ===" apps/core-api/src
  apps/web/src`).
- [x] T043 Run `pnpm nx affected -t lint typecheck test --base=origin/dev --head=HEAD` and fix
  everything red before declaring done — the exact CI command, not an approximation.
- [x] T044 Run the Testcontainers integration suite for the touched services
  (`pnpm nx run core-api:test:integration` or the repo's equivalent) at least once locally.
- [~] T045 Walk `quickstart.md` end-to-end against a local `pnpm nx serve core-api` + `pnpm dev:up`
  stack: create a window, confirm suppression, confirm the human exemption (§4/§4b), confirm the
  UI banner and admin page, confirm edit/delete preserves suppression history. **Done via the
  equivalent HTTP path instead of a live `pnpm dev:up` walkthrough**: the Testcontainers
  integration test (T037) exercises §1-§5 of quickstart.md verbatim (create, `/active`, a
  suppressed automated trigger, a non-matching one opening normally, a human manual trigger never
  suppressed, delete preserving history) against the real stack. The UI banner/admin-page click-
  through itself (§6) was not driven through a live browser session in this pass — the frontend
  code paths are covered by `MaintenanceWindowsConfig.test.tsx`'s first-render assertions instead,
  consistent with T041's note on why `OrgDashboardPage.tsx`'s own components have no live-browser
  test in this codebase today.
- [x] T046 [P] Re-read `spec.md`'s Success Criteria (SC-001..SC-005) against the finished
  implementation and confirm each is genuinely met, not just plausible.
- [x] T047 [Tests] FR-012 tenant isolation: extend the Testcontainers integration test (T037) or
  add a sibling covering two organizations — tenant A's window must never suppress tenant B's
  matching trigger, and tenant B must get a 404/empty result reading tenant A's windows or
  suppression history by id. RLS alone (T003) is necessary but not sufficient evidence; this task
  is the actual cross-tenant assertion `/speckit-analyze`'s coverage pass flagged as otherwise
  untested.

---

## Dependencies & Execution Order

- **Setup (Phase 1)** → **Foundational (Phase 2)**: strictly sequential, blocks everything else.
- **US1 (Phase 3)**, **US2 (Phase 4)**, **US3 (Phase 5)**: each depends only on Phase 2. US2's
  wiring (T020-T037) does NOT depend on US1's frontend (T016-T019) or US3's banner (T038-T041) —
  all three phases can proceed in parallel once Phase 2 is done, though US3's banner is more
  useful once US2 actually suppresses something to show.
- **Polish (Phase 6)**: depends on all three user-story phases being complete.
- Within Phase 4: T020-T026 (M1) → T027-T031 (M2) → T032-T034 (M3) have no cross-dependency on
  each other's CODE (they touch disjoint files) but T035-T037 (module wiring + the end-to-end
  integration test) depend on all of T020-T034 being done.

## Parallel Example: Phase 4 (User Story 2)

```
# M1, M2, M3 fixes touch disjoint files and can be worked in parallel:
Task: "T020-T026 — M1 fix: suppressible/humanInitiated threading (triggers.service.ts, vendor-status.service.ts, vendor-status-poll.job.ts)"
Task: "T027-T031 — M2 fix: four callers branching on 'suppressed' (triggers.service.ts's ingestAlertmanager, github.service.ts, pagerduty.service.ts, opsgenie-webhook.controller.ts)"
Task: "T032-T034 — M3 fix: SelfMonService wiring (selfmon.service.ts, selfmon.module.ts)"
```

## Implementation Strategy

### MVP First

1. Phase 1 (Setup) → Phase 2 (Foundational) — the CRUD surface and evaluator, independently
   demoable via `curl` even before any suppression is wired.
2. Phase 4 (US2) is the feature's actual payoff and where all three must-fix findings live — do
   not consider this feature done without it, even though spec.md numbers US1 as P1 "first."
3. Phase 3 (US1 frontend) and Phase 5 (US3 banner) can follow in either order.
4. Phase 6 (Polish) — the exact-CI-command verification gate — last, always.
