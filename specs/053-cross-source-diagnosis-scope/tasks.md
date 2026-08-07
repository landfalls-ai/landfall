# Tasks: Diagnosis Scope & Query Routing Follow Configured Sources

**Input**: Design documents from `/specs/053-cross-source-diagnosis-scope/`
**Prerequisites**: plan.md (required), spec.md (required for user stories), research.md, data-model.md

**Tests**: Included — the story's own acceptance criteria are explicitly test-shaped
("asserted by mocking `signals.invoke` and checking the source argument, not just the
return shape"), so test tasks are not optional here.

**Organization**: Tasks are grouped by user story (spec.md) to enable independent
implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)
- Exact file paths are included in every task description

## Path Conventions

Existing monorepo layout — no new project. `libs/diagnosis-agent/` (pure ESM core,
`node --test`) and `apps/core-api/src/diagnosis/` + `apps/core-api/test/integration/`
(NestJS, Jest/Testcontainers).

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Confirm the starting state before any change — this feature adds no new
dependency, no new project, no migration.

- [ ] T001 Confirm branch `053-cross-source-diagnosis-scope` is current with `main` and record a green baseline: `pnpm nx run-many -t typecheck` and `node --test libs/diagnosis-agent/test/guards.test.mjs libs/diagnosis-agent/test/tools.test.mjs` (no file changes — verification only)

**Checkpoint**: Baseline green, ready for foundational changes.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Infrastructure both User Story 1 and User Story 2 build on. Small by
design — this feature is a targeted fix to two already-decoupled code paths
(`ctx.scope` construction and the `query` port), not a new subsystem.

**⚠️ CRITICAL**: T003 (the scope-builder) is required before any US1 task; T002 (the
`LIVE_RESOURCES` `source` field) is required before any US2 task. Both can be done in
parallel with each other (different concerns, same file, but non-overlapping edits).

- [ ] T002 [P] In `apps/core-api/src/diagnosis/live-data.ts`, add an explicit `source: string` field to the `LiveRead` interface and to every entry in `LIVE_RESOURCES` (all six existing entries set to `'cloudwatch'`) — no behavior change; prerequisite for T009 (US2)
- [ ] T003 [P] In `apps/core-api/src/diagnosis/live-data.ts`, add `export async function buildLiveScope(signals: SignalsService, tenant: TenantContext): Promise<{ sources: string[]; operations: string[] }>` that calls `signals.listPlugins(tenant.tenantId)`, unions each returned plugin's `source` and its `operations[].operation` names, and additionally includes the canonical CloudFront-5xx `sources: ['cloudwatch']` / `operations: ['getMetricStatistics', 'filterLogEvents']` defaults whenever `'cloudwatch'` is among the configured sources (research.md R2, spec FR-001–FR-003) — prerequisite for T006 (US1)

**Checkpoint**: Foundation ready — US1 and US2 implementation can now proceed.

---

## Phase 3: User Story 1 - A configured source becomes part of the investigation (Priority: P1) 🎯 MVP

**Goal**: A live diagnosis run's permitted scope is derived from the organization's
actually-configured signal-source connections instead of a fixed CloudWatch-only
constant.

**Independent Test**: Start a live-mode run for an org with only Datadog configured
and assert `ctx.scope.sources` includes `datadog` and excludes `cloudwatch`; start
another for an org with neither configured and assert it includes neither.

### Tests for User Story 1 ⚠️

> Write these first; confirm they fail before T006/T007 land.

- [ ] T004 [P] [US1] Extend `libs/diagnosis-agent/test/guards.test.mjs` with a case using a multi-source `ctx.scope` (`sources: ['cloudwatch', 'datadog']`, unioned `operations`) proving `inScope`/`canDiscover`/`isScopedResource` behave identically to the existing single-source cases — no change to guard logic, only to the scope fixture used in the test (spec FR-007)
- [ ] T005 [P] [US1] Create `apps/core-api/src/diagnosis/live-data.spec.ts` with unit tests for `buildLiveScope` (mocking `SignalsService.listPlugins`): (a) Datadog-only org → `sources` includes `'datadog'`, excludes `'cloudwatch'`; (b) org with neither configured → `sources` is empty; (c) org with both configured → both present simultaneously; (d) AWS-only org → the canonical CloudFront-5xx `sources`/`operations` defaults are present; (e) with Datadog in scope, calling the existing `discover` port with `source: 'datadog'` (mocking `SignalsService.invoke`) returns Datadog's raw response verbatim — the discovery plumbing itself needs no production code change (research.md R1), but this is an explicit US2 acceptance scenario and had no test coverage until this task (spec US2 acceptance scenario 2, FR-005)

### Implementation for User Story 1

- [ ] T006 [US1] In `apps/core-api/src/diagnosis/diagnosis.service.ts`, change the live branch of the `ctx` construction (around line 100-112) so `ctx.scope = live ? await buildLiveScope(this.signals, { tenantId, actorId: AGENT_ACTOR }) : SCENARIO.ctx.scope` — the fixture/non-live branch is untouched (research.md R1; depends on T003)
- [ ] T007 [US1] Add a structural test (new file `apps/core-api/test/structural/diagnosis-scope.spec.ts`, or a case appended to `live-data.spec.ts`) asserting `buildLiveScope`'s implementation contains no literal per-source string other than the `'cloudwatch'` bootstrap default — i.e. the reachable-source set is derived from `SignalsService.listPlugins`/`PluginRegistry` output, not restated as a second hand list (spec SC-004)

**Checkpoint**: A live run's scope now reflects configured connections. Discovery
(`ports.discover`, already source-generic per `live-data.ts`) is reachable for any
in-scope source with **zero further change** — this alone unlocks `discover_metrics`/
`discover_log_groups` against Datadog. Independently testable and demoable now.

---

## Phase 4: User Story 2 - A query for a configured source actually reaches that source (Priority: P1)

**Goal**: `query_metric`'s underlying `query` port stops silently forcing every read
onto CloudWatch and actually invokes the source the caller specified, when that
source is in scope.

**Independent Test**: With Datadog in scope (per US1), issue a query for a Datadog
resource and assert — via a mocked `signals.invoke`, checking the call arguments, not
just the response shape — that Datadog was invoked, not CloudWatch.

### Tests for User Story 2 ⚠️

- [ ] T008 [P] [US2] Add cases to `apps/core-api/src/diagnosis/live-data.spec.ts` (mocking `SignalsService.invoke`/`listPlugins`): (a) a query for a `LIVE_RESOURCES` key (e.g. `cloudfront/5xxErrorRate`) with **no** `source` field on the input (the exact shape `chat-reaction.service.ts`/`verification.service.ts` pass) still invokes `signals.invoke('cloudwatch', ...)`; (b) a query for a Datadog resource key not present in `LIVE_RESOURCES`, with `source: 'datadog'`, invokes `signals.invoke('datadog', operation, params, ...)` — assert the `source` argument the mock received, matching story acceptance criterion 3; (c) a query for a source `listPlugins` does not return is denied with the existing `not-configured` error shape and `signals.invoke` is never called; (d) a query naming a resource that does not exist for the generic (non-`LIVE_RESOURCES`) source returns a graceful `{ error }` (via the registry's existing partial/error degradation) rather than throwing (spec edge case: "resource exists for one configured source but not another")

### Implementation for User Story 2

- [ ] T009 [US2] In `apps/core-api/src/diagnosis/live-data.ts`, update the `query` port: if `LIVE_RESOURCES[i.resource]` exists, resolve using its own recorded `source` (T002) exactly as today (ignore/validate `i.source` against it, preserving the two existing no-`source` callers unchanged — research.md R3); otherwise, if `offers(i.source)` is true, call `signals.invoke(i.source, i.operation, i.params, tenant, incidentId)` directly using the `operation`/`params`/`resource` the caller supplied (no second per-source resource map); otherwise return the existing `{ error: 'not-configured: ...' }` shape (depends on T002)
- [ ] T010 [US2] Run `apps/core-api/test/integration/dashboard-live-demo.integration-spec.ts` unmodified and confirm it still passes — the regression oracle for spec FR-011/SC-003 (verification only, no file change)

**Checkpoint**: Discovery and query both reach a configured non-CloudWatch source now.
US1 + US2 together deliver the story's full payoff: a configured integration changes
what the investigator's canvas can show.

---

## Phase 5: User Story 3 - The next connected provider inherits this for free (Priority: P2)

**Goal**: Prove the mechanism built in US1/US2 is genuinely source-agnostic, not a
second CloudWatch-shaped special case for Datadog.

**Independent Test**: Register a test-only `SourcePlugin`, configure it for a test
tenant, and confirm the diagnosis agent can discover and query it with zero
diagnosis-agent source changes beyond what US1/US2 already delivered.

### Tests for User Story 3 ⚠️

- [ ] T011 [P] [US3] Add a test-only fake `SourcePlugin` (e.g. `apps/core-api/src/signals/test-fixtures/fake-plugin.ts`, following the shape of `libs/signals/src/plugins/datadog/datadog.plugin.ts`) and a test in `apps/core-api/src/diagnosis/live-data.spec.ts` proving: once registered in a `PluginRegistry` and returned by a mocked `listPlugins` for a test tenant, `buildLiveScope` includes it and the generic `query`/`discover` routes reach it — with no diagnosis-agent production code touched beyond T003/T006/T009 (spec SC-004, US3 acceptance scenario 1)

### Implementation for User Story 3

- [ ] T012 [US3] Review the T007 structural test and, if needed, strengthen its assertion so it explicitly covers "a plugin registered after this feature ships is reachable with no further diagnosis-agent code change" (primarily a verification/wording task against `apps/core-api/test/structural/diagnosis-scope.spec.ts` from T007; only edit if T007's assertion doesn't already generalize)

**Checkpoint**: All three user stories independently functional. The mechanism is
proven generic, not just proven for Datadog.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Final invariants and full-suite verification across all three stories.

- [ ] T013 [P] Add or confirm a case in `libs/diagnosis-agent/test/tools.test.mjs` asserting the tool set (`TOOL_NAMES`) stays read/propose-only — no write tool added or enabled (spec FR-010)
- [ ] T014 Run `pnpm nx run-many -t typecheck` and `pnpm nx run-many -t test` for the `diagnosis-agent` and `core-api` projects and confirm all green, including T004/T005/T007/T008/T011/T013 and the unmodified T010 integration spec
- [ ] T015 Execute `specs/053-cross-source-diagnosis-scope/quickstart.md` end-to-end against a local `dev:up` environment with a Datadog connection configured, and record the results (manual verification, no file change)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. T002 and T003 touch the same file
  (`live-data.ts`) in non-overlapping ways (a new field vs. a new function) — safe to
  do in either order but not truly parallel-safe as *separate PRs*; safe as
  sequential edits in one PR.
- **User Story 1 (Phase 3)**: Depends on T003. Independently testable and shippable
  once done (unlocks discovery for any configured source with zero further change).
- **User Story 2 (Phase 4)**: Depends on T002, and on US1 being in place for its
  "Datadog in scope" precondition (spec explicitly frames US2's independent test as
  building on US1's outcome) — implement after US1.
- **User Story 3 (Phase 5)**: Depends on US1 (T006) + US2 (T009) existing; it is a
  proof of their genericity, not new production logic.
- **Polish (Phase 6)**: Depends on all desired stories being complete.

### Within Each User Story

- Tests are written first and must fail before the corresponding implementation task.
- T004/T005 (US1 tests) before T006/T007 (US1 implementation).
- T008 (US2 tests) before T009 (US2 implementation); T010 runs after T009.
- T011 (US3 test) before T012 (US3 verification/hardening).

### Parallel Opportunities

- T002 and T003 can be authored in parallel by two people working the same file
  (merge carefully) or done sequentially by one.
- T004 and T005 (different files) run in parallel.
- T008 and T011 target the same file (`live-data.spec.ts`) as T005 — treat as
  sequential additions to one growing spec file, not literal concurrent edits.
- T013 is independent of everything in Phases 3-5 and can run anytime after Phase 1.

---

## Parallel Example: User Story 1

```bash
# Once T003 (buildLiveScope) exists, these two test tasks are independent files:
Task: "Extend libs/diagnosis-agent/test/guards.test.mjs with a multi-source ctx.scope case"
Task: "Create apps/core-api/src/diagnosis/live-data.spec.ts with buildLiveScope unit tests"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (Setup) + Phase 2 (Foundational).
2. Complete Phase 3 (US1) — a configured source is now part of the run's scope, and
   discovery against it already works (the existing generic `ports.discover`).
3. **STOP and VALIDATE**: confirm T004/T005/T007 pass, `dashboard-live-demo` still
   passes unmodified.
4. This alone is a real, demoable improvement: an admin can now see the investigator
   discover Datadog metrics/log groups it could not see before.

### Incremental Delivery

1. Setup + Foundational → US1 (discovery unlocked) → US2 (query/read unlocked, the
   full payoff) → US3 (proof of genericity, protects the next provider) → Polish.
2. Each story is independently testable and does not regress the prior one.

### Single-Implementer Strategy

Given the small surface (two files touched: `live-data.ts` and
`diagnosis.service.ts`, plus test files), this feature is well suited to one
implementer working Phases 1→6 in order rather than splitting across people —
recorded here since the "Parallel Team Strategy" section of the template does not
add value for a change this contained.

---

## Notes

- [P] tasks touch different files with no completed-task dependency between them.
- [Story] labels map every Phase 3+ task to spec.md's US1/US2/US3 for traceability.
- No test task exists in isolation from a spec.md acceptance scenario — see the task
  descriptions above for the exact scenario each covers.
- No schema/migration task exists — this feature has none.
- Commit after each task or logical group, consistent with the repo's git-extension
  auto-commit hooks.
