# Implementation Plan: security and topology widget types

**Branch**: `20260921-140000-widget-security-types` | **Spec**: `spec.md` | **Research**: `research.md`
**Input**: Proposal D of `specs/20260921-widget-review/review.md`, corrected by research R1 to R8.

## Summary

Three widget types join the closed catalog. `events` and `findings` are query-backed and are fed by
reads the platform already performs; `graph` is data-only and is built from Landfall's own
architecture map. No new dependency, no new agent tool, no change to `SourceKind`, no change to the
shape-adapter registry, no change to the mutation guard.

## Technical Context

**Language**: TypeScript 5, strict. **Runtime**: Node 20, React 18.
**New dependencies**: none. This is a hard constraint, not a preference (research R6).
**Testing**: Jest per project; `libs/warroom-ui` runs in the node environment with
`react-dom/server` string rendering and **no jsdom**, so nothing in a new body may require layout,
`ResizeObserver` or animation to produce correct markup. Playwright for the end-to-end screenshots,
which do not run in CI.
**Constitution gates**: the new-integration rule (docs, dynamic agent access, incident triggering,
architecture page) does **not** apply — no external integration is added or materially changed. The
docs requirement is still met, because the canvas widget page renders from the catalog snapshot and
would fail its drift test otherwise.

## Phase ordering

Each phase leaves the tree green, and the three types are independent of one another after phase 1.

### Phase 1 — the catalog (blocking for everything else)

`libs/widget-catalog`. The shapes, the closed validators, the three plugins, the two regenerated
artefacts. This is the only phase that must land before the others can compile.

Order within the phase matters because of what the compiler does and does not catch (research R7):
add the types to `WIDGET_TYPES` last, after the validators and plugins exist, so the exhaustive
`Record` in `validate.ts` and the exhaustive mapped type in the renderer registry fail in one place
rather than scattering errors.

Specific traps, each with a task:
- `WidgetEntityRef` is re-declared here, not imported. `libs/contracts` depends on this package.
- `renderWidgetTypeTableModule` spells the `CodegenOp` union out again inside a JSDoc string.
- Regenerate `widget-type-table.cjs` and `widget-catalog.json` with the recorded commands; both have
  drift tests that fail on a stale copy.
- The system prompt must name every query-backed type as a quoted string (`drift.spec.ts:33`), so
  `events` and `findings` go in and `graph` does not.

### Phase 2 — the renderers

`libs/warroom-ui`. Three bodies plus the graph layout.

The layout is the only non-obvious piece. It is a pure function in its own file, exported and unit
tested independently of React, so the ranking, ordering and capping are tested as arithmetic. The
body consumes its output. Deterministic, synchronous, tie-broken by node id, fixed pass count.

Findings rows and graph nodes reuse phase 3's `EntityChip` and its hover contract. There is no new
entity vocabulary and no second cross-highlight mechanism.

### Phase 3 — the planner

`libs/dashboard-engine`. Where raw responses become widget data.

Five switches, three of which the compiler guards. **`shapeSeriesSet` and `suggestWidgetType` fail
silently**, so both get an explicit task and an explicit test rather than being left to `tsc`.

The behaviour change lands here: `suggestWidgetType` routes `'trail-events'` to `events` instead of
`timeline`, and `widget-plan.spec.ts:48-54` is updated to assert the new routing, with a comment
saying why.

The extraction arms read defensively. `events` reads `raw.Events` and keeps the actor, target,
outcome and source address the current arm discards. `findings` reads `raw.Findings` and maps
severity onto the closed vocabulary, omitting every field the response does not carry rather than
inventing one.

### Phase 4 — the topology builder

`apps/core-api`. A pure `buildTopologyGraph({ elements, relationships, focusKey, cap })` plus the
service call that feeds it from `ArchitectureMapService.getMap(slug)`, which already returns the
whole tenant-scoped graph.

The cap is applied by the builder, and the builder is the only caller, so the widget can never ask
for more nodes than it will draw. This matters because nothing in the architecture-map stack has a
cap of its own (research R5) and its spec anticipates a several-hundred-page document as input.

### Phase 5 — verification

Unit suites, typecheck across the affected projects, the whole Playwright suite including three new
screenshot tests in both themes, and the verification record.

## Risks, and what is done about each

| Risk | Response |
|---|---|
| The vendor field mappings are written against stub fixtures, not captures (R4). | The arms omit rather than invent; the contract is Landfall's own shape; a real capture is recorded as owed in the spec's assumptions and in the verification, not implied to have happened. |
| `shapeSeriesSet` returning `undefined` for a new type is silent. | An explicit test per new type asserting the function's answer, rather than trusting the compiler. |
| The architecture map is unbounded. | The cap lives in the builder, applied before the payload is constructed, and again in the renderer. |
| A stale generated snapshot ships. | Both regeneration commands are tasks, and both have drift tests that fail CI. |
| A new `libs/warroom-ui/src/api` function would break the Edge proxy allow-list. | This feature adds none. If one is added, the allow-list row is a task. (This caught phase 1 and phase 3; it is now a standing check.) |
| Layout that needs measurement would render blank in the string tests. | The layout is a pure function of an explicit width, with the world map's fallback-width pattern. |

## Constitution check

- **Buy over build, CNCF first**: a graph library was evaluated and rejected in research R6, with the
  reason recorded (a DOM-measuring animated runtime cannot execute in the string-rendered test
  environment, and the repo's three existing hand-rolled SVG widgets are the standing precedent).
- **Security first-class**: the validators stay closed and hand-written; every string renders as
  text; caps are enforced by the validator rather than trusted.
- **Event-sourced truth**: no new timeline event type. These are payloads inside events that exist.
- **Human in the loop / suggest only**: untouched. No remediation, no approval, no mutation.
- **Test-backed delivery**: every pure function is unit tested; each type has an end-to-end
  screenshot in both themes.
