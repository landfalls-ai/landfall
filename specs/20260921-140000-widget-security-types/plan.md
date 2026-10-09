# Implementation Plan: audit-trail and topology widget types

**Branch**: `20260921-140000-widget-security-types` | **Spec**: `spec.md` | **Research**: `research.md`
**Status**: revised after the senior design review, which returned five must-fix mechanism findings.

## Summary

Two widget types join the closed catalog. `events` is query-backed and is fed by a CloudTrail read
the platform already performs and then discards; `graph` is platform-built from Landfall's own
architecture map. No new dependency, no change to `SourceKind`, no change to the shape-adapter
registry, no change to the mutation guard. `findings` was in the first draft and left the feature;
`spec.md` and research R4 record the three blockers.

## What the design review changed

Recorded rather than silently folded in, because four of these were wrong facts, not preferences.

| Finding | Effect on this plan |
|---|---|
| `queryBacked: true` conscripts a `CodegenOp` the union cannot supply for `findings` | `findings` removed; `CodegenOp` widens by exactly one honest member, `'lookupEvents'`, for `events`. |
| A seventh switch, `flattenWidgetData`, fails silently | Phase 2 gains a task per type; without it the Info view and CSV show one opaque JSON cell. |
| `KIND_FOR` in `codegen.mjs` maps widget type to source kind and defaults to `metrics` | Phase 3 gains a task: an `events` widget would otherwise default to a **metrics** read. ESM, never typechecked. |
| `graph` had no request path and is rejected before any builder runs | Phase 4 now specifies the platform-built request branch end to end, not a pure function with no caller. |
| The entity hover contract does not reach a widget body | Phase 2 gains the prop threading and the containment dim rule. |

## Technical Context

**Language**: TypeScript 5, strict. **Runtime**: Node 20, React 18.
**New dependencies**: none. A hard constraint, not a preference (research R6).
**Testing**: Jest per project; `libs/warroom-ui` runs in the node environment with
`react-dom/server` string rendering and **no jsdom**, so no body may need layout, `ResizeObserver`
or animation to produce correct markup. Playwright for the screenshots, which do not run in CI.
**Constitution gates**: the new-integration rule does not apply, because no external integration is
added or materially changed. The docs requirement is met anyway: the canvas widget page renders
from the catalog snapshot and would fail its drift test otherwise.

## Phase ordering

Each phase leaves the tree green. `events` and `graph` are independent of one another after phase 1.

### Phase 1 — the catalog (blocking for everything else)

`libs/widget-catalog`. Two shapes, two closed validators, two plugins, the `built: 'platform'`
option, the widened `CodegenOp`, and the two regenerated artefacts.

Order matters because of what the compiler does and does not catch: add the types to `WIDGET_TYPES`
**last**, after the validators and plugins exist, so the exhaustive records fail in one place
rather than scattering errors.

Traps, each its own task:
- `WidgetEntityRef` is re-declared here. `libs/contracts` depends on this package, verified.
- `CodegenOp` is spelled out **twice**: the union, and a JSDoc `@typedef` string inside
  `renderWidgetTypeTableModule`. Both, in one edit.
- Regenerate `widget-type-table.cjs` and `widget-catalog.json` with the recorded commands; both have
  drift tests that fail on a stale copy.
- `system-prompt.mjs` must name every query-backed type as a quoted string, so `events` goes in and
  `graph` does not. The prose list inside `tools.mjs`'s `add_widget` description is **not** covered
  by that test and must be updated by hand.

### Phase 2 — the renderers and the entity contract

`libs/warroom-ui`. Two bodies, the graph layout, and the entity plumbing the review found missing.

The layout is a pure function in its own file, exported and unit tested as arithmetic independently
of React: ranking, the stated cycle tie-rule, barycentre ordering, and capping. The body consumes
its output.

The entity work is a small change to phase 3's mechanism, which only ever had single-entity cards:
- `WidgetBodyProps` gains `onEntityHover` and `slug`, threaded through `WidgetCard`.
- A card declares the **set** of entities it holds, and `CanvasPanel`'s dim rule becomes "does this
  card contain the highlighted entity" instead of "does this card's one entity equal it".
- `flattenWidgetData` gains an arm per type, so the Info view's table and the CSV export show real
  columns. This is the silent switch the review found.

### Phase 3 — the planner and the agent's default read

`libs/dashboard-engine` and `libs/diagnosis-agent`.

Five switches in the planner, three compiler-guarded. **`shapeSeriesSet` and `suggestWidgetType`
fail silently**, so each gets an explicit task and test rather than being left to `tsc`.

The behaviour change lands here: `suggestWidgetType` routes `'trail-events'` to `events` instead of
`timeline`, and `widget-plan.spec.ts:48-54` is updated on purpose with a comment saying why.

The extraction arm reads `raw.Events` defensively in the house style and keeps the actor, target,
outcome, source address and error code the current arm discards.

And the finding the compiler cannot help with: `KIND_FOR` gains `events: 'changes'` and
`kindForWidgetType`'s return type widens. Without it the agent's default read for an audit widget is
a metrics call.

### Phase 4 — the platform-built request and the topology builder

`apps/core-api`, and this is the phase the review sent back.

1. **The request branch.** `mapWidgetRequest` currently refuses a request without a source, an
   operation and a resource, then refuses any non-query-backed type. A type declaring
   `built: 'platform'` takes a second branch: require `request.subject.entityKey`, validate it with
   `parseEntityKey`, refuse an unparseable key with a reason, skip the query and scope checks which
   do not apply, return a mapping carrying the subject and no query.
2. **The dispatch.** `WidgetBuildService.buildAndRender` branches on the mapping: a platform-built
   mapping goes to the topology builder instead of the executor, and appends the same
   `requested`/`validated` event pair every other widget produces, so the timeline, the Info view,
   the resource page and the entity stamping from phase 3 all keep working untouched.
3. **The builder.** A pure `buildTopologyGraph({ elements, relationships, focusKey, cap })` fed by
   `ArchitectureMapService.getMap(slug)`, which already returns the whole tenant-scoped graph. It
   carries each element's confidence and human-corrected flag onto the node and edge `trust`, and
   sets `omitted` to what it left out.
4. **The refusal.** An organisation with no architecture map gets a refusal naming that reason,
   not an empty card.
5. **The `tenantId` to `slug` question** is a real one the first draft skipped: the build path is
   keyed by `tenantId` and `getMap` takes a slug. The builder takes the store port directly rather
   than the service, so it works in the tenant-keyed path without a reverse lookup.

**The cap is applied after a whole-tenant read**, and the spec says so rather than claiming
otherwise. A focus-seeded bounded store read is the recorded follow-up.

### Phase 5 — verification

Unit suites, typecheck across the affected projects, the whole Playwright suite including new
screenshot tests in both themes, and the verification record.

## Risks, and what is done about each

| Risk | Response |
|---|---|
| Four switches fail silently for a new type. | One task and one test each, listed in research R7, not left to the compiler. |
| The architecture map is LLM-extracted and of mixed confidence. | `trust` is a contract field; the renderer distinguishes inferred from confirmed; the card says what the distinction means. |
| The architecture map is unbounded. | Contract cap 120, render cap 24, `omitted` stated. The spec is honest that the read itself is not bounded. |
| No real CloudTrail body exists in the repo. | The arm reads what is present and omits what is not; a capture is owed and recorded. The fields are a documented single-call shape and two are already read today. |
| 24 nodes may still be too many or too few in a card. | The render cap is one constant with a test; the card links to the full map. |
| A stale generated snapshot ships. | Both regeneration commands are tasks with drift tests behind them. |
| A new `libs/warroom-ui/src/api` function would break the Edge proxy allow-list. | This feature adds none. If one appears, the allow-list row is a task. This caught phases 1 and 3; it is now a standing pre-push check. |
| Layout needing measurement would render blank in string tests. | The layout is a pure function of an explicit width; measurement only supplies that width, with a fallback. |

## Constitution check

- **Buy over build, CNCF first**: a graph library was evaluated and rejected in research R6, with
  the reason recorded (a DOM-measuring animated runtime cannot execute in the string-rendered test
  environment, and the three existing hand-rolled SVG widgets are the standing precedent).
- **Security first-class**: validators stay closed and hand-written; every string renders as text;
  caps are enforced rather than trusted. No external link is introduced (that was `findings`).
- **Event-sourced truth**: no new timeline event type; platform-built widgets append the same event
  pair as every other widget.
- **Human in the loop / suggest only**: untouched. No remediation, no approval, no mutation.
- **Test-backed delivery**: every pure function unit tested; each type has a screenshot in both
  themes; each silent switch has its own regression test.
