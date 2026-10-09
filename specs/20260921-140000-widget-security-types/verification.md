# Verification: audit-trail and topology widget types (2026-09-21)

Branch `20260921-140000-widget-security-types`, worktree `.claude/worktrees/widget-review`, on
`dev` `ea53adc5` (phases 1, 2 and 3 of the widget review merged).

## Unit and typecheck

| Suite | Result |
|---|---|
| `libs/widget-catalog` | 10 suites, 63 tests green. New: `events-graph-validate.spec.ts` (the closed contracts, the dangling-edge rejection, the open actor vocabulary, the caps) and `entity-compat.spec.ts` (the re-declared entity shape stays exactly as strict as `EntityRefSchema`, in both directions). |
| `libs/dashboard-engine` | 11 suites, 75 tests green. New: the CloudTrail extraction, a sparse event, a failed call, and a malformed `CloudTrailEvent` blob. |
| `libs/warroom-ui` | 77 suites, 596 tests green. New: `graphLayout.test.ts` (13) and `EventsGraphBody.test.tsx` (13). |
| `apps/core-api` | 277 suites, 2620 tests green. New: `topology-graph.spec.ts` (10) and six platform-built cases in `widget-request.spec.ts`. |
| `libs/diagnosis-agent` | 114 green. |
| `libs/edge-consolidation` | 64 green (both new types join `EDGE_WIDGET_TYPES` automatically, which is the right answer and is now argued in a comment). |
| `libs/contracts` | green. |
| `tsc --noEmit` | clean across twelve projects: widget-catalog, contracts, dashboard-engine, diagnosis-agent, core-api, warroom-ui, org-ui, web, edge, edge-consolidation, architecture-map, signals. Plus docs. |

## Playwright (`apps/web/test/e2e/`, chromium)

**Whole suite: 63 passed.** New `widget-security-types.e2e.ts` (7 tests):

| Screenshot | What it shows |
|---|---|
| `widget-security-01-events-{light,dark}.png` | the audit card: actor, action, target chip, outcome, error code, source address, and the once-in-this-window marker. |
| `widget-security-02-graph-{light,dark}.png` | the topology card: three nodes, two links, the inferred one dashed, the sentence explaining it, and "4 more not shown". |
| `widget-security-03-narrow.png` | both cards at 400px. |

One assertion is worth naming: the audit card is about no single entity, but its events target the
distribution the chart card is about, so phase 3's dim rule would have faded it whenever that
chart's chip was hovered. The test asserts it stays bright, which is the containment rule working.

## Defects found and fixed during implementation

1. **The topology layout could evict the focus from its own card.** An unreachable node was given
   rank 0 so it would still be drawn, which tied it with the focus for selection, so a large
   disconnected cluster outranked the thing the card was about. Found by the cap test, not by
   review. Unreachable nodes are now absent from the rank map, which both places them correctly
   and sorts them last, and the focus is pinned ahead of everything.
2. **The topology card printed the same sentence twice.** The body rendered an automatic
   "dashed links were inferred" note *and* the payload's own legend, and the builder sets exactly
   that legend. Found by the end-to-end test. A producer's legend now wins and the built-in
   sentence is the fallback.
3. **`Tone` was exported twice** once `widgets/types.ts` re-exported the catalog's, colliding with
   the design system's own. Caught by `tsc`.

## The design review's five must-fix findings

All five were mechanism errors rather than preferences, and each is resolved in code:

| Finding | Where it is now |
|---|---|
| `queryBacked: true` conscripts a `CodegenOp` the union cannot honestly supply for `findings` | `CodegenOp` widened by one real member, `'lookupEvents'`; `findings` left the feature. |
| A seventh switch, `flattenWidgetData`, fails silently | Arms for both types; the file header corrected, since it claimed the switch was exhaustive. |
| `KIND_FOR` maps widget type to source kind and defaults to `metrics` | `events: 'changes'` added; without it an audit widget defaulted to a **metrics** read, in ESM that `tsc` never sees. |
| `graph` had no request path and is rejected before any builder runs | The platform-built request branch, the dispatch, and the builder, end to end. |
| The entity hover contract does not reach a widget body | `onEntityHover` and `slug` threaded; the dim rule changed from equals to contains. |

`findings` left the feature on the review's recommendation and for three reasons recorded in the
spec: no captured vendor payload exists anywhere in this repository, GuardDuty has no single
operation that returns findings, and its link-out would be the first renderer-followed external URL
from a payload an edge agent can post. It returns as its own feature after a capture.

## Not run here (owed)

- **A real CloudTrail capture.** The conformance fixture is an empty array and the planner fixture
  has two fields, so the extraction is written from the documented shape and tested against
  hand-built payloads. `LookupEvents` is Pro-gated on community LocalStack, so this needs a real
  account. The arm degrades to what is present, and four tests cover the sparse paths, but the
  breadth of the mapping is unverified against a live response.
- **A focus-seeded bounded architecture-map read.** The cap is applied by the builder, after a
  whole-tenant read that the existing service already performs for the organisation UI. Nothing in
  that stack has a cap of its own. Bounding the read itself means a new store method, and the spec
  records it as the follow-up rather than implying it was done.
- **The `landfall-cli` follow-up**: teach the Go CLI's widget enum both new types, so an edge agent
  driven through the CLI can share them. The drift test is one-directional (the CLI's enum must be
  a subset of the catalog), so this cannot break CI; it is the usual second PR in the other repo.
- **Docs screenshots** for the two new card types on the canvas widgets page.
