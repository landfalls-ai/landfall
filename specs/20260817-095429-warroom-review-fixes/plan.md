# Implementation Plan: War-Room UX Repair Pass (Landfall 51 review)

**Branch**: `20260817-095429-warroom-review-fixes` | **Date**: 2026-08-17 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260817-095429-warroom-review-fixes/spec.md`

## Summary

Fifteen war-room defects catalogued in the Landfall 51 review, repaired in six independently shippable user stories, almost entirely inside `apps/web`: (US1) one attribution component, UTF-8 Markdown, honest "live" label, shared finding count, coalesced query rows, badged auto-replies; (US2) Resolve/Reopen controls that append the `status.changed` event the backend already understands, plus a small server-side guarantee that edge/guest principals cannot append the human-only event types; (US3) an investigator roster folded from the timeline (not live presence), `?sub=` in the URL, and event-sourced widget pinning; (US4) card Expand / Open-in-tab, drag-reorder with `@dnd-kit`, a small resize handle, per-viewer localStorage layout; (US5) `remediation.applied-externally`, edge-widget supersession by actor+title, and a `note` contribution kind (monorepo side; CLI follow-up recorded); (US6) auto-replies rendered as compact lines under the question and @-mention answers linked from it. Zero migrations, zero new tables, three additive event types, one new frontend dependency family (`@dnd-kit/*`).

## Technical Context

**Language/Version**: TypeScript 5 (React 18 SPA in `apps/web`, NestJS in `apps/core-api`, shared libs)
**Primary Dependencies**: React 18, zustand, @tanstack/react-query, `marked` (existing); NEW: `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities` (research R10)
**Storage**: none new; timeline events via existing `POST /o/:slug/incidents/:id/events`; per-viewer layout in `localStorage`
**Testing**: Jest (`apps/web` unit under `ts-jest`, node env, `renderToStaticMarkup` for component shape; no jsdom, no API-client imports in specs, per `apps/web/jest.config.ts`); Jest unit for `apps/core-api` and `libs/edge-consolidation`
**Target Platform**: browsers (Vite SPA) + Node 22 (core-api)
**Project Type**: web application (monorepo apps + libs)
**Performance Goals**: chat feed with 100+ query events renders as a handful of rows; layout persistence adds no network calls
**Constraints**: no migrations; identity guardrail (no raw ids); Principle V (no agent-reachable status change); existing suites unchanged except where they asserted the defect
**Scale/Scope**: ~25 files in `apps/web`, 3 in `apps/core-api`, 2 in `libs/edge-consolidation`, docs in `specs/`

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Notes |
|---|---|---|
| I. Buy/adopt over build | PASS | Drag semantics adopted (`@dnd-kit`, evaluated against `react-grid-layout`, R10). Markdown parsing stays on `marked`. The resize handle (~40 lines) and layout persistence are product UI, not infra plumbing. |
| II. Security & tenant isolation | PASS | No new endpoint; the one server change narrows what an edge/guest principal may append (default-deny extended). Markdown stays inside the same `sandbox=""` frame. Blob URLs are same-origin, per-tab. |
| III. Scale & statelessness | PASS | Layout is per-browser (`localStorage`), never server state; every durable change is a timeline event, replica-agnostic. |
| IV. Event-sourced truth | PASS | Pins, unpins, external-application records and status changes are appended events; every UI state is a fold. `sourceSeq` provenance links each record to what it refers to. |
| V. Human in the loop | PASS | Resolve/Reopen, pin, and applied-externally are human-only: no MCP tool, and the server now refuses those types from edge/guest principals (R6). Nothing executes anything. |
| VI. Monorepo & NestJS discipline | PASS (one inherited note) | All changes in the monorepo. The `note` contribution kind's CLI half lives in `landfalls-ai/landfall-cli` (feature 050's recorded exception); recorded as a follow-up, monorepo side lands first and additively. |
| VII. Spec-driven, test-backed | PASS | Pure modules with unit tests for every fold; component-shape tests; core-api unit tests for the guard and stamping. |

**Post-design re-check (after Phase 1)**: unchanged, PASS. No deviation to record beyond the inherited cross-repo note.

## Project Structure

### Documentation (this feature)

```text
specs/20260817-095429-warroom-review-fixes/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── cross-repo-followup.md
├── contracts/
│   └── timeline-events.md
├── checklists/requirements.md
└── tasks.md   (created by /speckit-tasks)
```

### Source Code (repository root)

```text
apps/web/src/
├── api/incidents.ts                       # + resolveIncident / reopenIncident / pinWidget / unpinWidget / markAppliedExternally
├── app/routes.ts                          # + optional `sub` on the warroom route, href.warroom(slug, incident, sub?)
├── lib/attribution.ts (+ .test.ts)        # NEW pure attributionLabel()
├── lib/findings.ts (+ .test.ts)           # NEW countFindings(), isNote()
├── features/shared/Attribution.tsx        # NEW shared presentational component
├── features/warroom/
│   ├── CanvasPanel.tsx                    # live label from state, pinned edge widgets on the wall, actions
│   ├── ChatStream.tsx                     # grouped rows, autoreply lines, answered-by links
│   ├── messageRenderers.tsx               # Attribution, denied source/operation, autoreply, applied-externally, note label
│   ├── CrewFilter.tsx                     # roster from projectInvestigators, state badges
│   ├── coalesceQueries.ts (+ .test.ts)    # NEW
│   ├── investigators.ts (+ .test.ts)      # NEW
│   ├── pins.ts (+ .test.ts)               # NEW pinnedWidgetSeqs
│   ├── answers.ts (+ .test.ts)            # NEW answersFor
│   ├── remediationStatus.ts (+ .test.ts)  # + 'applied-externally'
│   ├── markdownToSafeHtml.ts (+ .test.ts) # charset + wrapper doc
│   ├── ResolveControl.tsx                 # NEW header/status resolve+reopen with confirm + note
│   ├── CardActions.tsx                    # NEW expand / open in tab
│   ├── CanvasWall.tsx                     # NEW sortable wall (dnd-kit) + resize handle
│   ├── state/canvasLayout.ts (+ .test.ts) # NEW pure layout apply/persist
│   ├── hooks/useCanvasLayout.ts           # NEW
│   ├── WarRoomHeader.tsx                  # + Resolve/Reopen slot
│   └── warroom.css                        # + autoreply, group row, roster states, expand, handles
├── widgets/
│   ├── projectEdgeWidgets.ts (+ .test.ts) # name not UUID; supersession by actor+title; versions
│   ├── statusOverlay.ts (+ .test.ts)      # NEW overlayFindingCount
│   ├── WidgetCard.tsx                     # actions slot, pinned badge, versions toggle
│   └── ArtifactCard.tsx                   # actions slot, Attribution
├── pages/WarRoomPage.tsx                  # wiring: sub↔URL, pins, overlay, resolve
└── pages/StatusPage.tsx                   # Attribution, countFindings, Resolve/Reopen

apps/core-api/src/incidents/
├── incidents.controller.ts                # 403 for human-only types from edge principals
├── incidents.service.ts                   # displayName stamping for human-only types
└── (existing specs extended)

libs/edge-consolidation/src/
├── types.ts                               # + 'note' contribution kind
├── events.ts                              # + case 'note' → edge.finding + contributionKind
└── test/                                  # + case
```

**Structure Decision**: web application layout already in place; every new module is a pure `.ts` next to a `.test.ts`, with React components kept thin, matching `shadowBadge.ts` / `chipKey.ts` precedent for testability under the no-jsdom Jest setup.

## Complexity Tracking

| Item | Why it is needed | Simpler alternative rejected because |
|---|---|---|
| New dependency `@dnd-kit/*` | Reorder with mouse + keyboard, accessible, headless | Hand-rolled HTML5 DnD lacks keyboard support and touch; `react-grid-layout` fights the existing flex wall (R10) |
| Three additive event types | Pins and external-application records must be room-wide and replayable (Principle IV) | localStorage would make pins per-viewer, contradicting FR-014 |
| Server-side 403 for human-only types | Makes FR-010 a property of the server, not of the CLI's tool list | Relying on the CLI not exposing a tool leaves the raw endpoint reachable by an edge token |
