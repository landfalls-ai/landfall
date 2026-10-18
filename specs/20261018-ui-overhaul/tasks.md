# Tasks: UI overhaul (fit, focus and text)

**Input**: `specs/20261018-ui-overhaul/` (spec.md, plan.md, research.md, data-model.md, contracts/,
quickstart.md, senior-review.md)
**Tests**: included. The constitution requires test-backed delivery; each pure rule gets a unit test,
each new component a string-render test, and existing tests that pin changed markup are updated in
the same task that changes it.

Delivery is one pull request per phase below (plan.md "Summary"), merged in order. Line numbers are
from `cdd592e0`; re-read before editing, other merges may have moved them.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1 fit, US2 text, US3 war room focus, US4 daily pages, US5 setup and settings,
  US6 knowledge and sign-in

---

## Phase 1: Setup

- [x] T001 Commit the measurement script already in the worktree: `apps/web/scripts/ui-audit/audit.mjs`, `measure.mjs`, `routes.json` (research R11), and record the local baseline numbers in `specs/20261018-ui-overhaul/screenshots/baseline/report.json`
- [x] T002 Add `@radix-ui/react-tooltip@1.2.16`, `@radix-ui/react-popover@1.1.23`, `@radix-ui/react-dialog@1.1.23` (exact versions) to `libs/warroom-ui/package.json` and `apps/web/package.json`; `pnpm install`; confirm `pnpm-lock.yaml` resolves only those versions (lands with PR 2)

---

## Phase 2: Hotfixes (PR 1) — US1, US5

**Goal**: remove the bugs that break fit or safety today without new components.
**Independent test**: quickstart §4 "Phase 0" walk; audit shows no mid-word breaks.

- [x] T003 [P] [US1] In `apps/web/src/styles.css` replace `word-break: break-all` on `.muted.small` (lines 74-77) with `overflow-wrap: break-word`, and add `input[type='radio']` to the width exemption beside `input[type='checkbox']` (lines 106-108)
- [x] T004 [P] [US1] In `libs/warroom-ui/src/warroom/state/chatLayout.ts` add pure `fitChatWidth(requestedPx, roomWidth)` clamping to `[340, min(560, roomWidth - 420)]`, set `CHAT_MAX_WIDTH` to 560, add optional `ratio` to `ChatLayout` with legacy `width` conversion helpers; keep `clampChatWidth` as a deprecated wrapper only if another caller exists; update its unit test (`chatLayout.test.ts` or the existing spec) with cases for 828, 1024, 1244 and 1724 px rooms
- [x] T005 [US1] In `libs/warroom-ui/src/warroom/RoomPanel.tsx` measure the panel's `parentElement` (the host's `.wr-body`) with a ResizeObserver (pattern of `ds/useElementWidth.ts`) instead of `window.innerWidth` at lines 362 and 372, publish `roomWidth` to the warroom store, and apply `fitChatWidth`; in `warroom.css` set `.wr-room` min/max to 340/560 (lines 406-407) and give `.wr-canvas` `min-width: 420px` when the room is two-pane (lines 1125-1127)
- [x] T006 [P] [US3] In `libs/warroom-ui/src/warroom/StageControl.tsx` (line 44) return no advance control for a resolved room as well as an archived one (accept a `resolved`/`ended` prop from `WarRoomHeader.tsx` using `lib/incidentEnd.ts` `isEndedStatus`); update `StageControl.test.tsx`
- [x] T007 [P] [US1] In `libs/org-ui/src/features/integrations/IntegrationsPanel.tsx` remove the `?? providers[0]` fallback (line 65) so nothing is selected on load and the detail column renders only when a provider is chosen; in `integrations.css` (lines 170-171) let the detail stack below the catalog under 900 px instead of overlaying it
- [x] T008 [P] [US1] In `libs/org-ui/src/features/org/org.css` make `.od-tabs` scroll horizontally with edge fades and scroll the active tab into view in `libs/org-ui/src/pages/OrgDashboardPage.tsx` (stopgap until SettingsLayout)
- [x] T009 [P] [US4] In `libs/org-ui/src/pages/OrgDashboardPage.tsx` (line 196) sort severity counts SEV1 to SEV4 using `INCIDENT_SEVERITIES` from `libs/warroom-ui/src/lib/severity.ts`, unknown last; add a unit test for the sort helper
- [x] T010 [P] [US5] Add a confirm step before deleting a maintenance window (`libs/org-ui/src/admin/MaintenanceWindowsConfig.tsx:241`), revoking a connected assistant (`libs/org-ui/src/features/settings/ConnectedAssistants.tsx:111`) and revoking an API key (`libs/org-ui/src/features/settings/ApiKeys.tsx:113`), reusing the inline "Confirm delete" pattern from `ArchitectureMapPage.tsx`; add render tests for the confirm state
- [x] T011 [P] [US6] In `libs/org-ui/src/features/grandbo/GrandboPage.tsx` (lines 168-169) read `q` from the URL into the search field so Resources' "Search the second brain" link applies; fix that link's label to "Company second brain" in `libs/org-ui/src/features/resources/ResourcePage.tsx`
- [x] T012 [P] [US6] In `apps/web/src/pages/ConnectAssistantPage.tsx` (line 228) make the signed-out sign-in button pass `returnTo` back to the consent URL, as `CliAuthHandoff.tsx` does
- [x] T013 [P] [US1] Measure dark `--t3` (`libs/warroom-ui/src/ds/tokens.css:43`) against the dark `--bg`; raise it to at least 4.5:1 if below
- [x] T014 [US1] Verify Phase 0: `pnpm nx affected -t lint typecheck test --base=origin/dev`, `pnpm nx run edge:test`, audit at 390/1024/1440 into `specs/20261018-ui-overhaul/screenshots/phase-0/`, quickstart §4 walk; open PR 1

---

## Phase 3: Foundations (PR 2) — blocking for every later phase

**Goal**: the shared pieces every page fix needs, and a shell that gives width back.
**Independent test**: string-render tests for each component; rail icons at 1024 and expanded at
1440; explicit expand survives reload; phone bar four plus More; InfoTip by hover, Tab and tap.

### Components (`libs/warroom-ui/src/ds/`, exported from `ds/index.ts`)

- [x] T015 Convert `Button`, `LinkButton` and `IconButton` in `libs/warroom-ui/src/ds/Button.tsx` to `React.forwardRef` with the same props; make `IconButton`'s `label` required (sets `aria-label` and a Tooltip); replace the faded disabled style in `ds.css` (lines 43-46) and the global submit rule in `apps/web/src/styles.css` with a dashed-outline disabled style; update the one `IconButton` call site in `libs/warroom-ui/src/warroom/RoomBar.tsx`; add a test that a ref reaches the DOM element
- [x] T016 [P] Add `libs/warroom-ui/src/ds/breakpoints.ts` (phone 720, compact 1280, regular 1600) with `isPhone/isCompact` helpers and a test
- [x] T017 [P] Add `libs/warroom-ui/src/ds/Tooltip.tsx` (Radix Tooltip, content in place, self-providing when no `TooltipRoot` context is present) and `TooltipRoot`; string-render tests: standalone render does not throw, `defaultOpen` content appears with `role="tooltip"`
- [x] T018 [P] Add `libs/warroom-ui/src/ds/Popover.tsx` (Radix Popover, content in place, `data-explains` on content, `label` for the trigger) with tests
- [x] T019 Add `libs/warroom-ui/src/ds/InfoTip.tsx` on Popover: 16 px "i" button with 24 px hit area (44 px under `pointer: coarse`), hover-intent open (300 ms, mouse only), focus open, click pins, Esc closes and returns focus, hoverable content, `learnMore` link, `data-explains`; tests for markup (`aria-label`, `aria-expanded`) and the pure hover-intent reducer
- [x] T020 [P] Add `libs/warroom-ui/src/ds/Drawer.tsx` (Radix Dialog in place, end placement, sizes sm 420/md 520/lg 720, sticky footer, full-screen sheet under 720 px) with tests
- [x] T021 Rebuild `libs/warroom-ui/src/ds/Modal.tsx` on Radix Dialog rendered in place (focus trap, focus return, Esc and overlay close, `label` when `title` is not a string) keeping today's props; update call sites lacking a string title: `ScimSettings`, `ApiKeys`, `DeclareIncidentDialog`, `UploadArchitectureDocModal`, `AgentShareDialog`, `CanvasPanel`, `ShareIncidentDialog`, `CardActions`, `ConnectAssistantAction`, `apps/web/src/shell/OrgSwitcher.tsx`, `apps/edge/src/panel/ui/.../Settings.tsx` and `AttachSheet.tsx`; keep `DeclareIncidentDialog.test.tsx` and `AgentShareDialog.test.tsx` green
- [x] T022 [P] Add `libs/warroom-ui/src/ds/Tabs.tsx` (line and segmented variants, link mode with `aria-current`, tablist mode with roving tabindex, `overflow="scroll"` with edge fades and active-into-view, `overflow="more"` into a Menu); unit-test the pure `nextTabIndex` and render both modes
- [x] T023 [P] Add `libs/warroom-ui/src/ds/EmptyState.tsx` (title, hint at most 120 characters enforced by a test, action, compact) with tests
- [x] T024 [P] Add `libs/warroom-ui/src/ds/Field.tsx`, `Choice.tsx` (control and label on a `20px 1fr` grid) and `Notice.tsx` (icon plus one line, info/warning/danger) with tests
- [x] T025 [P] Add `libs/warroom-ui/src/ds/DataTable.tsx` (columns with priority 1-3, row click, row actions in a `Menu` in the last column always visible on coarse pointers, empty state, container queries hiding priority-3 under 640 px and stacking under 480 px, own horizontal scroll) with tests
- [x] T026 [P] Extend `libs/warroom-ui/src/lib/severity.ts` with a tone per level (SEV1 red filled, SEV2 amber filled, SEV3 outline, SEV4 dim) and `sortBySeverity`; make `ds/Badge.tsx` `severityTone` use it; add the amber `--warn` token pair to `tokens.css`; update Badge/severity tests
- [x] T027 [P] Add the type scale (11/12/13/15/18/28), spacing and `--page-max: 1600px` tokens to `libs/warroom-ui/src/ds/tokens.css` and document them in its header comment

### Org layouts (`libs/org-ui/src/features/shared/`)

- [x] T028 Extend `PageHeader.tsx` to v2 (`info`, `primary`, `secondary` as a two-item tuple, `overflow` Menu items; keep `actions` as a pass-through) and add `SectionHeader.tsx` (h2, InfoTip, one action); update its three call sites only where needed; tests
- [x] T029 [P] Add `SettingsLayout.tsx` (grouped section nav, menu button under 960 px of content) and `SaveBar.tsx` (sticky, shown only when dirty) with tests

### Shell (`apps/web/src/shell/`)

- [x] T030 Rewrite `railWidth.ts`: modes `auto | expanded | collapsed` on the existing `landfall.railExpanded` key (`'1'`, `'0'`, `'auto'`), pure `resolveRailExpanded(stored, viewportWidth, inRoom)`, boot-time room sniff from `location.search` (`warroom`, `context`, `postmortem`, `comms`, `status`) used by `apps/web/src/main.tsx:31`; unit tests for the resolution table in data-model.md
- [x] T031 Update `AppRail.tsx`: `inRoom` prop derived in `apps/web/src/App.tsx` (line 241) from the route, a `matchMedia` listener for 720/1280/1600 px, groups (Operate, Know, Admin), an avatar `Menu` (Your settings, theme, switch organization, sign out), icon-rail labels as Tooltips, and under 720 px a phone bar of Home, Incidents, On-call and More (a bottom-sheet Drawer with the rest); mount `TooltipRoot` in `apps/web/src/App.tsx` and `apps/edge/src/panel/ui/App.tsx`
- [x] T032 Update `shell.css` for the phone bar (48 px targets, `100dvh`, `.shell-main` bottom padding, `.wr-root` bottom offset in `libs/warroom-ui/src/warroom/warroom.css:29-33`) and rewrite `AppRail.test.tsx` (lines 26-39, 82, 88) plus the two tests asserting "Collapse sidebar"
- [x] T033 Verify Phase 1: affected lint/typecheck/test, `edge:test`, `edge:build`, audit at 390/1024/1366/1440 into `screenshots/phase-1/`, quickstart §4 walk; open PR 2

---

## Phase 4: War room (PR 3) — US3, US1

**Goal**: the room fits every width and shows one obvious next action.
**Independent test**: quickstart §4 "Phase 2"; SC-003, SC-004, SC-005 measured.

### Layout

- [ ] T034 [US1] Add `libs/warroom-ui/src/warroom/RoomPaneSwitch.tsx` (Chat, Canvas, Context, More; at the bottom on phones, under the header from 720 px) and one-pane mode below 880 px of `roomWidth` in `apps/web/src/pages/WarRoomPage.tsx` and Edge `apps/edge/src/panel/ui/pages/IncidentPage.tsx`; sticky composer in the Chat pane; in `warroom.css` replace the 860 px (lines 1406-1410) and 700 px (2333-2353) blocks; hide the global phone bar inside a room (`apps/web/src/shell/shell.css`); tests for the pure mode function
- [ ] T035 [US1] Rail collapses to icons inside a room below 1600 px via `inRoom` (T030/T031), not persisted; verify `landfall.railExpanded` is unchanged after leaving

### Header

- [ ] T036 [US3] Add `libs/warroom-ui/src/warroom/StatePill.tsx`: a Popover (in place) showing "SEV3 proposed · Triggered" while open and the status once ended, hosting `SeverityControl`, forward-only stage list (only the next stage enabled) and `CategoryOverrideControl`, plus the recovered-alert item; tests
- [ ] T037 [US3] Rework `libs/warroom-ui/src/warroom/WarRoomHeader.tsx` to one row `[back] id · title [state pill] timer [votes] [Resolve|Reopen] [Start investigation] [⋯]` fitting 828 px; Start investigation's optional "what do you suspect?" field opens in a Popover; Share moves to the People popover in `RoomBar.tsx` and to ⋯; rewrite `WarRoomHeader.test.tsx` (lines 46-49, 73-83) and adjust `SeverityControl`, `CategoryOverrideControl`, `ResolveControl` tests where markup moves
- [ ] T038 [P] [US3] Remove duplicate actions: the empty-canvas Start in `CanvasPanel.tsx` (799-809), the chat sentence in `ChatStream.tsx` (1305), the Resolve in the Status banner; update tests containing "Start investigation" (10 files) and "Press Start investigation"

### Canvas and widgets

- [ ] T039 [US3] Replace `CanvasToolbar.tsx` with a time chip (`Incident window · live 15s`, Popover with presets, custom range, live, interval and status line) and a refresh icon in the tab strip's trailing slot plus a ⋯ Menu (Compact, Share arrangement, Hidden widgets), rendered only when a live widget exists; remove the byline (`CanvasPanel.tsx:52-57`); count badge on the Canvas tab in `shared/IncidentSubTabs.tsx`; remove the tab-strip helper notes; update tests containing "incident window" (9), "Share arrangement" (2), "Beacon's widgets" (2), "not refreshed yet"
- [ ] T040 [P] [US3] In `widgets/WidgetCard.tsx` and `widgets/widgets.css`: `--wg-flex` instead of inline flex basis, wall container queries (1/2/3/4 columns at 440/760/1100), UI font for prose bodies, `.wg-log` cap `min(40vh, 320px)` with a fade, one-button error card ("Source not read", reason, Try again; Ask Beacon in the card menu), visible tags for flagged and stale; tests
- [ ] T041 [P] [US3] In `widgets/SuggestionsCard.tsx` hide "Blast radius: n/a" / "Undo: n/a" and "nothing evidence-backed" for no-action suggestions while keeping the suggest-only line whenever a suggestion exists; update tests containing "Blast radius" (4)

### Chat

- [ ] T042 [P] [US3] In `Composer.tsx` set the placeholder to "Message the room, @ to mention", remove the second collapse chevron, show the try chip only on an empty stream, and move the footer sentence into an InfoTip beside +; in `RoomBar.tsx` fold Filter and voice into ⋯ (voice only during a session); update tests containing "Mention @Beacon"

### Room tabs

- [ ] T043 [US3] Merge Status into Comms: `libs/org-ui/src/pages/CommsPage.tsx` gains Draft and Sent views, a Not sent / Sent chip on the draft, the `StatusUpdates` list and its test (from `StatusPage.test.tsx:14-30`), no duplicate title or footer, the no-channel warning kept with a test; `StatusPage.tsx` becomes a thin wrapper rendering Comms' Sent view; the recovered-alert line moves to a Notice at the top of the canvas and the state pill
- [ ] T044 [US3] Tab set and routes: `IncidentSubTabs.tsx` renders four tabs (`status` kept in `IncidentTab` as an alias); `libs/warroom-ui/src/navigation.ts` builds the Comms href for `status`; web `apps/web/src/app/routes.ts:41, 98`, `App.tsx:167-175`, `shell/railSection.ts:31`, `libs/org-ui/src/features/contact/useContactPrompt.ts:62`; Edge `apps/edge/src/panel/ui/App.tsx:525` and `navigation.ts:62`; update both Jest setups and Edge specs `incident-page.spec.tsx` (25, 63, 84), `no-prose.spec.tsx` (35), `org-pages.spec.tsx` (26)
- [ ] T045 [P] [US3] `libs/warroom-ui/src/governance/ContextHeader.tsx`: drop the counts line duplicated by the filter chips, times-in-UTC into a column tooltip, "No agents joined" into the People popover, Governance settings link to Settings
- [ ] T046 [US3] Verify Phase 2: affected tests, `edge:test`, `edge:build`, audit room routes at 390/1024/1366/1440 (empty and populated room) into `screenshots/phase-2/`; check SC-003 (canvas ≥ 420 px or one-pane for any saved width), SC-004 (first widget in top 15% at 1440x900), SC-005 (≤ 15 controls in an empty room); open PR 3

---

## Phase 5: Daily pages (PR 4) — US4

**Goal**: Home leads with what is open; the incident list reads at a glance.
**Independent test**: quickstart §4 "Phase 3"; SC-006.

- [ ] T047 [P] [US4] Add `ENDED_INCIDENT_STATUSES` to `libs/contracts/src/` (exported from the index) and `status` (`open|closed|all`) and `q` (trimmed, 1-120) to `ListIncidentsQuerySchema` in `libs/contracts/src/dto/incidents.ts`
- [ ] T048 [US4] In `apps/core-api/src/incidents/incidents.service.ts` (`listIncidents`, line 860) and `incidents.controller.ts` add the case-insensitive ended filter and `q` (title contains, or number when digits) to the existing `where`; unit-test the `where` builder; add a `status`/`q` case to `apps/core-api/test/integration/incidents-list.integration-spec.ts` and run it locally
- [ ] T049 [P] [US4] `libs/warroom-ui/src/api/incidents.ts` `listIncidents` accepts `status` and `q`
- [ ] T050 [P] [US4] `libs/org-ui/src/features/org/overviewModel.ts` `isOpenIncident` uses `ENDED_INCIDENT_STATUSES`; add an org-ui test asserting it agrees with `libs/warroom-ui/src/lib/incidentEnd.ts` `isEndedStatus` for every listed status and casing
- [ ] T051 [US4] Home in `OrgDashboardPage.tsx` and `features/org/OverviewPanels.tsx`: header "Home"; three KPIs (Open loudest, MTTR, MTTA) with the exclusion note in an InfoTip; three panels in one row; the guided-demo card only for first run or an unfinished demo, replay in the header overflow; remove Resolved and Total tiles and the By severity / By status rows; update tests containing "Replay the guided demo"
- [ ] T052 [US4] Incident list in `OrgDashboardPage.tsx`: `DataTable` rows (severity badge, title with service only when different, status, age, `CategoryBadge` with a quiet unclassified state, source icon with tooltip), segmented Open / Closed / All and search kept in the URL (`filter`, `q`, via the host's `writeQuery` like `AuditLogPanel`), paging unchanged; update incident row tests
- [ ] T053 [P] [US4] `libs/org-ui/src/features/org/DeclareIncidentDialog.tsx`: drop the subtitle (InfoTip on the title), drop the two "(optional)" labels, mark the required field, put the description behind an "Add details" disclosure; update `DeclareIncidentDialog.test.tsx`
- [ ] T054 [US4] Verify Phase 3: affected tests, `edge:test`, audit home and incidents at 4 widths into `screenshots/phase-3/`, SC-006 (≥ 12 rows at 1366x768); open PR 4

---

## Phase 6: Setup and settings (PR 5) — US5, US2

**Goal**: calm, safe setup and settings with one catalog and grouped sections.
**Independent test**: quickstart §4 "Phase 4"; SC-002 for these pages; SC-007.

### Integrations

- [ ] T055 [US5] `libs/org-ui/src/features/integrations/IntegrationsTabs.tsx` and `IntegrationsPanel.tsx`: one catalog (search, Status filter, Type menu, one count with an InfoTip), compact cards (logo, name, status dot), `section=marketplace` and `section=vendor-status` route into it; intro paragraph into an InfoTip
- [ ] T056 [US5] Provider detail (`ProviderDetail.tsx`, `AwsProviderDetail.tsx`, `GitHubConnection.tsx` and siblings): docked when its area is at least 1100 px wide (revised from 1280 after review), `Drawer` below, sheet under 720; field help from placeholders into label InfoTips; footer jargon into InfoTips on Test and Save; "Stored in the vault. Shown once." kept visible under secret fields
- [ ] T057 [US5] Marketplace in the detail: a "Use in investigations" switch for providers with a listing (`listing.id === provider.id`), admins only, disable confirmation carrying the consequence, `UninstallRefused` shown inline; verify no listing lacks a card; update `MarketplacePanelView.test.tsx` and tests containing "Marketplace"
- [ ] T058 [P] [US5] Vendor Status Watch as the provider's detail (`features/vendor-status/*`): one not-entitled banner without a hardcoded address, compact table, notification badge on the card; update tests containing "Vendor Status Watch is not turned on"

### On-call

- [ ] T059 [US5] `libs/org-ui/src/features/oncall/OnCallTab.tsx` and panels: sub-tabs Schedules, Escalation, Routing (Tabs), a Source chip replacing the lead line, create forms and Test rules in Drawers, row actions in a Menu, section intros into InfoTips, consequences kept as Notices

### Settings

- [ ] T060 [US5] `OrgDashboardPage.tsx` settings: `SettingsLayout` with groups People and access, Incidents, Agents, Records; aliases `general→security`, `beacon`/`instructions→agent`; no section opens Members; remove the `.od-main .card` clamp (`org.css:51-53`); settings card `<h1>` to `<h2>`
- [ ] T061 [P] [US5] Members (`libs/org-ui/src/members/`): people table from `GET /o/:slug/members` with invitations as Invited rows, "Invite people" opens a dialog, revoke in the row Menu with confirmation
- [ ] T062 [P] [US5] Sign-in and SSO (`features/settings/SecurityPanel.tsx`, `IdentityProviderSettings.tsx`, `DomainClaims.tsx`, `ScimSettings.tsx`, `admin/SsoConfig.tsx`): status header with Connect, Test, Activate steps, domains and SCIM as collapsed rows, legacy under Advanced, Guest access row moved from `admin/GuestJoinConfig.tsx`, intros into InfoTips, secret and break-glass notices kept
- [ ] T063 [P] [US5] Maintenance windows (`admin/MaintenanceWindowsConfig.tsx`): list rows plus a New window Drawer with day chips and time inputs, history behind a link, row Menu
- [ ] T064 [P] [US5] Governance (`admin/AdmissionPolicyConfig.tsx`, `AdminAdmitConfig.tsx`, `RetractionDeliveryConfig.tsx`, `ChatQuestionGraceConfig.tsx`): one visible sentence, `Choice` radios labelled Enforcing / Report-only / Off with InfoTips, bars per finding type under a collapsed Advanced, the locked column replaced by "A person is always required. No setting changes that.", chat reply timing moved to Agent instructions
- [ ] T065 [P] [US5] Workflows (`features/workflows/WorkflowSettings.tsx`): collapsed stage sections with counts, repeated notes said once, scope under Advanced, sticky SaveBar; update tests containing "Automatically queried when"
- [ ] T066 [P] [US5] Agent instructions: merge `admin/BeaconSettings.tsx` and `features/settings/InstructionsSettings.tsx` into one section (editor first, component guidance, collapsed default instructions, security rules and versions), mascot removed, the "cannot grant access or skip human approval" line kept
- [ ] T067 [US5] Audit log: `ROUTINE_AUDIT_TARGET_SUFFIXES` and `routine=hide` in `apps/core-api/src/audit/audit-query.service.ts` `where()` and `audit.controller.ts` (list and export) with unit tests in `audit-query.service.spec.ts`; `libs/org-ui/src/api/audit.ts` passes `routine`; `AuditLogPanel.tsx` with `describeAuditEntry` (pure, unit-tested), filters Date range / Who / Denied only applied on change, one Export menu, "Show routine activity"
- [ ] T068 [P] [US5] `features/settings/SettingsManagedByAdmins.tsx`: one sentence with admin names and a Your settings link

### Your settings

- [ ] T069 [P] [US5] `ProfileSettings.tsx` (editable fields look editable, theme Light/Dark/System applied at once), `ConnectedAssistants.tsx` (table grouped by app, revoke in a Menu), `ApiKeys.tsx` (real label, revoked keys behind "Show revoked")
- [ ] T070 [P] [US5] `ContactSettings.tsx` and `features/contact/ContactForm.tsx`: purpose stated once, method order with `@dnd-kit/sortable` (keyboard sorting), hints trimmed to the required format line, the not-yet-sent notice as one Notice; rewrite tests asserting "Move up"/"Move down"
- [ ] T071 [US5] Verify Phase 4: affected tests (core-api included), `edge:test`, `edge:build`, audit integrations, on-call, settings and Your settings routes at 4 widths into `screenshots/phase-4/`; SC-002 and SC-007; open PR 5

---

## Phase 7: Knowledge, postmortem and sign-in (PR 6) — US6, US2

**Goal**: lean knowledge pages, one Architecture page, sign-in pages without restating subtitles.
**Independent test**: quickstart §4 "Phase 5"; SC-009.

- [ ] T072 [US6] Company second brain frame in `features/grandbo/GrandboPage.tsx`: remove the in-page eyebrow, H1, description and card (InfoTip on the shell title), one toolbar row (Map, List, Wiki, Improvements; Search; Filter popover with maturities and Show retired; Use elsewhere menu with Download for Obsidian and Connect; primary Add context for admins); `viewFromQuery` maps `architecture` to a navigation to `tab=architecture`; `onOpenArchitecture` navigates
- [ ] T073 [P] [US6] Map (`SecondBrainMap.tsx`): full width, Legend popover replacing "How to read this", detail panel only on selection, 28-character labels; List: human group names, no repeated first sentence; Wiki (`wiki/*`): one search, one-line tree titles, Links toggle; `VaultActions.tsx`: toast plus steps popover, tabbed Connect dialog; update tests containing "How to read this" and moved wiki/vault markup
- [ ] T074 [P] [US6] Improvements (`ImprovementsList.tsx`): a table by priority with a done check, title with kind chip and InfoTip, one-line Done when, owner; row opens a side panel; Edit and Dismiss in the row Menu
- [ ] T075 [US6] Architecture page (`features/architecture-map/ArchitectureMapPage.tsx`): views Graph (from `grandbo/ArchitecturePicture.tsx`), List, Sources, Business in a `view=` URL param; Edit and Delete in the node side panel; provenance into the panel; links in `WikiPageView.tsx:219` and `LearningReviewSection.tsx:154` point at `tab=architecture`; update `apps/web/test/e2e/org-memory.e2e.ts:818`
- [ ] T076 [P] [US6] `BusinessProcessesBody.tsx`: table with side panel, bulk Confirm selected, header paragraphs into an InfoTip, one-word "inferred" kept; `features/resources/ResourcePage.tsx`: entity chip as header, relative times, one empty line, 11 px minimum labels
- [ ] T077 [US2] Postmortem (`libs/org-ui/src/pages/PostmortemPage.tsx`): no duplicate title or footer, Summary open and Record / Governance trail collapsed, section subtitles into InfoTips, counters on one line, "NOT findings" and redaction count kept
- [ ] T078 [P] [US6] Sign-in pages (`apps/web/src/features/auth/LoginForm.tsx`, `RegisterForm.tsx`, `ResetPasswordForm.tsx`, `ResetPasswordConfirmForm.tsx`, `apps/web/src/pages/ResetPasswordPage.tsx`, `VerifyEmailPage.tsx`, `apps/web/src/onboarding/CreateOrg.tsx`, `SelectOrganization.tsx`, `apps/web/src/invitations/AcceptInvite.tsx`): remove restating subtitles, visible 12-character hint, one action per dead end; delete unmounted `OrgPicker` and `OrgAuthGate`; update their tests
- [ ] T079 [P] [US6] `apps/web/src/pages/RedeemSharePage.tsx` (one card), `apps/web/src/features/auth/CliAuthHandoff.tsx` (re-read after #2391; Connect in the first screen), `apps/web/src/pages/ConnectAssistantPage.tsx` (one card of fact rows, Approve and Decline fixed at the bottom, safety line kept)
- [ ] T080 [US6] Verify Phase 5: affected tests, `edge:test`, `edge:build`, audit all routes at 4 widths into `screenshots/phase-5/`; SC-001, SC-002, SC-009 across the whole app; open PR 6

---

## Phase 8: Polish and close-out

- [ ] T081 Final full audit at 390/1024/1366/1440 for every route; record before and after totals in `specs/20261018-ui-overhaul/screenshots/final/report.json` and in the spec's status line
- [ ] T082 Live check on app.landfalls.ai after each deploy with the Chrome iframe recipe; update `spec.md` status to Implemented with PR numbers, and CLAUDE.md's shipped block once everything has merged

---

## Dependencies & Execution Order

- Phase 1 (T001) is independent; T002 lands with PR 2.
- Phase 2 (PR 1) has no dependency on new components and merges first.
- Phase 3 (PR 2) blocks Phases 4-7: InfoTip, Popover, Drawer, Tabs, DataTable, PageHeader v2,
  SettingsLayout and the rail are used everywhere after it.
- Phase 4 (PR 3) depends on T030/T031 (room-aware rail) and T017-T022.
- Phases 5, 6 and 7 depend only on Phase 3 and can be built in parallel on separate branches, merged
  in order 5, 6, 7 (rebasing between merges).
- Within a phase, `[P]` tasks touch different files and can run in parallel.

## Parallel examples

- Phase 3: T016, T017, T018, T020, T022, T023, T024, T025, T026, T027, T029 in parallel; then T019
  (needs T018), T021, T028, T030-T032.
- Phase 4: T038, T040, T041, T042, T045 in parallel after T034-T037.
- Phase 6: T058, T061-T066, T068-T070 in parallel after T055-T057 and T060.

## Implementation Strategy

MVP is Phase 2 plus Phase 3 (PR 1 and PR 2): the app stops overflowing at 390 and 1024 px and gains the
pieces every later phase uses. Each later phase is independently shippable and measured with the same
audit before it merges.
