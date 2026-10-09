# Implementation Plan: Canvas widget menu and info view

**Branch**: `20260921-092354-widget-menu-info-view` | **Date**: 2026-09-21 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/20260921-092354-widget-menu-info-view/spec.md`

## Summary

Reduce every canvas widget card to title, body, one status dot and a ⋯ menu; move refresh, expand,
pin, versions and provenance behind that menu; add an Info view (docked side panel, modal under 900px)
that projects everything already recorded about a widget (`agent.widget.requested/validated/executed`
plus the last batched render's provenance) through one new read-only endpoint; make Refresh act on
one widget; add Copy link, Ask Beacon (composer prefill) and viewer-local Hide. No widget contract,
timeline event type, agent tool or mutation-guard change. All new UI lives in `libs/warroom-ui`, so the
web app and the Edge panel get it through the same components.

## Technical Context

**Language/Version**: TypeScript 5 (ES2022), React 18, NestJS 10, Node 20
**Primary Dependencies**: `@tanstack/react-query` (already), `zustand` (already), `@dnd-kit` (already,
untouched), `zod` (contracts). No new dependency (research R1).
**Storage**: none new. Per-viewer hidden set in `localStorage` beside the existing canvas layout key.
**Testing**: Jest (warroom-ui, contracts, core-api unit), Playwright (`apps/web/test/e2e`, stubbed API).
**Target Platform**: browser (apps/web) and the Electron Edge panel (apps/edge composes the same
`@landfall/warroom-ui`), light and dark, down to 400px.
**Project Type**: monorepo web app + NestJS API.
**Performance Goals**: menu open < 1 frame; panel open with cached detail < 100ms; single-widget refresh
issues exactly one request for one id.
**Constraints**: no portal root in the war room; no `fullPage` screenshots of `.wr-root`; the panel
must not cover cards at ≥ 900px; the Edge panel has no `window.location`.
**Scale/Scope**: up to 40 live widgets per canvas (`MAX_LIVE_WIDGETS`); detail is one timeline read per
open, cached 5 minutes client-side.

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | Nothing infra-shaped is built. The 120-line accessible menu and the side panel are product UI; research R1 records why Radix/Headless UI and native popover were not adopted (portal layer, anchor-positioning support). React Query, zustand and dnd-kit are reused as-is. |
| II. Security & tenant isolation | PASS | The one new route sits on `DashboardsController` under `SessionAuthGuard` + `PoliciesGuard` + `RequirePermission('member', organization)` (`dashboards.controller.ts:12-14`); tenant via `resolveTenantIdBySlug` and `getTimelineByTenant` (RLS). No new table. `query.params` returned as signed: the same bytes are already on the timeline for the same readers; no new exposure (research R4). Clipboard and localStorage are viewer-local. |
| III. Stateless & N-up safe | PASS | No background work, no in-process state: detail is a pure fold of the timeline per request; hidden set and prefill are browser state. |
| IV. Event-sourced truth & provenance | PASS | No new event type. The info view is a projection of `agent.widget.*` events and the batched render provenance (`WidgetDataResult.provenance`, `dashboards.service.ts:264`); every field the panel shows cites its event seq (`seqs`, `sourceSeqs`). Hide/link/ask write nothing (SC-005). |
| V. Suggest only, one approval | PASS | No approve/execute surface. Ask Beacon prefills the composer and does not send; the remediation footer is untouched. |
| VI. Monorepo & NestJS | PASS | All code in `libs/warroom-ui`, `libs/contracts`, `apps/core-api`, `apps/web`. The Go CLI is not touched. |
| VII. Spec-driven, test-backed | PASS | Contracts in `contracts/`; unit tests for the menu, panel, `statusOf`, flattener/CSV, hidden state, `mergeLiveWidgets.lastRender`, `getWidgetDetail` fold; Playwright walkthrough in both themes (research R10); existing structural guards asserted unchanged. |

**Integration Definition of Done**: not applicable (no externally-facing integration added or changed).

**Post-design re-check (after Phase 1)**: unchanged. Design added no table, no event, no dependency.

**Mandatory senior design review** (constitution v1.3.0): run 2026-09-21, independent reviewer pass
against the live source at `4b3fb4b6`; 23 findings, 8 must-fix, all fixed in spec/plan/research/
data-model/contracts before tasks (record: `research.md`, "Senior design review"). The five that
changed the design: Hide exclusion is by widget id (nothing is `protected` on the wall any more), the
dock/overlay decision measures the canvas width (960px) rather than the viewport, `?widget=` is
captured on first render and resolved only after events load, the e2e stubs the full `widgets/data`
envelope, and three `WidgetCardBadge` assertions are rewritten rather than "kept green".

## Project Structure

### Documentation (this feature)

```text
specs/20260921-092354-widget-menu-info-view/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── widget-detail-api.md
│   └── ui-surfaces.md
├── checklists/requirements.md
└── tasks.md            (/speckit.tasks)
```

### Source Code (repository root)

```text
libs/contracts/src/dto/widget-detail.ts            NEW  WidgetDetailSchema, WIDGET_ID_PARAM
libs/contracts/src/index.ts                        +export
libs/contracts/test/widget-detail.spec.ts          NEW

apps/core-api/src/dashboards/dashboards.controller.ts   +GET widgets/:widgetId/detail
apps/core-api/src/dashboards/widget-detail.ts           NEW  foldWidgetDetail(events, executorKind) (pure)
apps/core-api/src/dashboards/widget-detail.spec.ts      NEW
apps/core-api/src/dashboards/dashboards.service.ts      +getWidgetDetail (timeline read → fold); injects AppConfigService for executor kind

libs/warroom-ui/src/ds/Menu.tsx                    NEW  MenuButton, Menu, MenuItem (research R1)
libs/warroom-ui/src/ds/Menu.test.tsx               NEW
libs/warroom-ui/src/ds/SidePanel.tsx               NEW  (research R2)
libs/warroom-ui/src/ds/useElementWidth.ts          NEW  ResizeObserver hook (dock/overlay decision)
libs/warroom-ui/src/ds/index.ts                    +exports
libs/warroom-ui/src/ds/ds.css                      +.ds-menu, .ds-sidepanel

libs/warroom-ui/src/widgets/status.ts              NEW  statusOf(w, quarantined, now) (pulled out of WidgetCard.statusBadge)
libs/warroom-ui/src/widgets/status.test.ts         NEW
libs/warroom-ui/src/widgets/WidgetCardBadge.test.tsx     three face assertions rewritten (research R3)
libs/warroom-ui/src/widgets/WidgetCard.tsx         face reduced; dot; menu slot; versions/provenance removed
libs/warroom-ui/src/widgets/WidgetMenu.tsx         NEW  the ⋯ menu for a widget (items per FR-006)
libs/warroom-ui/src/widgets/WidgetInfoPanel.tsx    NEW  sections 1–7 (contracts/ui-surfaces.md)
libs/warroom-ui/src/widgets/flatten.ts             NEW  flattenWidgetData, toCsv (research R9)
libs/warroom-ui/src/widgets/flatten.test.ts        NEW
libs/warroom-ui/src/widgets/types.ts               +WidgetVM.lastRender
libs/warroom-ui/src/widgets/widgets.css            +.wg-dot, .wg-handle hover rule, .wg-menu; info table styles
libs/warroom-ui/src/widgets/index.ts               +exports

libs/warroom-ui/src/warroom/state/canvasHidden.ts        NEW  (research R5)
libs/warroom-ui/src/warroom/state/canvasHidden.test.ts   NEW
libs/warroom-ui/src/warroom/hooks/useHiddenWidgets.ts    NEW
libs/warroom-ui/src/warroom/hooks/useLiveWidgets.ts      +refetchOne, fetchingIds, lastRender merge (research R8)
libs/warroom-ui/src/warroom/hooks/useLiveWidgets.merge.test.ts  +lastRender cases
libs/warroom-ui/src/warroom/hooks/useWidgetDetail.ts     NEW  useQuery over getWidgetDetail
libs/warroom-ui/src/warroom/state/warroomStore.ts        +composerPrefill/prefillComposer, jumpToSeq/jumpTo (research R7, R4)
libs/warroom-ui/src/warroom/Composer.tsx                 consumes prefill on mount and change; focuses input
libs/warroom-ui/src/warroom/ChatStream.tsx               consumes jumpToSeq (scroll to [data-seq])
libs/warroom-ui/src/warroom/CanvasPanel.tsx              menu wiring, info state, split row, hidden filter, protected exclusion
libs/warroom-ui/src/warroom/CanvasToolbar.tsx            +hidden (n) control
libs/warroom-ui/src/warroom/warroom.css                  +.wr-canvas-split, .wr-info, toolbar hidden control
libs/warroom-ui/src/api/warroom.ts                       +getWidgetDetail

apps/web/src/pages/WarRoomPage.tsx                 ?widget= captured in a useState initializer (before the mount-time URL rewrite at :171), resolved after events load → flashWidget / notice; passes refetchOne/fetchingIds
apps/web/src/app/warroomUiHost.ts                  webBase: () => window.location.origin
libs/warroom-ui/src/host.ts                        +webBase?: () => string | undefined
apps/edge/src/panel/ui/org-host.ts (or App.tsx)    webBase: () => status.config.webBase
apps/web/test/e2e/widget-menu.e2e.ts               NEW  (research R10)
apps/edge/src/panel/ui/pages/IncidentPage.tsx      pass the same new CanvasPanel props (no other change)
apps/docs/src/pages/reference/Widgets.tsx          one paragraph + screenshot: the menu and the info view
```

**Structure Decision**: everything user-facing goes into `libs/warroom-ui` because both hosts compose
it (`apps/edge/src/panel/ui/pages/IncidentPage.tsx:1-16` states it mirrors `WarRoomPage` panel for
panel). The only host-specific code is reading `?widget=` (web) and supplying `webBase`.

## Phases

**Phase A, foundations (no visible change yet)**: contracts schema + fold + endpoint + client
function; `statusOf` extraction with its tests; `flattenWidgetData`/`toCsv`; `canvasHidden` state;
`WidgetVM.lastRender` in `mergeLiveWidgets`; `ds/Menu`, `ds/SidePanel`, `useMediaQuery` with unit tests.

**Phase B, the card (US1)**: `WidgetCard` face reduction, dot, `WidgetMenu`, `CanvasPanel` wiring
(Expand moves into the menu; `CardActions` stays for artifacts), CSS for hover handle and the menu.

**Phase C, the info view (US2)**: `WidgetInfoPanel`, `useWidgetDetail`, split row and overlay fallback,
timeline seq links, CSV download.

**Phase D, refresh one (US3)**: `refetchOne`/`fetchingIds` through the page and the Edge page.

**Phase E, link / ask / hide (US4)**: `?widget=` handling, `prefillComposer`, toolbar hidden control,
protected exclusion.

**Phase F, verification**: lint, typecheck, unit, the Playwright walkthrough in both themes,
`verification.md`, docs paragraph, PR to `dev`.

## Complexity Tracking

No constitution violations; nothing to justify.
