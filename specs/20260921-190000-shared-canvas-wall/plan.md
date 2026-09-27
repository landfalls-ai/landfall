# Implementation Plan: a wall two responders can both point at

**Branch**: `20260927-shared-canvas-wall` | **Date**: 2026-09-27 | **Spec**: `spec.md`
**Input**: Feature specification from `specs/20260921-190000-shared-canvas-wall/spec.md`

## Summary

An incident commander can share the wall's current arrangement (card order + size) so every
responder who has not diverged sees it, via one new human-only timeline event
(`canvas.layout.saved`) folded client-side — no new server table, no new route. A viewer's own
deliberate arrangement always wins once they have made one; a three-state adoption record
(`unset`/`own`/`following`, `research.md` R5) is what makes "deliberate" answerable, since the
existing two-state storage (empty vs. reset) cannot say it. Reuses the append route, the existing
cheap conflict-retry hook, and the `pinnedWidgetSeqs`-style client fold precedent — the plumbing
this spec called "cheap" is verified cheap in `research.md` R1.

## Technical Context

**Language/Version**: TypeScript (Nest 10 backend, React 18 frontend), matching the rest of the
monorepo.
**Primary Dependencies**: `@landfall/contracts` (zod schema), `libs/warroom-ui` (React state/UI),
`@tanstack/react-query` (already the append-hook's substrate). No new package.
**Storage**: The incident event log (Postgres, existing `IncidentEvent` table) for the shared
arrangement itself; `localStorage` (existing per-viewer key family) for the receiving viewer's own
layout AND the new adoption record.
**Testing**: Jest (`libs/contracts/test`, `libs/warroom-ui` node runner, `apps/core-api` unit),
Playwright screenshot record (not a CI gate, per this repo's standing constraint).
**Target Platform**: Web app (`apps/web`) and Edge desktop panel (`apps/edge`) — both existing
`CanvasPanel` consumers.
**Project Type**: Monorepo feature — contracts + one UI library + two thin call sites.
**Performance Goals**: N/A beyond the existing append route's own budget; a share is an explicit,
infrequent click, not a per-drag write (spec's own constraint).
**Constraints**: The payload must be size-bounded (no bound exists at the envelope level today —
`research.md` R3); the two `CanvasWall` call sites already wired for `density`/`cardLayout` in the
prior feature must both get this, uniformly (`research.md` R7).
**Scale/Scope**: One new event type, one new client-side fold, one new adoption-state module, one
UI affordance pair (a Share action + an Adopt/Keep-mine offer), two call sites.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No infra plumbing proposed. Reuses the existing event-append route, the existing `useAppendRoomEvent` conflict-retry hook, and the existing `ROOM_EVENT_PAYLOAD_SCHEMAS` validation mechanism (`research.md` R1-R2) rather than building a parallel one. |
| II. Security & tenant isolation | PASS | No new route, so no new authz surface: the append route's existing tenant scoping (incident id is tenant-scoped, checked before this feature exists) and its existing human-only-type guard both apply unchanged. The one accepted exposure (API-key principal) is an operator decision already recorded in `spec.md`, not a new gap this feature introduces — it inherits the SAME exposure every other human-only type already has. |
| III. Stateless & N-up safe | PASS | No background job, no in-process state. The append route and its projection are the existing stateless path; the adoption record is per-viewer `localStorage`, not shared server state. |
| IV. Event-sourced truth & provenance | PASS | The shared arrangement is a normal, ordered, immutable timeline event (`canvas.layout.saved`), folded client-side like `widget.pinned`/`widget.unpinned` already are (`pinnedWidgetSeqs`, `research.md` R1). Nothing here is an agent claim, so no provenance field applies — this is a UI-arrangement event, the same class as `widget.pinned`. |
| V. Suggest only, one approval | PASS | Not remediation-adjacent. No approve/execute surface. |
| VI. Monorepo & NestJS | PASS | All new code in `libs/contracts`, `libs/warroom-ui`, `apps/core-api` (one controller edit), `apps/web`/`apps/edge` (two call sites). Nothing leaves the monorepo. |
| VII. Spec-driven, test-backed | PASS | `decideAdoption`/`latestSharedLayout` are pure functions with their own unit tests (the only automated cover, since Playwright runs on no branch — same idiom as `canvas-polish`). Contract: the new payload schema in `libs/contracts` with its own test. |

**Integration Definition of Done**: N/A — not an externally-facing integration (telemetry source,
cloud account, comms provider, auth provider, source control). This is an internal, in-product
collaboration feature over the existing timeline.

**Post-design re-check (after Phase 1)**: unchanged. Data model and contracts (below) confirm the
Constitution Check table above; no principle moved from PASS.

**Mandatory senior design review** (constitution v1.3.0): not yet run. Required before
`/speckit-tasks`.

## Project Structure

### Documentation (this feature)

```text
specs/20260921-190000-shared-canvas-wall/
├── spec.md          # Updated: decision recorded, unblocked
├── plan.md           # This file
├── research.md       # Phase 0 (already written)
├── data-model.md      # Phase 1
├── contracts/
│   └── canvas-layout-event.md
└── tasks.md          # Phase 2 (/speckit-tasks, not this command)
```

### Source Code (repository root)

```text
libs/contracts/src/dto/
├── incidents.ts                    # HUMAN_ONLY_EVENT_TYPES += 'canvas.layout.saved'
├── canvas-layout-event.ts          # NEW: schema + CARD_MIN/MAX_HEIGHT (moved from warroom-ui)
└── room-events.ts                  # unchanged — its own registry stays scoped to its own feature

libs/contracts/test/
├── human-only-events.spec.ts       # updated array (15 elements)
└── canvas-layout-event.spec.ts     # NEW

libs/warroom-ui/src/warroom/state/
├── canvasLayout.ts                 # re-exports CARD_MIN/MAX_HEIGHT from contracts; sanitizeLayout() factored out
├── canvasLayout.test.ts            # updated for sanitizeLayout reuse
├── layoutAdoption.ts                # NEW: AdoptionState, decideAdoption(), pure
├── layoutAdoption.test.ts           # NEW
├── sharedLayout.ts                  # NEW: latestSharedLayout(events, scope) fold
└── sharedLayout.test.ts             # NEW

libs/warroom-ui/src/warroom/hooks/
├── useSharedLayout.ts               # NEW: wraps useCanvasLayout + adoption + share()
└── useSharedLayout.test.ts          # NEW (pure-logic parts; hook itself covered via CanvasWall.test.tsx-style render)

libs/warroom-ui/src/warroom/
├── CanvasPanel.tsx                  # useSharedLayout instead of useCanvasLayout; offer banner + Share button
└── CanvasPanel.test.tsx or existing render test — extended

libs/warroom-ui/src/warroom/warroom.css  # .wr-layout-offer, .wr-share-btn (reusing .wr-sub-notice/.wr-toolbar-btn idiom)

apps/core-api/src/incidents/
└── incidents.controller.ts          # merge CANVAS_LAYOUT_EVENT_PAYLOAD_SCHEMAS into the payload-schema lookup

apps/web/test/e2e/
└── canvas-share.e2e.ts              # NEW screenshot record (not a gate)
```

**Structure Decision**: No new app, no new library. The feature is additive within
`libs/contracts` (schema + one list entry), `libs/warroom-ui` (the fold, the adoption state
machine, the hook, the UI), and a small merge-point edit in `apps/core-api`'s existing controller.
Both existing `CanvasPanel` consumers (`apps/web`, `apps/edge`) get the feature automatically
through `CanvasPanel` itself, needing no changes of their own (`research.md` R1, R7).
