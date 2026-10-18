# Senior design review: UI overhaul (fit, focus and text)

Constitution v1.3.0 clause (mandatory senior design review), run 2026-10-18 against the worktree
`landfall-worktrees/20261018-ui-overhaul` at `368a31bb` (spec commit on top of origin/dev `cdd592e0`),
with `plan.md`, `research.md`, `data-model.md`, `contracts/*.md` and `quickstart.md` untracked in the
tree at review time. Every claim below was checked by opening the cited file; line numbers are from
this tree. Severity: MUST-FIX blocks `/speckit-tasks`; SHOULD-FIX is folded into the plan before
tasks are generated; NOTE is recorded.

## MUST-FIX

1. **R1 / ui-components.md: Radix portals render nothing under `react-dom/server`, so the stated
   test strategy cannot see a Modal, Drawer or Popover.**
   Claim: "Every component renders under `react-dom/server` (the repo's test mode) and is covered by
   an SSR render test that asserts its roles and ARIA attributes" (ui-components.md:3-5); `Modal.tsx`
   is "rebuilt on Dialog" (research R1).
   Source: `@radix-ui/react-portal` returns `null` until a layout effect sets `mounted`, and layout
   effects do not run in `renderToStaticMarkup`; the Jest window polyfill has no `document`
   (`libs/warroom-ui/jest.setup.ts:19-27`, `libs/org-ui/jest.setup.ts`). Any wrapper that uses
   `Dialog.Portal` / `Popover.Portal` therefore renders an empty string in every suite. Existing
   tests assert the content of an open `Modal`: `libs/org-ui/src/features/org/DeclareIncidentDialog.test.tsx:50-56`
   ("Declare an incident", the severity options, the description field) and
   `libs/warroom-ui/src/warroom/AgentShareDialog.test.tsx:21-29`; 12 files render `<Modal>`
   (ScimSettings, ApiKeys, DeclareIncidentDialog, UploadArchitectureDocModal, AgentShareDialog,
   CanvasPanel, ShareIncidentDialog, CardActions, ConnectAssistantAction, web `OrgSwitcher`, Edge
   `Settings.tsx` and `AttachSheet.tsx`). (`VaultActions.test.tsx:168` and `WikiView.test.tsx:328`
   assert hand-rolled `.ds-modal` markup, not the component, and are unaffected unless migrated.)
   Correction: decide and write into ui-components.md that `Modal` and `Drawer` render
   `Dialog.Content` in place, without `Dialog.Portal` (today's fixed overlay already escapes
   `overflow: hidden`, the one case a portal buys is a transformed ancestor, which no page has), and
   that `Popover`/`Tooltip` content is also rendered in place (Radix allows `Content` without
   `Portal`) so a `defaultOpen` render can be asserted. If a portal is wanted anyway, change the test
   strategy sentence and list the tests that will be rewritten.

2. **R1: a Radix `Tooltip` outside a `TooltipProvider` throws; nothing in the plan says where the
   provider lives or how 100+ SSR suites survive it.**
   Claim: `Tooltip` wraps Radix with a shared `skipDelayDuration` provider (ui-components.md:11-13);
   icon-rail items, `IconButton`, DataTable row actions use it (ui-components.md:19, 82, 108).
   Source: Radix's `useTooltipProviderContext` throws when no provider is mounted. 68 suites in
   `libs/warroom-ui`, 43 in `libs/org-ui` and 3 in `apps/web` string-render components standalone;
   `apps/web/src/shell/AppRail.test.tsx:20-22` renders `<AppRail>` with no wrapper, and the plan
   puts Tooltips on rail links. Every one of these would throw at render.
   Correction: specify that the ds `Tooltip` self-provides a Radix provider when no ds-level
   provider context is present (own `React.createContext` flag set by a `TooltipRoot` mounted in
   `apps/web/src/App.tsx` and `apps/edge/src/panel/ui/App.tsx`), so a standalone render works and
   the shared skip-delay still applies inside the app. Record the two mount points in the plan's
   Phase 1 file list.

3. **R1: Radix `asChild` triggers anchor on the child's ref; `Button`, `LinkButton` and
   `IconButton` are plain function components and cannot receive one.**
   Claim: Popover and Tooltip triggers are existing buttons (ui-components.md:9, 17, 33).
   Source: `libs/warroom-ui/src/ds/Button.tsx:59` `export function IconButton(...)`, and the same
   shape for `Button`/`LinkButton` (no `forwardRef`). With `Trigger asChild`, Radix's `Slot` passes a
   ref the child drops: in the browser the popover has no reference element and positions at the
   viewport origin; in tests React logs "Function components cannot be given refs".
   Correction: Phase 1 converts `Button`, `LinkButton` and `IconButton` to `React.forwardRef` (same
   props) and says so in the plan's Changed list; add a render test that a ref reaches the element.

4. **R8 / api-query-params.md / data-model.md: "closed = resolved | archived" disagrees with every
   existing definition of "finished" in the codebase, so the list's Open view and Home's Open count
   would differ.**
   Claim: `closed` is `status in (resolved, archived)`, `open` everything else (research R8,
   api-query-params.md:20-21, data-model.md:43).
   Source: the server's own terminal set is `['resolved', 'closed']`
   (`apps/core-api/src/incidents/incident-events.ts:615`); the org-metrics definition the Home
   stats use is `DEFAULT_RESOLVED_STATUSES = ['resolved','closed','mitigated','recovered','done']`
   (`libs/org-metrics/src/types.ts:67`); the Home panel's `isOpenIncident` uses
   `/resolv|closed|mitigat|recover|archiv/i` (`libs/org-ui/src/features/org/overviewModel.ts:11-15`);
   the room clock's ended set is resolved, closed, mitigated, recovered, done, archived
   (`libs/warroom-ui/src/lib/incidentEnd.ts:13-20`). `status` is a free `String?` column
   (`schema.prisma`, Incident model) written verbatim from `status.changed`, and Prisma `in` is
   case-sensitive. A `closed` filter that misses `closed` is wrong on its face.
   Correction: define `closed` server-side as `DEFAULT_RESOLVED_STATUSES` plus `archived`,
   matched case-insensitively (an `OR` of `equals` with `mode: 'insensitive'`, or lower-case the
   column in the fold, which is a separate decision), export the list from one place core-api and
   org-ui both import, and make `isOpenIncident` consume it so Home and the list agree. Update R8,
   api-query-params.md and data-model.md with the actual list.

5. **Spec 639: "category becomes plain text in a column rather than a chip" conflicts with the FRs
   the assumption cites.**
   Claim: spec.md Assumptions ("Category ... becomes plain text in a column rather than a chip")
   and FR-020 ("category stays visible as required by spec 639").
   Source: `specs/639-incident-classification/spec.md:190-195`: FR-009 requires "a visible badge, in
   the same location existing severity/status indicators already render"; FR-010 requires the
   unconfirmed, confirmed and unclassified states to be "visually distinguishable ... without
   opening any further detail"; FR-011 requires the override control reachable from wherever the
   badge is shown. Plain text loses the three-state distinction unless re-invented.
   Correction: keep `CategoryBadge` (small) in the list row, or record an explicit, reasoned
   deviation from 639 FR-009/FR-010 in this spec's Assumptions and in 639's status line. The
   "Unclassified on every row is noise" finding is better answered by rendering the unclassified
   state quietly (muted dash with the badge's `title`), which 639 allows, than by a text column.

## SHOULD-FIX

6. **R3: `RoomPanel` cannot "measure the room body"; the body belongs to two hosts, and one of
   them is the Edge panel.**
   Claim: "`RoomPanel.tsx` measures the room body instead of `window.innerWidth` (lines 362, 372)"
   (plan Phase 0; research R3). Lines confirmed (`RoomPanel.tsx:362, 372`; `clampChatWidth` is at
   `chatLayout.ts:26-29`).
   Source: `RoomPanel` renders only `section.wr-room` (`RoomPanel.tsx:395`); `.wr-body` is rendered
   by `apps/web/src/pages/WarRoomPage.tsx` (~line 598) and by the Edge panel's
   `apps/edge/src/panel/ui/pages/IncidentPage.tsx`, which imports the same `RoomPanel`,
   `CanvasPanel`, `WarRoomHeader` and `IncidentSubTabs` (lines 23-37, 351) and whose spec asserts
   `wr-body` exists (`apps/edge/test/incident-page.spec.tsx:57`). The Edge panel has its own
   `NavRail`, so `--rail-width` differs there, which is exactly why the body, not the window, must
   be measured.
   Correction: put the measurement in one shared place both hosts use (a hook on `.wr-body` that
   writes `roomWidth` into the warroom store, or `RoomPanel` observing `parentElement`), reuse the
   existing `ds/useElementWidth` (see 15), and add Edge `IncidentPage.tsx` to the Phase 0 and
   Phase 2 file lists. Also reconcile the CSS: `.wr-room { min-width: 380px; max-width: 620px }`
   (`warroom.css:406-407`) and `CHAT_MAX_WIDTH = 760` (`chatLayout.ts:16`) sit against the new
   `[340, 560]` clamp; the inline style sets only `flex` and `maxWidth`, so a 340 px request renders
   at 380 today. The 860 px `.wr-room { min-width: 300px }` rule (`warroom.css:1406-1410`) and the
   700 px stack (`warroom.css:2333-2353`) both go when one-pane mode lands.

7. **R2: `AppRail.test.tsx` pins the exact things the plan changes, and the plan does not list it.**
   Source: `apps/web/src/shell/AppRail.test.tsx:26-33` asserts the destination order with
   "Your settings" as a rail link; line 39 asserts exactly 8 `rail-icon` glyphs; lines 82 and 88
   assert `>Your settings</span>`. The avatar menu, groups and the four-item phone bar fail all
   three. Two more test files contain "Collapse sidebar".
   Also: `AppRail` initialises `expanded` from `isRailExpanded` once (`AppRail.tsx:128`) and has
   no resize listener; `main.tsx:31` applies `--rail-width` before the route is known, so an
   `auto` room below 1600 px paints 196 then snaps to 56 unless `railWidth.ts` reads the room
   params from `location.search` at boot. The rail can know it is in a room: `App.tsx:241` already
   passes `section={railSectionFor(route)}` and `railSection.ts:27-32` maps the five room kinds to
   `'incidents'`; add an `inRoom` prop derived there. Consumers of `--rail-width` are exactly
   `.shell-main` (`shell.css:24`), `.rail` (`shell.css:35`) and `.wr-root` (`warroom.css:22`), as
   assumed. Removing the global phone bar inside a room also means `.wr-root { bottom: 56px }`
   (`warroom.css:29-33`) and `.shell-main { padding-bottom: 56px }` (`shell.css:297-299`) change.
   Correction: list the `AppRail.test.tsx` rewrite, the `matchMedia`/resize listener, the boot-time
   room sniff (or an accepted flash, recorded), and the two CSS offsets in Phase 1/2.

8. **R5: the Edge "Status branch" is not in `IncidentPage.tsx`, and `status` is part of the host
   route contract.**
   Claim: "The Edge panel's IncidentPage drops its Status branch the same way" (research R5);
   routes-and-aliases.md:27-29 "the Edge panel's `IncidentPage.tsx` maps a stored `'status'` to
   `'comms'`".
   Source: the branch is `apps/edge/src/panel/ui/App.tsx:525` (`destination.tab === 'status' ?
   <StatusPage>`), the tab set is `apps/edge/src/panel/ui/navigation.ts:62`, and Edge imports
   `StatusPage` from `@landfall/org-ui` (`App.tsx:32`). `IncidentPage.tsx` has no status branch
   (it renders Context or a generic doc frame). `status` is also a member of `WarRoomRoutes`
   (`libs/warroom-ui/src/navigation.ts:27`), configured by the web (`apps/web/src/app/routes.ts:148`),
   both Jest setups (`libs/warroom-ui/jest.setup.ts`, `libs/org-ui/jest.setup.ts`), and the Edge
   tests (`apps/edge/test/incident-page.spec.tsx:25, 63, 84`, `no-prose.spec.tsx:35`,
   `org-pages.spec.tsx:26`). Web-side: `routes.ts:41, 98`, `App.tsx:167-175`, `railSection.ts:31`,
   `libs/org-ui/src/features/contact/useContactPrompt.ts:62`; `libs/warroom-ui/src/mcp-app/bridge.ts:299`
   is the incident status, not the tab, and is unaffected.
   Correction: fix the file names, enumerate the list above in Phase 2, and decide whether
   `href.status` stays in the host contract as an alias of `comms` for one release (least churn
   for Edge) or is removed everywhere in the same PR.

9. **R5: Status holds more than the on-call join state.**
   Claim: "On-call join state, the one item unique to Status, moves to the People popover".
   Source: `libs/org-ui/src/pages/StatusPage.tsx` also renders the recovered-alert line
   (`alert-recovered-line`, "reports the alert recovered ... room still open", from alert
   dedup/recovery), the detected/lasted banner, and the `StatusUpdates` list that has its own test
   (`StatusPage.test.tsx:14-30`). `recoveredAt` is rendered nowhere else in either lib.
   Correction: name a home for the recovered line (the header state pill's popover or the top of
   Comms), move `StatusUpdates` and its test into Comms' Sent view, and say what happens to the
   `StatusPage` export Edge imports (keep as a thin redirect component or update Edge in the same
   PR).

10. **R4: the header tests and the stage semantics are not covered.**
    Source: `libs/warroom-ui/src/warroom/WarRoomHeader.test.tsx:46-49, 73-83` asserts "Share ▾",
    the raw `open` status pill, "Elapsed", "Start investigation" and that "Share ▾" precedes
    "RESOLVE"; `StageControl.test.tsx`, `SeverityControl.test.tsx`, `CategoryOverrideControl.test.tsx`
    and `ResolveControl.test.tsx` exist. `StageControl.tsx:44` (not 46) is the archived-only
    check; the claim itself is right (a resolved room still renders "→ Converging"). The three
    controls each own a `role="menu"` popover with a `document` mousedown listener
    (`SeverityControl.tsx:56-69`, `CategoryOverrideControl.tsx`, `ResolveControl.tsx` with a
    `role="dialog"`); nested inside a Radix Popover they still work because their roots are inside
    the dismissable layer, but the plan should say the pill popover does not portal (see 1) or the
    inner handlers will close it. The stage "list rather than a next button": the server fold is a
    plain override (`incident-events.ts:170-171, 430`), but `WorkflowStepRunnerService` reacts to
    every `stage.changed` (`StageControl.tsx:3-5`), so a list that allows skipping or going back
    runs stage workflows out of order.
    Correction: list `WarRoomHeader.test.tsx` for rewrite, keep the stage list forward-only (past
    and non-adjacent stages disabled) or record the behaviour change with the workflow owner.

11. **R7: the routine list is right for the two named routes but is not the whole class, and the
    plan should say the contract layer is untouched.**
    Source: the global interceptor writes `action` as the HTTP method and `targetId` as
    `request.originalUrl` with `targetType: null`
    (`libs/observability/src/audit/audit.interceptor.ts:136-140, 215-217`), so a suffix match on
    `targetId` works because both clients send no query string
    (`libs/warroom-ui/src/api/warroom.ts:262, 429`). The same class also includes
    `POST .../edge/heartbeat` (`apps/core-api/src/edge/edge.controller.ts:82`),
    `POST .../edge/presence/leave` (`:138`) and the cluster agent's `POST heartbeat`
    (`apps/core-api/src/cluster-agents/agent-protocol.controller.ts:66`, if it rides under
    `/o/:slug`). `AuditQueryService.where()` is at `audit-query.service.ts:142` as cited; the client
    pages at 100 (`libs/org-ui/src/api/audit.ts:51`); `GitHubConnection.tsx:111` calls
    `listAuditPage(slug, {}, null, 500)` and is unaffected by an optional param. There is no audit
    query schema in `@landfall/contracts` (the controller takes raw `@Query` params) and the only
    OpenAPI file is `specs/001-base-infrastructure/contracts/openapi.yaml`, a historical artifact.
    Correction: make the suffix list a server-owned constant (`ROUTINE_AUDIT_TARGET_SUFFIXES`)
    including `/edge/heartbeat`, unit-test it in `audit-query.service.spec.ts`, thread `routine`
    through `exportFile` as the contract says, and state in the plan that `@landfall/contracts` and
    OpenAPI need no change. `describeAuditEntry`'s fallback "method and path" is correct given the
    writer above.

12. **R6: the provider-to-source mapping exists and is the identity; say so, and cover the refusal.**
    Source: `MarketplaceService.list` builds each listing with `id: p.id` from the registered
    telemetry adapters (`apps/core-api/src/marketplace/marketplace.service.ts:118-137`), and
    `uninstall` counts connections by `c.integrationId === sourceId` (`:156`), so a marketplace
    listing id is an integration provider id. Adapter ids (`libs/integrations/src`): aws, azure,
    coralogix, cortex-xdr, datadog, fake, gcp, github, grafana, jira, loki, mcp-server, mock,
    opsgenie, pagerduty, prometheus, remote-source, sentry, slack, teams, telegram, vendor-status.
    `vendor-status` is a provider card today, consistent with the plan; `remote-source` is in the
    integrations set too (`integrations.service.ts:178`), so the "sources with no catalog card"
    case is probably empty. `IntegrationsPanel.tsx:65` (not 67) is the `?? providers[0]` fallback;
    `integrations.css:170-171` `flex: 0 0 400px` confirmed; `marketplaceGroups.ts:32` confirmed.
    Correction: state the identity mapping in R6, verify the "no card" set is empty before
    building a second card type, and show `UninstallRefused` (`libs/contracts/src/dto/marketplace.ts:49-53`,
    connections still configured) on the "Use in investigations" switch. No test renders
    `IntegrationsTabs`; `MarketplacePanelView.test.tsx` does render the marketplace and will change.

13. **R10: two of the three "links" are callbacks, and the Architecture page's section was
    deliberately kept out of the URL.**
    Source: `WikiPageView.tsx:219` and `LearningReviewSection.tsx:154` build
    `withQuery(href.grandbo(slug), { view: 'architecture' })` (correct). `GrandboPage.tsx:336` is
    `onOpenArchitecture={() => setView('architecture')}`, a state change, and `WikiView` calls the
    same callback (`WikiPageView.tsx:260-271`); `viewFromQuery` (`GrandboPage.tsx:168`) must map
    `architecture` to a navigation, not a view. `apps/web/test/e2e/org-memory.e2e.ts:818` navigates
    to `&view=architecture`. `ArchitectureMapPage.tsx:12-13, 680-683` keeps its section in
    `useState` on purpose ("not a URL param: this page is itself already one dashboard tab"); the
    plan adds `view=` and should record that it reverses this. `ArchitecturePictureGraph({ slug,
    picture, initialSelection, initialFilters })` (`ArchitecturePicture.tsx:66-74`) plus the
    fetching `ArchitecturePicture({ slug })` are reusable as claimed. `OrgDashboardPage.tsx:120`
    falls back to `general` for an unknown section and line 196 is `Object.keys(entries)`
    (unsorted), both as claimed; `org.css:51-53` clamps `.od-main .card` to `--form-max: 720px`
    (`tokens.css:28`), the only consumer.

14. **No inventory of existing tests the deletions break.**
    Source (test files containing the string, across the four UI projects): "Start investigation"
    10, "Your settings" 17, "Marketplace" 11, "incident window" 9, "Blast radius" 4, "Move
    up"/"Move down" 3 (ContactForm), "Share arrangement" 2, "Beacon's widgets" 2, "Vendor Status
    Watch is not turned on" 2, "Collapse sidebar" 2, and one each for "Mention @Beacon", "Replay the
    guided demo", "Test validates live", "Automatically queried when", "How to read this", "Drafted
    from the room", "not refreshed yet", "Advance to". The Edge `no-prose.spec.tsx` rule (text over
    140 characters must sit inside `[data-explains]` or `[data-content]`) applies to every org page
    and the room as rendered by Edge.
    Correction: add a "tests to update" list per phase, and require `data-explains` on InfoTip and
    Popover content in ui-components.md so the Edge rule keeps passing.

15. **Reuse claims in the "New" list are wrong in three places.**
    Source: `libs/warroom-ui/src/ds/useElementWidth.ts` exists, is a ResizeObserver hook safe under
    string rendering, and is exported (`ds/index.ts:16`); `widgets/viz/useMeasure.ts` is a second
    one. `libs/warroom-ui/src/lib/severity.ts:8-24` already holds `INCIDENT_SEVERITIES` in
    SEV1 to SEV4 order, `severityLabel` and `SEVERITY_HINT`; the planned `ds/severity.ts` would be a
    second source of the same order. `apps/web/scripts/ui-audit/` (audit.mjs, measure.mjs,
    routes.json) is already in the worktree, untracked.
    Correction: Phase 1 reuses `useElementWidth`, moves or extends `lib/severity.ts` instead of
    adding `ds/severity.ts`, and says "commit" rather than "create" for the audit script.

16. **Edge verification lists tests but not the build that would catch a dependency problem.**
    Source: the Edge renderer bundles `@landfall/warroom-ui` and `@landfall/org-ui` from source
    through aliases with `dedupe: ['react', 'react-dom', '@tanstack/react-query']`
    (`apps/edge/electron.vite.config.ts`, renderer block); `build` is not run in CI (config header;
    `project.json`). New third-party deps declared in `libs/warroom-ui/package.json` resolve from
    that package's own `node_modules` under pnpm, so no `apps/edge/package.json` change is needed,
    and `renderer-bundle.spec.ts` only checks for socket.io, WebSocket and real origins. The
    `landfall.why` subset rule (`libs/warroom-ui/package.json`) means the three Radix packages go
    into `apps/web/package.json` too, as R1 already says.
    Correction: add `pnpm nx run edge:build` (local, once per phase that touches shared UI) to
    quickstart §3 and the plan's verification list. `Modal`'s new required `label` reaches Edge
    `Settings.tsx` and `AttachSheet.tsx`, which the Phase 1 file list omits.

17. **Spec consistency at 1024 px with an explicitly expanded rail.**
    Source: FR-002 keeps an explicit choice; `RAIL_EXPANDED_WIDTH = '196px'` (`railWidth.ts:10`);
    at a 1024 px window the room body is 828 px, below the 880 px one-pane threshold, so such a
    room is one-pane at 1024. US1 scenario 1 and SC-003 allow this; US3 scenario 1 ("header is one
    row" at 1024) then has to hold at 828 px of header width.
    Correction: state the case in the spec's edge cases and size the one-row header for 828 px.

## NOTE

18. Line citations to correct: `styles.css` `.muted.small { word-break: break-all }` is lines 74-77
    (not 107) and the checkbox width exemption is lines 106-108 (not 136); `clampChatWidth` is
    `chatLayout.ts:26-29`; `StageControl.tsx:44`; `IntegrationsPanel.tsx:65`;
    `MaintenanceWindowsConfig.tsx:241`, `ConnectedAssistants.tsx:111`, `ApiKeys.tsx:113`,
    `ConnectAssistantPage.tsx:228`, `ContactForm.tsx:80-83`, `CanvasPanel.tsx:52-57` and `799-809`,
    `ChatStream.tsx:1305`, `members.controller.ts` (only `@Get`), `api/incidents.ts:10-47` and
    `audit.ts:51` are as cited.

19. `--t3` is `#6e6e6e` on light (`tokens.css:135, 197`), already about 5.0:1 on white; the dark
    value `#9a9a9a` (`:43`) is the one to measure against `--bg`. State the measured pair rather
    than "about 5:1 on light and dark".

20. R12 / InfoTip: hover-open plus focus-open plus click-to-pin plus hoverable content with a
    `learnMore` link is a toggletip, not a tooltip. Radix `Tooltip` has no pin and must not hold
    interactive content; build InfoTip on Radix `Popover` (click, Esc, focus return) with a small
    hover-intent layer, and keep `Tooltip` for names only, as R12 already intends.

21. R8: cursor logic is safe with the new filters (`incidents.service.ts:860-920`: `number < cursor`,
    `take: limit + 1`, `nextCursor` from the filtered page's last row). The only list integration
    test (`apps/core-api/test/integration/incidents-list.integration-spec.ts:50-68`) asserts the
    bare listing and 401; add a `status`/`q` case there (Testcontainers, local). `q: z.string()
    .trim().min(1)` makes an all-space `q` a 400, which is fine if intended.

22. Radix under Jest: the packages ship CJS, guard `useLayoutEffect` on `globalThis.document`, and
    `react-remove-scroll`'s side car is inert without effects, so an in-place open Dialog does
    string-render (this is what makes finding 1's "no portal" option workable). React `^18.3.0` is
    uniform across `apps/web`, `apps/edge`, `libs/warroom-ui`, `libs/org-ui`; `.npmrc` has
    `strict-peer-dependencies=false`.

23. `IconButton` has one call site (`RoomBar.tsx`), `PageHeader` three, so the required-prop
    changes are cheap. `apps/docs` and `apps/marketing` import neither UI lib.

24. Data model: a stored `'auto'` under `landfall.railExpanded` reads as collapsed in today's
    `isRailExpanded` (`railWidth.ts:17`); only a browser mid-deploy sees that, acceptable.
    `writeAuditFilterToUrl` (`AuditLogPanel.tsx:24`) exists as the cited precedent.

25. Constitution Check: the seven principle names match `.specify/memory/constitution.md:445-541`
    (v2.3.4). The Principle VII evidence ("SSR render tests for each new component") stands only
    once findings 1 and 2 are resolved; the rest of the table holds against the source.

## Verdict

Not ready for `/speckit-tasks`. The plan's reuse claims are mostly accurate (R2 consumers, R3
lines, R6 mapping, R7 writer shape, R8 cursor, R10 components all check out), but five claims are
wrong in ways tasks would inherit: the SSR test strategy is incompatible with Radix portals, the
Tooltip provider and `forwardRef` requirements are unaddressed, the open/closed definition misses
the codebase's own terminal statuses, and the category-as-text assumption contradicts spec 639. Fix
1 to 5 in `research.md`, `contracts/ui-components.md`, `contracts/api-query-params.md`,
`data-model.md` and `spec.md`; fold 6 to 17 into the plan's file lists, verification steps and a
per-phase test inventory; then proceed.
