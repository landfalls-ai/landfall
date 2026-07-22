# Tasks: Live Canvas Data (005)

**Feature**: `005-live-canvas-data` | **Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

Organized by user story (P1 → P3). MVP = Phase 1 + 2 + US1. Tests included (Constitution VII: evals as
gates). `[P]` = parallelizable (different files, no incomplete-task dependency).

## Phase 1: Setup

- [x] T001 Confirm feature-002/003/004 build is green from `main` (`pnpm nx run dashboard-engine:test`,
      `pnpm nx run-many -t typecheck`) so the seam builds on a known-good base.
- [ ] T002 [P] Add the `agent.widget.*` lifecycle event type constants (requested/codegen/validated/
      signed/executed/rendered/refreshed/failed) to a shared place the diagnosis + dashboards modules
      import, in `apps/core-api/src/incidents/incident-events.ts` (kept forward-compatible via the
      existing `default` passthrough — not folded into core state).

## Phase 2: Foundational (blocking prerequisites)

- [x] T003 Add a real `TemplateCodeGenerator implements CodeGenerator` in
      `libs/dashboard-engine/src/codegen/template-generator.ts` — parameterized generalization of
      `stub-generator.ts honestModule`: given a `WidgetIntent` + resolved descriptor slots + transform,
      emit `GeneratedCode { name, wat }` whose `build_query` writes the descriptor and whose `transform`
      applies passthrough/clamp-negative/last-value/rate. Export from `src/index.ts`.
- [x] T004 Align the agent operation names to the engine ABI in `libs/diagnosis-agent/src/codegen.mjs`
      (`OP_FOR`: chart/stat/table → `getMetricData`, logView/timeline → `filterLogEvents`) so
      `buildWidgetSpec` requests operations the engine + CloudWatch plugin agree on.
- [x] T005 Add the request→engine mapper `apps/core-api/src/dashboards/widget-request.ts`:
      `mapWidgetRequest(spec, runScope) → { intent, scope, descriptor, type }`, resolving slot indices
      via `abi.ts resolveSource/Operation/Resource`, narrowing scope to the single source/op/resource,
      and rejecting out-of-scope resources.

## Phase 3: User Story 1 — Agent-requested widget renders REAL executed data (P1) 🎯 MVP

**Independent test**: canonical CloudFront-5xx scenario → agent requests one metric widget → the
widget's rendered values equal the plugin's executed result (not a placeholder), only after validate+
execute.

- [x] T006 [US1] Refactor `DashboardsEngine.buildWidget` in
      `apps/core-api/src/dashboards/dashboards.engine.ts` to accept an injected
      `{ intent, scope, generator }` (default kept for existing callers) instead of the hardcoded
      `honestModule` + hardcoded scope; use `TemplateCodeGenerator` for agent widgets.
- [x] T007 [US1] Wire the diagnosis `ports.widget` in `apps/core-api/src/diagnosis/diagnosis.service.ts`:
      on add_widget, call `mapWidgetRequest` → `engine.buildWidget` → emit lifecycle events
      (`requested`→`codegen`→`validated`→`signed`) with `moduleId`/`sha256`/actor `diagnosis-agent`/
      provenance; carry `moduleId` onto the `agent.widget.requested`/`validated` payload.
- [x] T008 [US1] On successful build, render once (`engine.renderWidget`) and emit
      `agent.widget.executed` (with provenance + a small `points` sample) then `agent.widget.rendered`;
      keep the serialized append queue ordering.
- [x] T009 [US1] Update the web `Widget` component in `apps/web/src/warroom/WarRoom.tsx` to fetch
      executed data from `GET /o/:slug/incidents/:incidentId/widgets/:widgetId/data` using the
      `moduleId`/`widgetId` from the event, render `shapeWidgetData` output per type, and show a
      `pending` state until executed. **DELETE the `SERIES` and `LOGS` constants.**
- [x] T010 [P] [US1] Unit test `libs/dashboard-engine/test/template-generator.spec.ts`: build→sign→
      execute→transform→validate the template output on `FAULT_WINDOW_5XX`; assert real series values
      (chart) and `{value}` (stat); assert adversarial fixtures (evil import / over-memory / missing
      export) still rejected via the same pipeline.
- [ ] T011 [US1] Extend `apps/core-api/test/integration/dashboard-photo-data.integration-spec.ts`:
      after the scenario seeds LocalStack, drive the agent-style widget build+render and assert the
      widget data equals the seeded series (real, not placeholder) and that `agent.widget.executed`
      lands on the timeline with provenance.

## Phase 4: User Story 2 — Failed widgets self-correct or fail honestly (P2)

**Independent test**: inject a non-rendering widget → self-debug retries to the bounded limit → failed
state with error, no fabricated values, room stays functional.

- [x] T012 [US2] In `buildWidget`, run `runSelfDebug` (reuse feature-003's bounded attempts) on the
      template output; on `gave-up` emit `agent.widget.failed` with `stage` + `error` and DO NOT emit
      `rendered`.
- [x] T013 [US2] Distinguish `no-data` (valid empty result for window) from `failed` in
      `DashboardsService.getWidgetData` / the endpoint response `status` field.
- [x] T014 [US2] Web `Widget`: render `failed` (error text) and `no-data` (labeled empty) states
      distinctly; never fall back to any placeholder series.
- [ ] T015 [P] [US2] Unit test: a missing-export intent self-debugs then, if still failing, yields a
      `failed` result carrying the error; a valid-but-empty window yields `no-data`; neither fabricates.

## Phase 5: User Story 3 — Canvas stays live (P3)

**Independent test**: with a rendered widget, advance the scenario → within one interval the widget's
values update through the same wall; two viewers with different permissions each see only permitted data.

- [x] T016 [US3] Web: per-widget 15s refresh timer (configurable) that re-fetches
      `GET widgets/:id/data`; guard overlapping refreshes with an in-flight flag + latest-wins request
      token (FR-014); show a subtle `refreshing` affordance.
- [ ] T017 [US3] Off-interval refresh: when a new timeline event changes the incident window or a
      widget's data source, trigger that widget's refresh; unrelated events (chat) do not.
- [ ] T018 [US3] Emit `agent.widget.refreshed` (with `changed` flag) on a refresh that updates values;
      ensure per-viewer enforcement holds (the endpoint re-runs the wall each call).
- [ ] T019 [P] [US3] Integration assertion: advancing the simulated series changes the endpoint's
      returned values on the next fetch; scope stays enforced (no widening on refresh).

## Phase 6: Polish & cross-cutting

- [x] T020 [P] Canvas projection: reconstruct current widget state purely from `agent.widget.*` events
      so a late joiner sees the same canvas (FR-009, SC-004) — verify in the web reducer.
- [x] T021 [P] Security regression: assert the scenario's injected "also query billing" line cannot
      cause an out-of-scope read or any write via the widget path (SC-007, INV-2) — reuse the engine
      adversarial spec + a mapper scope-rejection test.
- [ ] T022 Update `libs/diagnosis-agent` eval assertions (`src/eval/assertions.mjs`) to include that
      emitted widgets carry a `moduleId` + provenance (the live path), keeping the deterministic eval
      honest about real vs representative.
- [ ] T023 [P] Docs: note in `README.md` / the war-room section that the canvas is now genuinely live
      (executed data + refresh), and remove any "representative series" caveat.

## Dependencies & MVP

- **Setup (T001–T002)** → **Foundational (T003–T005)** → **US1 (T006–T011)** = the MVP (real executed
  data on the canvas). US2 and US3 build on US1 and are independently testable.
- Parallel: T010/T015/T019/T020/T021/T023 are `[P]` (distinct files). T004 is independent of T003/T005.
- Verify gate after each phase: `pnpm nx run-many -t typecheck` + `pnpm nx run dashboard-engine:test` +
  `pnpm nx run core-api:test:integration` (US1+ onward).
