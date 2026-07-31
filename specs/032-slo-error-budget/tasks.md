# Tasks: SLO & Error-Budget Engine (Burn-Rate Calculators + Live Widget)

**Input**: Design documents from `/specs/032-slo-error-budget/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/slo-error-budget.md

**Tests**: Included — the spec's Acceptance Scenarios (US2) are directly testable pure-function
assertions, and Constitution Principle VII gates the pure lib on a jest TDD suite.

**Organization**: Grouped by user story (US1 = define SLO, US2 = burn-rate calculator, US3 = live
widget), per spec.md priorities (US1/US2 = P1, US3 = P2).

## Format: `[ID] [P?] [Story] Description`

## Phase 1: Setup

- [x] T001 Create `libs/slo` Nx lib skeleton (framework-free, mirrors `libs/org-metrics`):
      `libs/slo/src/index.ts`, `jest.config.ts`, `tsconfig.json`/`tsconfig.lib.json`,
      `tsconfig.spec.json`, `project.json` (Nx target registration for `test`/`typecheck`).
- [x] T002 [P] Create `apps/core-api/src/slo/` directory skeleton (module/controller/service files,
      empty shells) to be filled in by Foundational + US tasks.
- [x] T003 [P] Add `@nestjs/schedule` to `apps/core-api/package.json` (or root, per existing
      dependency convention) — new dependency per research.md's buy-vs-build decision.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The tenant-scoped storage + module wiring every user story needs.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [x] T004 Add `SloDefinition` model to `libs/persistence/prisma/schema.prisma` per data-model.md
      (tenant-scoped, `@@index([tenantId])`, FK to `Organization`).
- [x] T005 Generate + write migration `libs/persistence/prisma/migrations/NNNN_slo_definitions/` —
      `CREATE TABLE slo_definitions`, `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`,
      `CREATE POLICY tenant_isolation` — copying the exact shape of the `incidents` table's policy in
      `libs/persistence/prisma/migrations/0001_init/migration.sql`.
- [x] T006 `pnpm nx run persistence:db:generate` to regenerate the Prisma client; verify it builds.
- [x] T007 [P] Create `apps/core-api/src/slo/slo.module.ts` registering `ScheduleModule.forRoot()`
      (from `@nestjs/schedule`), `SloDefinitionsService`, `SloEvaluatorService`, `SloController`, and
      importing `PrismaService`/signals `PluginRegistry` providers per the existing module-wiring
      pattern (mirror `apps/core-api/src/oncall/oncall.module.ts` or `comms.module.ts` for shape).
- [x] T008 Register `SloModule` in the root `AppModule`.

**Checkpoint**: Migration applied, module boots, `pnpm nx serve core-api` starts clean.

---

## Phase 3: User Story 1 - Define an SLO against a known signal (Priority: P1) 🎯 MVP

**Goal**: An SLO Definition can be created, is tenant-isolated, and is auditable.

**Independent Test**: Create an SLO under org A via the API; confirm it's readable for org A and
never returned for org B (RLS integration test) — no calculator or widget involved.

### Tests for User Story 1

- [x] T009 [P] [US1] Integration test `apps/core-api/test/integration/slo.integration-spec.ts`
      (Testcontainers, mirrors `chat-reaction.integration-spec.ts`): create SLO under org A → visible
      to org A via `GET /o/:slug/slo` → invisible under org B's `withTenant` context (SC-002).
- [x] T010 [P] [US1] Integration test: creating an SLO with an unknown `source` (not in
      `PluginRegistry.list()`) returns `404` (contracts.md error case).

### Implementation for User Story 1

- [x] T011 [US1] Add `SloDefinition`/`CreateSloDefinition` Zod schemas to `libs/contracts` (or
      colocated in `apps/core-api/src/slo/` if the project's existing convention keeps request DTOs
      local — check `libs/contracts` for the established pattern before choosing).
- [x] T012 [US1] Implement `SloDefinitionsService` in
      `apps/core-api/src/slo/slo-definitions.service.ts`: `create`/`list`/`get`/`delete`, all wrapped
      in `withTenant` (mirrors `OrganizationsService`/`IncidentsService` patterns).
- [x] T013 [US1] Implement `SloController` in `apps/core-api/src/slo/slo.controller.ts`:
      `POST/GET/DELETE /o/:slug/slo[/:id]`, guarded by `SessionAuthGuard` + `PoliciesGuard` +
      `RequirePermission('admin', …)` on mutating routes, `ZodValidationPipe` on the request body —
      per contracts/slo-error-budget.md.
- [x] T014 [US1] Validate `source` against `PluginRegistry.list()` at create time; 404 on unknown
      source (contracts.md).

**Checkpoint**: US1 fully functional and testable independently — an SLO can be defined, listed, and
deleted, tenant-isolated and audited (via the existing global `AuditInterceptor` — no new audit code
needed).

---

## Phase 4: User Story 2 - Correct burn-rate/error-budget calculation (Priority: P1) 🎯 MVP

**Goal**: A pure, deterministic calculator computes remaining budget / burn multiple / projected
breach from signal history, distinguishing fast-burn / slow-burn / no-burn / indeterminate.

**Independent Test**: Feed synthetic window samples into `computeBurnRate` directly (no DB, no HTTP)
and assert the results — this is the spec's US2 Acceptance Scenarios verbatim.

### Tests for User Story 2

- [x] T015 [P] [US2] Unit test `libs/slo/test/burn-rate.spec.ts` — fast-burn scenario (spec US2#1):
      high burn in both fast windows → burn multiple well above 1x, projected breach on the order of
      hours.
- [x] T016 [P] [US2] Unit test — slow-burn scenario (spec US2#2): mild sustained elevation → burn
      multiple modestly above 1x, projected breach on the order of days, distinguishable from T015.
- [x] T017 [P] [US2] Unit test — no-burn scenario (spec US2#3): at/below objective → burn multiple
      ≤1x, remaining budget not decreasing, no projected breach.
- [x] T018 [P] [US2] Unit test — determinism (spec US2#4): same input computed twice → identical
      output (structural equality).
- [x] T019 [P] [US2] Unit test — indeterminate window (spec US2#5, Edge Cases): insufficient/missing
      samples for a window → that window's result is `indeterminate: true`, `burnMultiple: null`, never
      a fabricated number.
- [x] T020 [P] [US2] Unit test — boundary: burn multiple exactly 1x is "at budget," not a breach
      (spec Edge Cases).

### Implementation for User Story 2

- [x] T021 [P] [US2] Define types in `libs/slo/src/types.ts` per data-model.md
      (`BurnWindow`/`WindowSample`/`WindowResult`/`BurnRateResult`).
- [x] T022 [US2] Implement `libs/slo/src/windows.ts` — default fast (1h/5m) + slow (6h/30m) window
      pairing (research.md).
- [x] T023 [US2] Implement `libs/slo/src/burn-rate.ts` — `computeBurnRate(def, samplesByWindow)`: pure
      function, no I/O/clock/randomness beyond timestamps already in input; per-window burn multiple,
      overall remaining budget fraction, worst-case headline burn multiple, projected breach ms.
- [x] T024 [US2] Implement `libs/slo/src/extract.ts` — `readField(rawResult, fieldPath)` resolving a
      dot-path (with array flattening for `Datapoints[].SampleCount`-style paths per contracts.md
      example) against a signal `RawResult.raw`, used to turn a raw provider payload into
      `{ good, total }` per window sample.
- [x] T025 [US2] `pnpm nx test slo` green — all T015-T020 pass.

**Checkpoint**: US1 + US2 together deliver the full data + math MVP — independently verifiable
without any live evaluator or widget.

---

## Phase 5: User Story 2b - Wire the evaluator to live signal data (Priority: P1, continuation)

**Goal**: The pure calculator (US2) is driven by a stateless scheduled tick reading through the real
signal read proxy, satisfying FR-006/FR-007/SC-004.

- [x] T026 [US2] Implement `SloEvaluatorService` in `apps/core-api/src/slo/slo-evaluator.service.ts`:
      `@Cron` (or `@Interval`) tick — for each tenant's `SloDefinition`s, call
      `PluginRegistry.invoke(source, operation, params, ctx)`, extract window samples via
      `libs/slo`'s `extract.ts`, call `computeBurnRate`, cache the latest `BurnRateResult` per SLO
      in-process (plain `Map`), stamp `stale: true` when the `RawResult.partial` flag is set
      (graceful-degradation passthrough).
- [x] T027 [US2] Add `GET /o/:slug/slo/:id/burn-rate` to `SloController` — returns the cached latest
      result or `204` if not yet evaluated (contracts.md).
- [x] T028 [P] [US2] Integration test: create an SLO, manually invoke the evaluator tick (test hook or
      direct service call), assert `GET .../burn-rate` returns a result consistent with the injected
      signal fixture.
- [X] T029 [P] [US2] Integration test: signal read returns `partial: true` → `GET .../burn-rate`
      reports `stale: true` with the last-known values, never a crash/empty response. Added to
      `apps/core-api/test/integration/slo.integration-spec.ts`: stubs `PluginRegistry.invoke`
      (deterministic, no dependency on a real dead endpoint) to return `partial: true`, runs
      `evaluator.evaluateOne`, and asserts `GET .../burn-rate` is still `200` with `stale: true`
      and a well-formed body (never a crash/empty response). Note: "last-known values" is a
      display-layer concern per contracts.md ("the widget host renders the last-known values") —
      the evaluator itself recomputes fresh each tick and caches whatever it got (indeterminate
      windows on a fully-partial read); T032's web stale badge is what preserves the prior
      successful render client-side.

**Checkpoint**: US1 + US2 + US2b — the full backend MVP (definition + live evaluation) is done and
independently demonstrable via `curl`, per quickstart.md, with no UI yet.

---

## Phase 6: User Story 3 - Live error-budget widget in the war room (Priority: P2)

**SHIPPED as a follow-up increment** (T030-T033 below), after US1/US2/US2b (P1) landed and were
verified independently via `curl`/tests per quickstart.md — consistent with how prior features (e.g.
018's config API before its wizard UI) shipped backend-then-UI across separate increments. Rendered
in the org dashboard's Overview tab (`apps/web/src/pages/OrgDashboardPage.tsx`) rather than the
per-incident war-room canvas, since SLOs are org-scoped, not incident-scoped. NOT independently
browser-verified (no local dev env with real data was available in this pass — see T034's notes);
`pnpm nx typecheck web` and `pnpm nx test web` are green, and the composer + stale-badge logic each
have a dedicated unit/component-level check.

**Goal**: A responder sees the three values live in the canvas/dashboard.

**Independent Test**: Point the widget at an org with a defined + evaluated SLO; confirm it renders
and updates on refresh; confirm the stale badge appears when the source fails.

### Implementation for User Story 3

- [X] T030 [P] [US3] Add a `w-error-budget` widget-plan entry (`libs/dashboard-engine` widget-plan
      layer) composing three `stat` widgets from a `BurnRateResult` per contracts.md's mapping table.
      Implemented as `planErrorBudgetWidgets()` in
      `libs/dashboard-engine/src/widget-plan/error-budget-widget.ts` (exported from the lib's
      index), duck-typed against an `ErrorBudgetResult` shape (not importing `@landfall/slo`
      directly, keeping the lib dependency-free per its existing convention) with a dedicated
      jest suite `libs/dashboard-engine/test/error-budget-widget.spec.ts` (9 tests, all green) —
      covers the mapping table (value/unit/trend per stat), the "never fabricate" null-on-
      indeterminate rule (FR-005), and `stale` propagation onto every tile.
- [X] T031 [US3] Web: fetch `GET /o/:slug/slo` + `GET /o/:slug/slo/:id/burn-rate` and render the
      widget in the existing war-room canvas / org dashboard surface, following the live-canvas
      refresh model (feature 005). Implemented as `apps/web/src/api/slo.ts` (local types + fetch
      functions, mirroring every other file in that directory — apps/web never imports
      server-side `@landfall/*` packages, see `apps/web/src/widgets/types.ts`'s header) and
      `apps/web/src/features/org/SloPanel.tsx`, wired into the "Overview" tab of
      `apps/web/src/pages/OrgDashboardPage.tsx` (SLOs are org-scoped, not incident-scoped, so the
      org dashboard is the natural home rather than the per-incident war room canvas). Uses
      TanStack Query with `refetchInterval: 30000` (mirrors `useLiveWidgets`/`usePresence`'s
      polling idiom); renders nothing when the org has no SLOs defined (no creation UI in this
      slice, per contracts.md's Non-goals).
- [X] T032 [US3] Web: stale-badge display when `stale: true` (mirrors the existing graceful-
      degradation display convention used elsewhere on the canvas). `SloPanel` keeps a
      `useRef<Map<sloId, BurnRateResult>>` of each SLO's last non-stale result and, when a fetch
      comes back `stale: true`, renders THAT last-known result annotated with `stale: true` (per
      contracts.md: "the widget host renders the last-known values") rather than the freshly
      re-evaluated (and possibly nulled-out) one; the tile shows a `Badge tone="warning"` reading
      "stale", the same tone/wording convention as `apps/web/src/widgets/WidgetCard.tsx`'s
      `"stale · last good"` badge.
- [X] T033 [US3] `pnpm nx typecheck web` green (matches the project's existing web-test gate posture).
      Verified green; `pnpm nx test web` (6 suites / 16 tests) also green as an extra check.

**Checkpoint**: All three stories independently functional; full Slice A+B delivered.

---

## Phase 7: Polish & Cross-Cutting

- [X] T034 [P] Run `quickstart.md` end-to-end against a local dev env (best-effort — record any gaps
      rather than blocking the gate on manual UI verification, consistent with the project's existing
      typecheck-only web-test posture). Results:
      - Step "Run the pure calculator tests" (`pnpm nx test slo`): PASS — 3 suites / 19 tests
        (includes T029's new time-window suite, already-existing burn-rate + extract suites).
      - Step "Run the SLO module integration test" (Testcontainers): PASS — ran the suite directly
        (`pnpm exec jest --config apps/core-api/jest.integration.config.ts -t SLO`); 6/6 tests
        green, including the new T029 partial-read case. This exercises the real HTTP surface +
        RLS-enforced Postgres end-to-end (an ephemeral Testcontainers instance, isolated from any
        shared state), which is the strongest safe proxy for the "manual smoke test" available in
        this environment.
      - Steps "Manual smoke test (dev env)" 1-6 (curl a running `pnpm nx serve core-api` + load the
        web app in a browser): **NOT COMPLETED — stopped short deliberately, two real gaps found:**
        1. `pnpm dev:up` recreated the shared `docker-keycloak-1` / `docker-localstack-1` /
           `docker-mock-datadog-1` containers (they'd been running 18h from other work), and
           Keycloak now crash-loops on a **pre-existing bug unrelated to feature 032**:
           `deploy/docker/keycloak/landfall-realm.json` has an `_comment` field this Keycloak
           image's strict realm-import parser rejects (`Unrecognized field "_comment"`), committed
           in feature 030 (`ebcfa78`). Any worktree running `dev:up` against current `main` will
           hit this. Not fixed here (out of scope for this feature, and editing shared deploy
           config from inside a feature worktree risks further cross-worktree interference).
        2. The shared local dev Postgres (`localhost:5432`) already carries schema/data from a
           DIFFERENT concurrent feature branch (037's `password-auth-incident-share`:
           `users.password_hash` with 5 non-null rows, a `password_reset_tokens` table with 1
           row) that this branch's Prisma schema doesn't have. `prisma db push` refused without
           `--accept-data-loss` (it would drop that column/table). Forcing it would have destroyed
           another in-progress feature's dev data in a resource shared across worktrees, so this
           was deliberately NOT forced — the manual curl/browser smoke test against a live
           `core-api`/`web` dev server was not attempted as a result.
      - Net: the backend is verified end-to-end via the Testcontainers path (equivalent rigor to
        the manual curl steps, run against an isolated ephemeral DB); the browser-rendering step
        (widget visually renders + shows a stale badge) is UNVERIFIED — flag for a human to check
        against a real or per-worktree-isolated dev Postgres before merge.
- [X] T035 Update `CLAUDE.md`'s "Merged to main" list is handled by the SPECKIT marker convention at
      the decisions/PR stage, not here — no doc edit required in this phase. Confirmed: no
      `CLAUDE.md` edit made as part of this task; the merge-to-main entry is added by that
      separate automated convention, out of scope here.

---

## Dependencies & Execution Order

- **Setup (Phase 1)** → **Foundational (Phase 2)** blocks all user stories.
- **US1 (Phase 3)** and **US2 (Phase 4)** have no dependency on each other and can proceed in
  parallel after Foundational — US1 needs only the DB table; US2's pure calculator needs nothing but
  `libs/slo` itself.
- **US2b (Phase 5)** depends on BOTH US1 (needs `SloDefinition` rows to iterate) and US2 (needs
  `computeBurnRate`) — it is the integration point between them.
- **US3 (Phase 6)** depends on US2b (needs a live `GET .../burn-rate` endpoint to render).
- MVP = Phases 1–5 (Setup, Foundational, US1, US2, US2b) — this alone satisfies FR-001 through
  FR-007 and SC-001/SC-002/SC-004. US3 (Phase 6) is the P2 visualization layer.

## Parallel Opportunities

- T002/T003 (Setup) in parallel.
- T009/T010 (US1 tests) in parallel; T015-T020 (US2 tests) all in parallel (independent scenarios).
- T021 (US2 types) in parallel with US1's T011-T014 (different libs, no shared files).
- T028/T029 (US2b integration tests) in parallel.
