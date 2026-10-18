# Implementation Plan: UI overhaul (fit, focus and text)

**Branch**: `20261018-ui-overhaul` | **Date**: 2026-10-18 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20261018-ui-overhaul/spec.md`

## Summary

Make every signed-in page fit 390, 1024, 1366 and 1440 px, give each view one primary action, and
move non-mandatory text into an info tooltip, as the review in `review/` measured and specified. The
approach is system first: shared design-system pieces (Tooltip, InfoTip, Popover, Drawer, Tabs,
EmptyState, Field/Choice/Notice, DataTable, PageHeader v2, SettingsLayout) on three Radix UI overlay
primitives rendered in place (research R1), a navigation rail that follows the screen (R2), and a war
room whose split is sized by the room rather than the window (R3). Page work then mostly deletes. Two
existing read endpoints gain optional, backward-compatible query parameters (incident list status and
search, R8; audit routine filter, R7). No table, event or migration changes.

| Phase | PR | Stories | Size |
|---|---|---|---|
| 0 Hotfixes | 1 | US1, US5 | S |
| 1 Foundations (components, tokens, shell) | 2 | US1, US2 | L |
| 2 War room | 3 | US1, US3 | L |
| 3 Home, incidents, declare | 4 | US4 | M |
| 4 Setup and settings | 5 | US5, US2 | L |
| 5 Knowledge, postmortem, sign-in | 6 | US6, US2 | M |

## Technical Context

**Language/Version**: TypeScript 5, React 18.3 (SPA `apps/web` on Vite 5; libraries `libs/warroom-ui`,
`libs/org-ui`); NestJS core-api for the two query parameters.
**Primary Dependencies**: existing React, TanStack Query, zustand, `@dnd-kit/sortable`; new
`@radix-ui/react-tooltip@1.2.16`, `@radix-ui/react-popover@1.1.23`, `@radix-ui/react-dialog@1.1.23` (R1).
**Storage**: localStorage for per-person UI preferences (rail mode, room split); the incident list
filter lives in the URL. No database change.
**Testing**: Jest 29 + ts-jest, node environment, `react-dom/server` string renders, no jsdom
(`libs/warroom-ui/jest.config.ts`). Overlay content renders in place so open states string-render
(R1). Pure functions carry the interaction rules. core-api Jest unit specs; one Testcontainers list
test run locally. Local Playwright audit per phase (R11). CI runs lint, typecheck and unit tests of
affected projects.
**Target Platform**: evergreen browsers; the Landfall Edge macOS app renders the same org pages and room
components from source (R14).
**Project Type**: web application (SPA + shared UI libraries + NestJS API).
**Performance Goals**: no added request per row; rail and split recompute on resize through a
ResizeObserver and `matchMedia`, one measurement per frame.
**Constraints**: suggest-only remediation, comms approval gate and admission governance unchanged
(FR-032); keyboard and screen-reader access must not regress (FR-033); spec 639 keeps the category
badge in incident lists (R8); no page-level horizontal scroll at 390 px (WCAG 1.4.10); the Edge
`no-prose.spec.tsx` rule (prose inside `[data-explains]` or `[data-content]`).
**Scale/Scope**: about 40 screens, about 130 source files across six phases.

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | Overlay behaviour adopted from Radix UI, alternatives in research R1; only thin wrappers and Tabs are written; `ds/Menu.tsx`, `ds/useElementWidth.ts` and `lib/severity.ts` are reused (R15). |
| II. Security & tenant isolation | PASS | No new routes or tables. The new optional params narrow existing guarded queries: `GET /o/:slug/incidents` (tenant predicate, `incidents.service.ts:872-874`) and `GET /o/:slug/audit` (`SessionAuthGuard`, owner/admin and tenant in `AuditQueryService`). |
| III. Stateless & N-up safe | PASS | No background work; new state is per-browser UI preference. |
| IV. Event-sourced truth & provenance | PASS | No events added or changed. Merging Status into Comms is presentation; the outbound ledger and approval events are untouched. |
| V. Suggest only, one approval | PASS | No approve or execute control added; the comms gate becomes a visible state (Not sent / Sent, R5); the suggest-only line stays visible whenever a suggestion exists (FR-011); the stage control stays forward-only (R4). |
| VI. Monorepo & NestJS | PASS | Code in `apps/web`, `apps/edge`, `apps/core-api`, `libs/warroom-ui`, `libs/org-ui`, `libs/contracts`. No CLI change. |
| VII. Spec-driven, test-backed | PASS | Contracts in `contracts/`; `ListIncidentsQuerySchema` updated with the code; unit tests for every pure rule (split, rail mode, severity order, ended statuses, audit sentences and routine filter, incident filter); string-render tests for each new component made possible by in-place rendering (R1); local audit per phase. |

**Integration Definition of Done**: not applicable; no integration is added or materially changed.

**Post-design re-check (after Phase 1)**: unchanged.

**Mandatory senior design review** (constitution v1.3.0): run 2026-10-18 by Fable, `senior-review.md`.
25 findings (5 MUST-FIX, 12 SHOULD-FIX, 8 NOTE); all MUST-FIX and SHOULD-FIX folded into research.md
(each revision tagged SR-n), this plan, spec.md, data-model.md and contracts/. None deferred.

## Project Structure

### Documentation (this feature)

```text
specs/20261018-ui-overhaul/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md, senior-review.md
├── contracts/ (ui-components.md, routes-and-aliases.md, api-query-params.md)
├── review/                  # evidence: notes, reviewer reports, before screenshots
├── screenshots/phase-N/     # after screenshots and audit report per phase
└── tasks.md
```

### Source code by phase

Line numbers are from `cdd592e0`.

**Phase 0, hotfixes**
- `apps/web/src/styles.css`: `.muted.small` (lines 74-77) drops `word-break: break-all` for
  `overflow-wrap: break-word`; radios join the checkbox width exemption (lines 106-108).
- `libs/warroom-ui/src/warroom/state/chatLayout.ts`: `fitChatWidth(px, roomWidth)` (replaces
  `clampChatWidth`, lines 26-29), `CHAT_MAX_WIDTH` 560, `ratio` in the stored layout;
  `RoomPanel.tsx` measures its `parentElement` (the `.wr-body`) instead of `window.innerWidth`
  (lines 362, 372) and publishes `roomWidth` to the store; `warroom.css` `.wr-room` 340/560
  (lines 406-407) and `.wr-canvas` floor 420 px (lines 1125-1127). Both hosts benefit:
  `apps/web/src/pages/WarRoomPage.tsx` and Edge `apps/edge/src/panel/ui/pages/IncidentPage.tsx`.
- `libs/warroom-ui/src/warroom/StageControl.tsx:44`: no advance for resolved rooms.
- `libs/org-ui/src/features/integrations/IntegrationsPanel.tsx:65`: nothing preselected;
  `integrations.css:170-171`: the detail stacks below the catalog under 900 px.
- `libs/org-ui/src/features/org/org.css`: settings tab row scrolls with edge fades (stopgap).
- `libs/org-ui/src/pages/OrgDashboardPage.tsx:196`: severity counts sorted with `lib/severity.ts`.
- Confirmations: `admin/MaintenanceWindowsConfig.tsx:241`, `settings/ConnectedAssistants.tsx:111`,
  `settings/ApiKeys.tsx:113`.
- `features/grandbo/GrandboPage.tsx:168-169`: read `q` so Resources' link applies its search.
- `apps/web/src/pages/ConnectAssistantPage.tsx:228`: signed-out button passes `returnTo`.
- Dark `--t3` measured against dark `--bg` and raised if under 4.5:1 (`tokens.css:43`).
- Tests to update: `chatLayout` unit test (new function), `StageControl.test.tsx`, any
  `IntegrationsPanel` test relying on the preselected provider.

**Phase 1, foundations** (`libs/warroom-ui/src/ds/` unless noted; exported from `ds/index.ts`)
- Dependencies: the three Radix packages in `libs/warroom-ui/package.json` and `apps/web/package.json`.
- New: `breakpoints.ts`, `Tooltip.tsx` (+ `TooltipRoot`, self-providing), `InfoTip.tsx` (on Popover),
  `Popover.tsx`, `Drawer.tsx`, `Tabs.tsx`, `EmptyState.tsx`, `Field.tsx`, `Choice.tsx`, `Notice.tsx`,
  `DataTable.tsx`. All overlay content in place, InfoTip/Popover content with `data-explains`.
- Changed: `Button.tsx` (`Button`, `LinkButton`, `IconButton` become `forwardRef`; `IconButton`
  requires `label`; disabled is a dashed outline, not a faded fill), `Modal.tsx` on Radix Dialog in
  place (focus trap, focus return, `label`), `lib/severity.ts` (tone per level, sort helper; `Badge.tsx`
  `severityTone` uses it), `tokens.css` (type scale, spacing, amber `--warn`, `--page-max`), `ds.css`.
- `TooltipRoot` mounted in `apps/web/src/App.tsx` and `apps/edge/src/panel/ui/App.tsx`.
- `Modal` call sites gain `label` where the title is not a string: `ScimSettings`, `ApiKeys`,
  `DeclareIncidentDialog`, `UploadArchitectureDocModal`, `AgentShareDialog`, `CanvasPanel`,
  `ShareIncidentDialog`, `CardActions`, `ConnectAssistantAction`, web `OrgSwitcher`, Edge `Settings.tsx`
  and `AttachSheet.tsx`.
- `libs/org-ui/src/features/shared/PageHeader.tsx` v2 (`info`, `primary`, `secondary` tuple,
  `overflow`; `actions` kept as a pass-through for one release) plus `SectionHeader.tsx`,
  `SettingsLayout.tsx`, `SaveBar.tsx`.
- Shell (`apps/web/src/shell/`): `railWidth.ts` (auto/expanded/collapsed, boot-time room sniff from
  `location.search`, pure `resolveRailExpanded`), `AppRail.tsx` (groups, avatar Menu with Your
  settings, theme, switch organization, sign out; `matchMedia` listener; `inRoom` from
  `App.tsx:241`/`railSection.ts`; phone bar of four plus More sheet), `shell.css` (`100dvh`, phone bar,
  `.shell-main` bottom padding).
- `apps/web/scripts/ui-audit/` committed (R11).
- Tests to update: `AppRail.test.tsx` (lines 26-39, 82, 88: links, icon count, "Your settings"); the
  two files asserting "Collapse sidebar"; `Badge`/severity tests; any test rendering `IconButton`
  without a label (`RoomBar.tsx` is the one call site).

**Phase 2, war room** (`libs/warroom-ui/src/` unless noted)
- Layout: `warroom/RoomPanel.tsx`, `apps/web/src/pages/WarRoomPage.tsx`, Edge `IncidentPage.tsx`, new
  `warroom/RoomPaneSwitch.tsx`, `warroom/warroom.css` (one-pane mode below 880 px of room width,
  replacing the 860 and 700 px blocks; `.wr-root { bottom }` follows the phone bar), `shell.css` (no
  global phone bar inside a room).
- Header: `warroom/WarRoomHeader.tsx`, new `warroom/StatePill.tsx` (severity, forward-only stage,
  classification, recovered-alert item), Share into the People popover (`RoomBar.tsx`) and ⋯; fits
  828 px.
- De-duplication: `CanvasPanel.tsx:799-809`, `ChatStream.tsx:1305`, the Status banner Resolve.
- Canvas: `CanvasToolbar.tsx` becomes a time chip and ⋯ in the tab strip, hidden without a live widget;
  byline removed (`CanvasPanel.tsx:52-57`); `shared/IncidentSubTabs.tsx` count badges, no helper notes.
- Widgets: `widgets/WidgetCard.tsx` (`--wg-flex`, visible flagged and stale tags, one-button error card),
  `widgets/widgets.css` (container queries, prose font, `.wg-log` cap and fade),
  `widgets/SuggestionsCard.tsx` (no "n/a" lines).
- Chat: `Composer.tsx`, `RoomBar.tsx` (Filter and voice into ⋯).
- Room tabs: `libs/org-ui/src/pages/CommsPage.tsx` (Draft and Sent views, Not sent chip,
  `StatusUpdates` moved in), `StatusPage.tsx` becomes a thin wrapper rendering Comms' Sent view;
  `IncidentSubTabs.tsx` tab set without Status; `navigation.ts` keeps `status` as an alias building the
  Comms href; web `routes.ts:41, 98`, `App.tsx:167-175`, `railSection.ts:31`,
  `features/contact/useContactPrompt.ts:62`; Edge `App.tsx:525`, `navigation.ts:62`;
  `governance/ContextHeader.tsx` counts once.
- Tests to update: `WarRoomHeader.test.tsx` (46-49, 73-83), `StageControl`, `SeverityControl`,
  `CategoryOverrideControl`, `ResolveControl` tests where markup moves, `StatusPage.test.tsx` (moves to
  Comms), Edge `incident-page.spec.tsx` (25, 63, 84), `no-prose.spec.tsx` (35), `org-pages.spec.tsx`
  (26), and tests containing "Start investigation" (10 files), "incident window" (9), "Blast radius"
  (4), "Share arrangement" (2), "Beacon's widgets" (2), "Mention @Beacon", "Drafted from the room",
  "not refreshed yet", "Advance to".

**Phase 3, daily pages**
- `libs/contracts/src/`: `ENDED_INCIDENT_STATUSES` (new export), `dto/incidents.ts` (`status`, `q`).
- `apps/core-api/src/incidents/incidents.service.ts` and `incidents.controller.ts` (R8, case-insensitive
  ended match); unit spec for the `where` builder; a `status`/`q` case in
  `test/integration/incidents-list.integration-spec.ts` (run locally).
- `libs/warroom-ui/src/api/incidents.ts` (`listIncidents` options).
- `libs/org-ui/src/features/org/overviewModel.ts` (`isOpenIncident` consumes the list; a test asserts
  agreement with `incidentEnd.isEndedStatus`), `OrgDashboardPage.tsx` and `OverviewPanels.tsx` (Home),
  the incident list as a `DataTable` keeping `CategoryBadge` (quiet unclassified state), filter and
  search in the URL, `features/org/DeclareIncidentDialog.tsx`.
- Tests to update: "Replay the guided demo", `DeclareIncidentDialog.test.tsx`, Overview and incident
  row tests.

**Phase 4, setup and settings** (`libs/org-ui/src/` unless noted)
- Integrations: `features/integrations/*` (one catalog, Drawer detail, field help to InfoTips),
  `features/marketplace/*` (switch in the detail, `UninstallRefused` shown), `features/vendor-status/*`.
- On-call: `features/oncall/OnCallTab.tsx` and panels (sub-tabs, Drawers, Source chip).
- Settings: `pages/OrgDashboardPage.tsx` (SettingsLayout, aliases, Members default), `members/*`
  (people table, invite dialog), `features/settings/SecurityPanel.tsx` and children,
  `admin/GuestJoinConfig.tsx`, `admin/MaintenanceWindowsConfig.tsx`, `admin/AdmissionPolicyConfig.tsx`
  and siblings, `features/workflows/WorkflowSettings.tsx`, `admin/BeaconSettings.tsx` +
  `features/settings/InstructionsSettings.tsx`, `features/settings/AuditLogPanel.tsx` + `api/audit.ts` +
  core-api `audit/audit.controller.ts` and `audit-query.service.ts` (`ROUTINE_AUDIT_TARGET_SUFFIXES`,
  list and export), `features/settings/SettingsManagedByAdmins.tsx`.
- Your settings: `ProfileSettings.tsx`, `ContactSettings.tsx` + `contact/ContactForm.tsx` (dnd-kit),
  `ConnectedAssistants.tsx`, `ApiKeys.tsx`.
- Tests to update: "Marketplace" (11 files), `MarketplacePanelView.test.tsx`, "Vendor Status Watch is
  not turned on" (2), "Test validates live", "Automatically queried when", "Move up/Move down" (3),
  "Your settings" (17, those not already updated in Phase 1), audit query service spec.

**Phase 5, knowledge, postmortem and sign-in**
- `features/grandbo/GrandboPage.tsx` (view parsing, `onOpenArchitecture` navigates), `SecondBrainMap.tsx`,
  `ImprovementsList.tsx`, `wiki/*`, `VaultActions.tsx`, `LearningReviewSection.tsx`;
  `features/architecture-map/ArchitectureMapPage.tsx` (Graph view, `view=` param), `BusinessProcessesBody.tsx`;
  `features/resources/ResourcePage.tsx`.
- `pages/PostmortemPage.tsx` grouped (Summary open; Record and Governance trail collapsed).
- `apps/web/src/features/auth/*`, `apps/web/src/pages/*` (reset, verify, redeem, consent),
  `apps/web/src/onboarding/*`, `apps/web/src/invitations/AcceptInvite.tsx`; dead `OrgPicker` and
  `OrgAuthGate` removed. The CLI handoff page changed in #2391 the same day; re-read it before editing.
- Tests to update: "How to read this", `apps/web/test/e2e/org-memory.e2e.ts:818`, wiki and vault tests
  that assert moved markup, auth page tests asserting removed subtitles.

**Structure Decision**: existing monorepo layout; design-system pieces in `libs/warroom-ui/src/ds`
(imported by `apps/web` and the Edge panel); org-level layouts in `libs/org-ui/src/features/shared`.

## Verification per phase

1. `pnpm nx affected -t lint typecheck test --base=origin/dev` green locally.
2. Local stack (quickstart.md): core-api on 3002, web from this worktree on 5174, harness org seeded.
3. `apps/web/scripts/ui-audit` at 390, 1024, 1366 and 1440 for the phase's routes; screenshots and
   `report.json` into `screenshots/phase-N/` and the PR body.
4. Shared-UI phases (1, 2, and any touching org pages): `pnpm nx run edge:test` and
   `pnpm nx run edge:build` locally.
5. After merge: the deploy run succeeds (`gh run list --workflow deploy-aws-dev.yml`), then a live check
   on app.landfalls.ai with the Chrome iframe recipe.

## Deferred (recorded, not silently dropped)

- Commander and responder columns in the incident list: no data on the list response (R8).
- A server-side readable label column for the audit log (R7).
- Docs site screenshots of changed pages go stale; refresh is a follow-up docs PR.
- Members role changes: no route exists (`members.controller.ts` has only GET); the people table is
  read-only plus invitations.
- Removing `status` from the `WarRoomRoutes` host contract: kept as an alias for one release (R5).

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| Three new runtime dependencies (Radix tooltip, popover, dialog) | Accessible overlays with focus management, dismiss layers and positioning | Hand-rolling repeats solved, accessibility-critical behaviour (R1) |
| Two optional query params on existing endpoints | Filtering a cursor-paged list must happen on the server | Client filtering shows partial results and empty pages (R7, R8) |
