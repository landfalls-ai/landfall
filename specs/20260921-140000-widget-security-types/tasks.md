# Tasks: audit-trail and topology widget types

**Input**: `specs/20260921-140000-widget-security-types/` (spec, plan, research R1–R8 including the
senior design review's five must-fix findings, data-model)
**Tests**: included (constitution VII).

Every task marked **[silent]** guards a switch or map that the compiler does not check. Research R7
lists them; a missing arm ships a working build with wrong behaviour.

## Phase 1: The catalog

- [x] T001 `libs/widget-catalog/src/types.ts`: `EventOutcome`, `ACTOR_KINDS` (named, open),
  `AuditActor`, `AuditEvent`, `EventsData`, `GraphTrust`, `GraphNode`, `GraphEdge`, `GraphData`,
  `WidgetEntityRef` per data-model §1–§3. Do **not** add to `WIDGET_TYPES` yet (T007).
- [x] T002 `libs/widget-catalog/src/validate.ts`: `validateEvents`, `validateGraph`, closed, with
  `MAX_AUDIT_EVENTS=500`, `MAX_GRAPH_NODES=120`, `MAX_GRAPH_EDGES=400` added to `WIDGET_LIMITS`.
  Graph: every edge endpoint must name a node in `nodes` (a dangling edge is an error); at most one
  `focus`, which must name a node; entity kind and id bounded exactly as `EntityRefSchema` bounds
  them. `validate.spec.ts`: one case per rule, plus a dangling edge, plus an over-cap payload.
- [x] T003 [P] `libs/widget-catalog/src/plugin.ts`: widen `CodegenOp` with `'lookupEvents'`, **and
  widen the `@typedef` string inside `renderWidgetTypeTableModule` in the same edit** (R1a); add
  `built?: 'platform'` to `WidgetCatalogOptions`.
- [x] T004 [P] `libs/widget-catalog/src/types/events.ts`: the plugin. `op: 'lookupEvents'`,
  `options: { window: true, queryBacked: true, dataOnly: true }`.
- [x] T005 [P] `libs/widget-catalog/src/types/graph.ts`: the plugin. `op: null`,
  `options: { window: false, queryBacked: false, dataOnly: true, built: 'platform' }`.
- [x] T006 `libs/widget-catalog/src/types/index.ts`: register both in `BUILTIN_WIDGET_TYPES` in the
  order `WIDGET_TYPES` will list them, or `widgetTypeSelfCheck` fails.
- [x] T007 `libs/widget-catalog/src/types.ts`: append `'events'`, `'graph'` to `WIDGET_TYPES`. This
  is the task that makes every exhaustive record fail; do it after T001–T006.
- [x] T008 `libs/widget-catalog/test/entity-compat.spec.ts` (NEW): assert `WidgetEntityRef` and
  `@landfall/contracts`'s `EntityRef` stay assignable, and that the kind pattern and bounds match.
- [x] T009 Regenerate both snapshots and commit them:
  `node libs/widget-catalog/scripts/generate-widget-type-table.mjs`, and the `widget-catalog.json`
  one-liner recorded verbatim at `libs/widget-catalog/test/docs-snapshot.spec.ts:5`. `drift.spec.ts`
  and `docs-snapshot.spec.ts` must pass.
- [x] T010 `libs/diagnosis-agent/src/system-prompt.mjs`: name `"events"` (query-backed, so
  `drift.spec.ts:33` requires it) and describe when to choose it. **[silent]**
  `libs/diagnosis-agent/src/tools.mjs:309`: the prose type list inside `add_widget`'s description is
  NOT covered by any test; update it by hand for both types.

## Phase 2: Renderers and the entity contract

- [x] T011 `libs/warroom-ui/src/widgets/viz/graphLayout.ts` (NEW): pure
  `layoutGraph(nodes, edges, focus, width, height)` per data-model §2. Signed BFS from the focus,
  **first-reached wins with node-id ordering at every level so a cycle is deterministic and input
  order never matters**, two barycentre passes tie-broken by id, fixed pass count, render cap
  `GRAPH_RENDER_NODES = 24` by rank distance then degree then id. `graphLayout.test.ts`: ranking,
  a cycle, shuffled input arrays producing an identical result, the cap and its `omitted` count.
- [x] T012 [P] `libs/warroom-ui/src/widgets/bodies.tsx`: `EventsBody`. Rows of actor, action,
  target, outcome, time; failed and denied toned; group-by-actor via a pure exported function; an
  actor appearing exactly once marked as appearing once **in this window**, worded as that.
  `EventsBody.test.tsx`.
- [x] T013 [P] `libs/warroom-ui/src/widgets/bodies.tsx`: `GraphBody`, hand-written SVG over
  `layoutGraph`. Nodes are entity chips; an inferred edge is visibly distinct from a confirmed one
  and the legend says what the distinction means; `omitted` is stated with a link to the full map.
  `GraphBody.test.tsx` (string-rendered, so it also proves the layout needs no measurement).
- [x] T014 `libs/warroom-ui/src/widgets/registry.ts`: register both renderers; `WidgetBodyProps`
  gains `onEntityHover?` and `slug?`. Flex basis: graph wide, events default.
- [x] T015 `libs/warroom-ui/src/widgets/WidgetCard.tsx` + `warroom/CanvasPanel.tsx`: thread
  `onEntityHover` and `slug` into the body; a card declares the **set** of entities it holds; the
  dim rule becomes "this card contains the highlighted entity" rather than "this card's one entity
  equals it" (R7a). `CanvasPanel.entity.test.tsx`: a graph card containing the highlighted entity
  stays bright while a single-entity card that does not match dims.
- [x] T016 **[silent]** `libs/warroom-ui/src/widgets/flatten.ts`: an arm per type, so the Info view's
  data table and the CSV export show real columns instead of one `{"json": …}` row. Correct the
  file header, which claims the switch is exhaustive. `flatten.test.ts` cases for both, including
  that `csvField`'s formula-injection guard still applies to every new cell.

## Phase 3: The planner and the agent's default read

- [x] T017 `libs/dashboard-engine/src/widget-plan/widget-plan.ts`: `extractForWidget` gains an
  `events` arm reading `raw.Events`, keeping actor, target, outcome, source address and error code
  (R3), reading defensively and omitting what is absent; and a `graph` arm that returns empty,
  because no raw telemetry response is a graph.
- [x] T018 **[silent]** same file: `shapeSeriesSet` arms for both types. A missing arm returns
  `undefined` and falls through silently. An explicit test asserting what each returns.
- [x] T019 **[silent]** same file: `suggestWidgetType` routes `'trail-events'` to `events` instead
  of `timeline`. Its `default:` arm otherwise silently returns `table`. Update
  `widget-plan.spec.ts:48-54`, which asserts the old routing, **with a comment saying the change is
  deliberate**.
- [x] T020 [P] `libs/dashboard-engine/src/contracts/widget-contracts.ts`: `shapeWidgetData` arms for
  both (compiler-guarded, but the honest answer for each is the empty-collection equivalent).
- [x] T021 **[silent]** `libs/diagnosis-agent/src/codegen.mjs`: `KIND_FOR.events = 'changes'` and
  widen `kindForWidgetType`'s return type to include `'changes'` (R1 correction 2). Without this an
  `events` widget resolves to kind `metrics` and defaults to a **metrics** read. ESM, so `tsc` never
  sees it: `codegen.spec` case asserting `defaultOperationFor` picks a changes descriptor.
- [x] T022 [P] **[silent]** `apps/core-api/src/dashboards/dashboards.engine.ts:102`: add both names
  to `isEmptyMetricResult`'s allow-list defensively; the spec's "the source returned no events"
  wording depends on it.

## Phase 4: The platform-built request and the topology builder

- [x] T023 `libs/contracts` + `libs/diagnosis-agent/src/tools.mjs`: `add_widget`'s request gains an
  optional `subject: { entityKey }`. One field on an existing tool, no new tool (FR-010).
- [x] T024 `apps/core-api/src/dashboards/widget-request.ts`: a second branch in `mapWidgetRequest`
  for a type whose catalog options say `built: 'platform'` — require `request.subject.entityKey`,
  validate with `parseEntityKey`, refuse an unparseable or missing key with a reason, skip the
  source/operation/resource and query-backed checks which do not apply, return a mapping carrying
  the subject and no query (R5a). `widget-request.spec.ts`: accepted, missing subject, bad key, and
  that a query-backed type is unaffected.
- [x] T025 `apps/core-api/src/dashboards/topology-graph.ts` (NEW): pure
  `buildTopologyGraph({ elements, relationships, focusKey, cap })` → `GraphData`. Maps each
  element's `confidence` and `humanCorrected` onto node and edge `trust`; centres on the focus;
  applies the cap and sets `omitted`. `topology-graph.spec.ts`: trust mapping, focus, cap, a focus
  that matches no element.
- [x] T026 `apps/core-api/src/dashboards/widget-build.service.ts`: dispatch a platform-built mapping
  to the builder instead of the executor, reading through the `ArchitectureMapStore` port directly
  (the build path is keyed by `tenantId`; `getMap` takes a slug), and append the same
  `requested`/`validated` pair every other widget produces so the timeline, Info view, resource page
  and phase-3 entity stamping keep working. An organisation with no architecture map is refused with
  that reason, not given an empty card. `widget-build.service.spec.ts` cases.
- [x] T027 [P] `libs/edge-consolidation/src/types.ts`: decide and record whether `events` and
  `graph` join `EDGE_WIDGET_TYPES` (both are data-only, so both may; `codeFinding` is the exclusion
  precedent and the reason there was server-built provenance). `agent-no-widget-mutation.spec.ts`
  must stay green.

## Phase 5: Verification, docs, PR

- [x] T028 Typecheck and unit suites: widget-catalog, contracts, dashboard-engine, warroom-ui,
  core-api, edge-consolidation, diagnosis-agent, org-ui, web, edge. The drift and docs-snapshot
  suites are the ones that catch a stale generated artefact.
- [x] T029 `apps/edge/test/proxy-allowlist.spec.ts`: confirm no new `libs/warroom-ui/src/api`
  function was added; if one was, add its row to `apps/edge/src/daemon/ipc/proxy-allowlist.ts`. This
  caught phases 1 and 3, so it is checked before pushing rather than after CI goes red.
- [x] T030 `apps/web/test/e2e/widget-security-types.e2e.ts` (NEW): fixture `events` and `graph`
  widgets; the events card's rows, grouping and once-in-window marker; the graph card's layout,
  inferred-versus-confirmed edges and `omitted` note; the containment dim rule with a graph card
  holding two entities; screenshots in both themes; a 400px width pass.
- [x] T031 `apps/docs/src/pages/reference/Widgets.tsx`: a paragraph on each new type (the type
  sections themselves render from the snapshot). Note what a topology card's trust distinction
  means, since a responder has to read it during an incident.
- [x] T032 `verification.md`, PR to `dev`, squash-merge on green. Record as owed: a real CloudTrail
  capture, the focus-seeded bounded architecture-map read, and the `landfall-cli` follow-up that
  teaches the Go CLI's widget enum both new types.
