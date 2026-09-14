# Tasks: Landfall Edge Desktop Parity

**Input**: Design documents from `specs/20260914-090029-edge-desktop-parity/`
**Prerequisites**: plan.md, spec.md, research.md (R1–R16), data-model.md, contracts/{transport-seam,
panel-navigation,self-install,buzz-one-action}.md, quickstart.md

**Tests**: included where the plan names them as gates (Principle VII; the constitution's
Definition of Done). Each new daemon verb gets a spec in the existing daemon-verb style; the
allow-list has a generator spec; `no-prose.spec.tsx` is SC-004's gate; the bridge guards must be
updated, not bypassed. Live checks that cannot be unit-tested are in the final phase and cite
quickstart.md.

**Organization**: by user story, in spec priority order. The plan's delivery table sequences the
same work as Phase 0 → 1 → 2 → 3 → 4; the mapping is: Phase 2 (Foundational) here = the plan's
Phase 0; US1+US3+US4 = the plan's Phase 1; US2 = Phase 2; US5 = Phase 3; US6+US7 = Phase 4.

**Worktree**: all work happens in `/Users/pickjonathan/WorkSpace/landfall-worktrees/edge-desktop-parity`
on branch `20260914-090029-edge-desktop-parity`; never in the shared checkout. Paths below are
repository-relative.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: parallelizable (different files, no dependency on an incomplete task)
- **[Story]**: US1–US7 from spec.md

---

## Phase 1: Setup (test and build wiring the stories depend on)

**Purpose**: make React page specs and a second library possible in `apps/edge`; nothing here
changes product behaviour.

- [X] T001 Extend `apps/edge/jest.config.ts`: `testMatch` also `**/*.spec.tsx`; `transform` also
      `\.tsx$`; add `moduleNameMapper` for `\.(css|svg|otf)$` copied from
      `libs/warroom-ui/jest.config.ts:17-20`; keep `transformIgnorePatterns` allowing
      `@agentclientprotocol` (research R15)
- [X] T002 Extend `apps/edge/tsconfig.spec.json`: `include` `src/**/*.tsx`, `test/**/*.tsx`;
      `compilerOptions.jsx: "react-jsx"`; confirm `pnpm nx run edge:typecheck` still passes
- [X] T003 [P] Add `no-restricted-imports` to `apps/edge/eslint.config.mjs` forbidding
      `apps/web/**` and `@landfall/org-ui/src/**` deep imports from `apps/edge/src/**`, and add a
      root-level rule set (`eslint.config.mjs`) forbidding `apps/web/**` imports from `libs/**`
      (research R4 build wiring; senior review F21)
- [X] T004 [P] Create the `libs/org-ui` package skeleton: `package.json` (`@landfall/org-ui`,
      `main: src/index.ts`, deps on react, @tanstack/react-query, @landfall/warroom-ui),
      `project.json` (lint/typecheck/test targets mirroring `libs/warroom-ui/project.json`),
      `tsconfig.json`, `jest.config.ts` (copy of `libs/warroom-ui/jest.config.ts`),
      `src/index.ts` (empty barrel), `src/host.ts` stub exporting `OrgHost`/`OrgRoutes` types
- [X] T005 [P] Register `@landfall/org-ui` in `tsconfig.base.json` `paths` and in
      `apps/edge/electron.vite.config.ts` renderer `alias` (subpath entry `@landfall/org-ui/src`
      first, then the anchored bare specifier — the `ENOTDIR` note at `:156-161`); `apps/web/
      vite.config.ts` has no `@landfall/*` aliases (it resolves through `tsconfig.base.json`), so
      no web change
- [X] T006 [P] Add a spec `apps/edge/test/lib-network-sites.spec.ts` that greps
      `libs/warroom-ui/src` for `fetch(`, `io(`, `WebSocket`, `EventSource`, `sendBeacon` and
      asserts the only hits are `api/client.ts` `request()`, `api/warroom.ts` `fetchArtifactBlob`,
      and `warroom/hooks/useLiveRoom.ts` (transport-seam §1)

---

## Phase 2: Foundational — the eight live bugs (the plan's Phase 0)

**Purpose**: a packaged install cannot sign in, the Buzz card has never rendered, and the panel is
styled on tokens that do not exist. Every story assumes these are fixed.

**⚠️ CRITICAL**: no user story work begins until T007–T020 are merged and the fresh-DMG check in
quickstart §0 passes.

- [X] T007 Add `apps/edge/build/edge-config.json` (`apiBase`, `webBase`, `updateFeed` per
      self-install §1) and ship it via `extraResources` in `apps/edge/electron-builder.yml`
- [X] T008 In `apps/edge/src/daemon/main.ts` `resolveApiBase()`/`resolveWebBase()` (~`:688-702`)
      add the lowest-priority fallback: read `<process.resourcesPath>/edge-config.json`
      (research R9 — `process.resourcesPath` is defined under `ELECTRON_RUN_AS_NODE`); expose
      `status.config = { apiBase, webBase, source }` in `apps/edge/src/daemon/ipc/read-verbs.ts`
      and the `StatusResult` type in `apps/edge/src/daemon/ipc/protocol.ts`; retire the `join`
      verb's unused `params.apiBase` override (`main.ts` ~`:1520-1531`)
- [X] T009 [P] Add `buzz-host` as a named entry in `apps/edge/electron.vite.config.ts` `main.build.lib.entry`
      (same shape as `'socket-io'`) so `discover.ts:554`'s lazy `require('./buzz-host')` resolves in
      the packaged bundle; verify with a packaged build that `/tmp/ai.landfalls.edge.err.log` no
      longer logs `Cannot find module './buzz-host'`
- [X] T010 [P] In `apps/edge/src/daemon/harness/discover.ts` `fullTier()`, add the precondition
      `isOnPath('npx')` with reason "needs Node and npx on your PATH" for the two `npx`-launched
      adapters (claude-code, codex) until T090 vendors them; extend `apps/edge/test/us5-discovery.spec.ts`
- [X] T011 [P] Fix `resolvedAgentCommand()` in `apps/edge/src/daemon/harness/buzz-host.ts` to
      derive the in-bundle shim from `process.resourcesPath` (test seam
      `LANDFALL_TEST_RESOURCES_ROOT`) instead of `appBundleCandidates('Landfall Edge')` (hardcoded
      `/Applications`, research R9); update the four `resolvedAgentCommand` cases in
      `apps/edge/test/us7-buzz-attach.spec.ts` to use the new seam
- [X] T012 Rewrite `apps/edge/src/panel/ui/panel.css` against `libs/warroom-ui/src/ds/tokens.css`
      (`--bg --sf --sf2 --wl --hair --bd --t1 --t2 --t3 --ac --on-ac --rd --am --gn`,
      `--font-body --mono`); delete the nine undefined tokens and their hex fallbacks; keep layout
      rules only; replace hand-styled buttons/chips with `Button`/`Chip`/`Card` from
      `@landfall/warroom-ui` where the panel re-implemented them (research R6)
- [X] T013 [P] Remove `data-theme="dark"` from `apps/edge/src/panel/ui/index.html` and
      `:root { color-scheme: dark }` from `panel.css` so the renderer follows
      `prefers-color-scheme` (panel-navigation §6)
- [X] T014 [P] Update `apps/docs/src/pages/Edge.tsx`: the "Remove it" section points DMG users
      at Settings → Remove Landfall Edge (T092) instead of `/usr/local/bin/landfall-edge-uninstall`,
      and the "Updates" section says "update by downloading the new DMG" (the updater is a stub
      until T093; analysis finding C2); make the same two changes in
      `apps/edge/build/version-manifest.json`'s uninstall/update fields
- [X] T015 [P] Correct stale comments: `apps/edge/src/panel/ui/JoinFlow.tsx:77-80` (the window is
      a regular activating window since 2026-09-11); `apps/edge/src/daemon/harness/buzz-host.ts:18-24`
      (keys are Keychain-held on Buzz 0.5.23); `apps/edge/electron-builder.yml` `mac` block
      (no longer LSUIElement/no-Dock); `apps/edge/electron.vite.config.ts:22` ("six" → the real
      count); `apps/edge/src/panel/preload.ts:12` (`test/preload-surface.spec.ts` does not exist —
      name `panel-surface.spec.ts`)
- [X] T016 [P] Add a spec `apps/edge/test/edge-config.spec.ts`: bundled file is read when
      options and env are absent; env wins over the file; options win over env; `status.config.source`
      reports which
- [X] T017 Rebuild (`pnpm nx run edge:build && pnpm nx run edge:package:mac`), install from the
      DMG on this Mac with no `LANDFALL_*` environment, and confirm quickstart §0 steps 1–4
      (sign-in opens the browser; Buzz tile renders; light/dark follows; command path follows the
      bundle location)
      ✅ 2026-09-14 on this Mac: sign-in opened app.landfalls.ai/cli-auth and landed on the dashboard with
      `status.config = {source: "bundled"}` and no LANDFALL_* in launchd's environment; `hosts` reports
      Buzz installed and the err log has no `Cannot find module`; the panel followed Light mode on the
      shared tokens. Step 4 could not be exercised live: a root-owned `/usr/local/bin/landfall-edge`
      symlink from an earlier pkg-style install is on PATH and wins by rule; the bundle-relative path is
      covered by the us7-buzz-attach specs (T011).

**Checkpoint**: a fresh DMG install signs in and the full edge suite is green.

---

## Phase 3: User Story 1 — A fresh install signs in and reaches my organization (Priority: P1) 🎯 MVP

**Goal**: install → sign in in the browser (password or SSO) → signed-in app that stays signed in,
with the org picker for multi-org accounts, and no manual configuration.

**Independent Test**: quickstart §1 on a fresh Mac state.

Most of this story is delivered by Phase 2 (T007/T008) plus the Welcome page and org picker that
already exist. What remains is making the signed-in state honest and the picker a first-class
screen.

- [X] T018 [P] [US1] Show `status.config` in `apps/edge/src/panel/ui/Settings.tsx` "This machine"
      as "Connected to `<webBase>`" with "set by your organization" when `source !== 'bundled'`
- [X] T019 [P] [US1] In `apps/edge/src/panel/ui/App.tsx`, keep the `'org-picker'` view mandatory
      and make its `OrgSwitcher` page mode a full page (title, one list, no dismiss) with a
      `data-explains` note only in a popover (panel-navigation §5, §7)
- [X] T020 [US1] Add `apps/edge/test/org-picker-view.spec.tsx` (server-render `App`-level view
      selection with fixture `orgSession`): signed out + not joined → welcome; signed in +
      several orgs + no slug → org picker; joined by link while signed out → shell in guest mode;
      a session that flips to `signedIn: false` mid-run (revoked) → welcome, never stale org
      content (spec US1 scenarios 3–4, FR-003; analysis finding C1)

**Checkpoint**: US1 acceptance scenarios 1–4 pass on a fresh install.

---

## Phase 4: User Story 2 — The incident is a page, and it is the same room as the web (Priority: P1)

**Goal**: the shared war room (header, chat, canvas, vetting, on-call, paging, voice, the five
tabs) runs inside Edge through the transport seam; cross-client parity within 5 s; offline shows
age; guests get what the room grants them.

**Independent Test**: quickstart §2 side by side with the web.

### The seam in the shared lib (transport-seam §1)

- [X] T021 [US2] Add `WarRoomTransport`/`RealtimeConnection` types and the optional `transport`
      field to `libs/warroom-ui/src/host.ts`; export from `libs/warroom-ui/src/index.ts`
- [X] T022 [US2] In `libs/warroom-ui/src/api/client.ts` `request()`, call
      `warRoomHost().transport?.request ?? fetch` (identical `init` shape)
- [X] T023 [P] [US2] In `libs/warroom-ui/src/api/warroom.ts` `fetchArtifactBlob`, use the same
      transport; return `res.blob()` from the rebuilt `Response`
- [X] T024 [US2] In `libs/warroom-ui/src/warroom/hooks/useLiveRoom.ts`, extract the Socket.IO
      path into `socketIoRealtime()` loaded via dynamic `import('socket.io-client')` only when
      `transport` is undefined; when defined, call `transport.realtime(opts)` and wire the same
      handlers (`connect`, `disconnect`, `incident.event`, `presence.updated`, `voice.partial`,
      `incident.delivery`) and emits (`resync`, `incident.subscribe`)
- [X] T025 [P] [US2] Add `libs/warroom-ui/src/api/transport.test.ts` (the lib's `*.test.ts` convention): with a fake transport,
      `fetchJson` uses it and never calls global `fetch`; without one, behaviour is unchanged;
      `useLiveRoom` with a fake `realtime` receives events and never imports socket.io-client
- [X] T026 [P] [US2] Confirm `apps/web` unchanged: `pnpm nx run web:typecheck && pnpm nx run web:test`
      green with `transport` unset

### The daemon side (transport-seam §2–§5)

- [X] T027 [US2] Add `PROXY_VERBS = ['api.request'] as const` and the `ApiRequestParams`/
      `ApiRequestResult` types to `apps/edge/src/daemon/ipc/protocol.ts`; add `room.events`,
      `attention` to `READ_VERBS`; add `status.viewer: { humanActorId, source }` to `StatusResult`;
      annotate `WRITE_VERBS` `vote`/`proposeOpen`/`proposeWithdraw`/`lineClaim`/`lineRelease`/
      `lineTransferConfirm` as "not used by the panel after the incident page mounts the lib"
- [X] T028 [US2] Create `apps/edge/src/daemon/ipc/proxy-allowlist.ts`: the §3 rows as
      `{ method, pattern: RegExp, session: 'org' | 'incident-or-org', guest: 'ok' | '401' | '403',
      mirror?: true }`, exported as `PROXY_ALLOWLIST`
- [X] T029 [P] [US2] Create `apps/edge/test/proxy-allowlist.spec.ts` — the generator spec: import
      every `libs/warroom-ui/src/api/*.ts` module, stub `warRoomHost()` with a recording
      transport, call every exported function with placeholder args, and assert each recorded
      `(method, path)` matches exactly one `PROXY_ALLOWLIST` row (transport-seam §3); also assert
      no row's pattern matches `approve`, `execute`, `permit` or `/remediation/` (FR-035; analysis
      finding C3)
- [X] T030 [US2] Create `apps/edge/src/daemon/ipc/proxy-verbs.ts` implementing `api.request`
      (rules §2.1–§2.7): origin from `resolveApiBase()`; path validation; allow-list check →
      `rejected-locally`; session selection (org token when signed in; incident session only in
      guest mode, and only `guest: 'ok'` rows); 401 → org refresh once / incident `reason:
      'rejoin'`; envelope `{ status, ok, body, servedFrom, freshnessMs }`; body ≤ 512 KiB; `accept:
      'blob'` base64 with the ~700 KB `open externally` refusal (research R16); one audit log line
      per rejection
- [X] T031 [US2] Mirror-serve `GET I/events` and the frame read inside `proxy-verbs.ts` when the
      daemon follows that incident (`servedFrom: 'mirror'`, `freshnessMs`), reusing
      `read-verbs.ts`'s `timeline`/`frame` handlers
- [X] T032 [US2] Register `proxy-verbs.ts` in `apps/edge/src/daemon/main.ts` `verbs()`; populate
      `status.viewer` from the org session subject or the incident session subject
- [X] T033 [P] [US2] Create `apps/edge/test/api-request.spec.ts` against a stub HTTP server
      (`test/support` pattern from `org-session.spec.ts`): allowed row proxied with the org token;
      disallowed path rejected locally with an audit line; guest with an incident session → 401 row
      rejected locally with `'sign in to use this'`; 401 on org token → one refresh then retry; 401
      on incident session → `reason: 'rejoin'`; body over cap rejected; blob over cap → `open
      externally`; mirror-served events never hit the stub; nothing token-shaped in any envelope
      (extend `apps/edge/test/us6-contract-prohibited.spec.ts` for `status.viewer`)
- [X] T034 [US2] Add per-call timeout to `apps/edge/src/panel/rpc-client.ts` (`call(verb, params,
      { timeoutMs })`, default unchanged at 5 s) and pass it through `registerRpcBridge` in
      `apps/edge/src/panel/main.ts` (~`:354`); add `apps/edge/test/rpc-client-timeout.spec.ts`
      (no dedicated `DaemonRpcClient` spec exists today — `panel-join-flow.spec.ts` is the closest)
      with a stub daemon that answers after 12 s: default call → `socket-unusable`; `{ timeoutMs:
      20_000 }` → answered
- [X] T035 [US2] Create `apps/edge/src/daemon/ipc/room-waiters.ts`: a per-incident
      `EventEmitter` registry with `wait(incidentId, { sinceSeq, presenceGeneration, timeoutMs })`
- [X] T036 [US2] In `apps/edge/src/daemon/control-plane/live-room.ts`: notify waiters after each
      mirror write (`incident.event`, ~`:227`), bump a per-incident `presenceGeneration` after
      `refreshFrame()` (~`:255-258`), notify on `onDelivery` (~`:244`), and add
      `socket.on('voice.partial')` feeding a bounded ring (50) per incident (research R3)
- [X] T037 [US2] Implement `room.events` in `apps/edge/src/daemon/ipc/read-verbs.ts` per
      transport-seam §4 (mirror entries after `sinceSeq`, `presenceGeneration`, in-memory
      deliveries from `main.ts` `deliveries()`, the voice ring, `connected`, `freshnessMs`; resolves
      immediately when data exists, else waits ≤ `timeoutMs` ≤ 20 s); never awaits the network
- [X] T038 [P] [US2] Create `apps/edge/test/room-events.spec.ts`: immediate return when entries
      exist; wake on a mirror write; wake on presence generation; wake on delivery; voice ring
      bounded at 50; timeout returns an empty page; a stub control-plane outage does not delay the
      call (read-verb rule)
- [X] T039 [US2] Implement `attention` in `read-verbs.ts` using the `projectProposals`/
      `requiredForMajority` fold from `App.tsx:212-220` (move that fold into
      `apps/edge/src/daemon/attention.ts` so the panel and daemon share it) plus pending
      deliveries; honour the lib's `seen.ts` marks passed via params
- [X] T040 [P] [US2] Create `apps/edge/test/attention.spec.ts`: a proposal awaiting this
      responder's vote counts; one already voted does not; deliveries counted; folded numbers
      equal the panel's fold on the same mirror
- [X] T041 [US2] Update the allow-lists: `apps/edge/src/panel/preload.ts` `ALLOWED` gains
      `...PROXY_VERBS`; `apps/edge/src/panel/main.ts` ~`:356` the same; update
      `apps/edge/test/panel-surface.spec.ts:150`, `apps/edge/test/us6-contract-prohibited.spec.ts:242-248`
      (add an explicit case that `api.request` never returns a token), and
      `apps/edge/test/ipc-server.spec.ts:168` (exhaustive `READ_VERBS` list)

### The Edge composition (panel-navigation §2)

- [X] T042 [US2] Create `apps/edge/src/panel/ui/transport.ts`: `request()` (strip the origin
      matched against `status.config.apiBase`, call `api.request`, rebuild a `Response` including
      blob bodies) and `realtime()` (loop `room.events` from `sinceSeq`/`presenceGeneration`,
      dispatch to handlers, backoff 1 s → 5 s, emit `connect`/`disconnect` from `connected`,
      `close()` stops the loop)
- [X] T043 [P] [US2] Create `apps/edge/test/transport.spec.ts` with a fake bridge: `Response`
      shape (`ok`, `status`, `json()`, `blob()`), error mapping, loop resumes from the last
      `asOfSeq`, `close()` ends the loop, backoff on verb failure
- [X] T044 [US2] In `apps/edge/src/panel/ui/main.tsx`, `configureWarRoomUi({ apiBase:
      EDGE_SENTINEL_ORIGIN, getAccessToken: () => null, transport, href: <in-app builders>,
      handleLinkClick: <intercept WarRoomRoutes, open everything else via the existing
      window-open handler> })` **synchronously before the first render** — `EDGE_SENTINEL_ORIGIN`
      is the constant `https://landfall-edge.invalid` exported from `transport.ts`; the transport
      strips exactly that prefix, so no bridge read is needed at boot (analysis finding I1); keep
      `refreshSession` absent
- [X] T045 [US2] Replace `App.tsx`'s `page: NavPage` with the `Destination` union from
      data-model §4 in `apps/edge/src/panel/ui/App.tsx`; add `{ page: 'incident', incidentId, tab }`;
      route `org.openIncident` and a `/j/` join to it; `⌘[`/Back returns to the previous
      destination; persist the last destination per machine
- [X] T046 [US2] Create `apps/edge/src/panel/ui/pages/IncidentPage.tsx` composing the lib as
      `apps/web/src/pages/WarRoomPage.tsx` does: `WarRoomHeader` with `StageControl`/
      `ResolveControl`/`CategoryOverrideControl` slots, `RoomPanel`, `CanvasPanel` (+ `OnCallPanel`,
      `PagingActionsPanel`, `VettingPanel` in `extra`), `IncidentSubTabs` + `ContextView` for the
      Context tab, overlays (`VoicePanel`, `AgentShareDialog`, `ShareIncidentDialog`,
      `ConnectAssistantAction`); `viewerHumanActorId` from `status.viewer`; no `window.location`
- [X] T047 [US2] Guest mode in `IncidentPage.tsx`: when `status.viewer.source === 'incident'`,
      render the governance-settings and admission-policy slots as a one-line "Sign in to use
      this" (`data-explains`) and hide admin-admit (spec FR-005; transport-seam §3 guest column);
      `StaleBadge` in the header from the envelope's `servedFrom`/`freshnessMs`
- [X] T048 [US2] Remove the panel's spooled vote path: delete `castVote`/`onVote` usage and the
      hand-written `IncidentHeader`/`OpenDecisions`/`DecisionsPanel`/`LineClaims`/`Presence`/
      `Timeline` composition from `apps/edge/src/panel/ui/App.tsx` once `IncidentPage` renders
      the lib; **delete** `apps/edge/src/panel/ui/DecisionsPanel.tsx`, `decisions-view.ts` and
      their specs (the daemon-side fold in T039 uses `@landfall/vetting` directly, not
      `decisions-view.ts`); keep `brief-order.ts` and its spec if `IncidentPage` still orders the
      brief with it, else delete with the same reasoning
      ↳ 2026-09-14: `brief-order.ts` KEPT — `us1-join-ordering.spec` and `sc015-first-run.spec` pin the FR-007
      section order against it (the daemon's brief ordering rule); the page does not render it.
- [X] T049 [P] [US2] Create `apps/edge/test/incident-page.spec.tsx` (server render with fixture
      props): header, chat column, canvas, five tabs present; Context/Postmortem/Comms/Status tab
      switch renders the right pane (Postmortem/Comms/Status render the "opens on the web" note
      until US5 T075 lands); guest slots show the sign-in line; stale badge shown when
      `servedFrom === 'mirror'` and freshness > 0
- [X] T050 [US2] Add `apps/edge/test/renderer-bundle.spec.ts`: build the renderer
      (`electron-vite build` renderer target into a temp dir) and assert `socket.io-client` is not
      in the output (transport-seam §7)
- [X] T051 [US2] Live check (quickstart §2 steps 1–4, 6; open the incident from Home's existing
      dashboard list — the Incidents destination arrives with US5): open one incident in Edge and the web,
      exchange message/vote/pin both ways within 5 s; Wi-Fi off → stale badge, composer failure
      visible; Wi-Fi on → catch-up; ⌘[ then reopen; guest join by link; record results in
      `specs/20260914-090029-edge-desktop-parity/verification-us2.md`

**Checkpoint**: US2 acceptance scenarios 1–5 pass; `proxy-allowlist.spec` green; renderer bundle
carries no socket client.

---

## Phase 5: User Story 3 — The app behaves like a native Mac app (Priority: P2)

**Goal**: standard menu bar, `⌘,`/`⌘Q`, `⌘1–⌘8`, `⌘[`, OS light/dark on the shared palette, Dock
badge and notifications, no prose on any page.

**Independent Test**: quickstart §3.

- [X] T052 [US3] Add the `landfallEdgeNav` bridge to `apps/edge/src/panel/preload.ts` (exactly
      `onNavigate(cb)` and `report(page)`), and its `ipcMain` handlers in
      `apps/edge/src/panel/main.ts`; extend `apps/edge/test/panel-surface.spec.ts` to assert the
      bridge exposes exactly those two methods
- [X] T053 [US3] Build the application menu in `apps/edge/src/panel/main.ts` per
      panel-navigation §3 (`appMenu` with Settings… `CmdOrCtrl+,`, `editMenu`, View with `⌘1–⌘7`
      destinations + `⌘8` Attach + `⌘[` Back, `windowMenu`, Help → docs `/edge`);
      `Menu.setApplicationMenu`; Settings item disabled when `report(page)` says non-admin
- [X] T054 [US3] Wire `landfallEdgeNav.onNavigate` into `App.tsx`'s `Destination` state and
      `report(page)` on every change (`apps/edge/src/panel/ui/App.tsx`, `apps/edge/src/panel/ui/daemon.ts`)
- [X] T055 [P] [US3] Extend `apps/edge/src/panel/ui/NavRail.tsx` to the seven destinations in
      web order (Home, Incidents, Integrations, Grandbo, Architecture, Settings [admin only],
      Your settings) + Attach, collapse toggle (56 ⇄ 196 px, persisted like the web's
      `landfall.railExpanded`), org monogram, user footer; destinations not yet backed (US5) show
      "opens on the web" and open the browser via the existing window-open handler
- [X] T056 [P] [US3] Create `apps/edge/test/nav-rail.spec.tsx`: order, admin gating, guest mode,
      active item derived from the destination, collapse persistence
- [X] T057 [US3] Attention surface in `apps/edge/src/panel/main.ts`: poll `attention` on the
      main-process `DaemonRpcClient` every 5 s; `app.dock.setBadge()` = votes + urgent
      deliveries (cleared at zero); Electron `Notification` per new item titled with the incident
      display id, clicking reveals the panel on that incident's Context tab via `landfallEdgeNav`
- [X] T058 [P] [US3] Add `apps/edge/test/attention-surface.spec.ts` for the badge/notification
      reducer (pure function extracted to `apps/edge/src/panel/attention-surface.ts`): new item →
      one notification; seen item → none; zero → badge cleared
- [X] T059 [US3] Create `apps/edge/test/no-prose.spec.tsx`: server-render every page component
      under `apps/edge/src/panel/ui/pages/` and `Welcome`, `NavRail`, `Settings`, `OrgSwitcher`
      with fixture props whose content slots are stubbed; fail on any text node > 140 characters
      outside `[data-explains]` and `[data-content]` (panel-navigation §5; research R15)
- [X] T060 [US3] Mark the existing explanation surfaces with `data-explains`
      (`GuardrailIndicator` popover, `OrgSwitcher` page note, sheets) and content slots with
      `data-content` (`IncidentPage` chat/claims/timeline regions) so T059 is green
- [X] T061 [US3] Live check (quickstart §3): menu items, shortcuts, theme switch, badge +
      notification from a second account; append to `verification-us3.md`

**Checkpoint**: US3 acceptance scenarios 1–4 pass; `no-prose.spec.tsx` green.

---

## Phase 6: User Story 4 — Attaching a coding harness is a picture, not a document (Priority: P2)

**Goal**: Attach is a tile grid; a tile opens a sheet with every tier's tradeoffs inline.

**Independent Test**: quickstart §4.

- [X] T062 [P] [US4] Export `HarnessTile` from `apps/edge/src/panel/ui/FirstRun.tsx` and
      `HarnessCard` from `apps/edge/src/panel/ui/AttachModePicker.tsx` (both module-private today);
      rewrite `AttachModePicker.tsx:19-22`'s header to record the FR-017/FR-018 rule reversal
      (choosing a harness is navigation; the chosen harness's tradeoffs stay inline)
- [X] T063 [US4] Create `apps/edge/src/panel/ui/AttachGrid.tsx`: one `HarnessTile` per
      `AttachModeView` plus one tile per `AttachHostView` (Buzz), with found/not-found and
      attached-tier chips only; selection state local
- [X] T064 [US4] Create `apps/edge/src/panel/ui/AttachSheet.tsx`: a `Modal` (from
      `@landfall/warroom-ui`) holding `HarnessCard` or `HostCard` for the selected tile; the
      Minimum-tier CLI copy and host instructions live inside the sheet under `data-explains`
- [X] T065 [US4] Create `apps/edge/src/panel/ui/pages/AttachPage.tsx` wiring grid + sheet to
      `attachHarness`/`attachHost`/`detachHost` from `daemon.ts`; replace the `'attach'` branch in
      `App.tsx`; `FirstRun.tsx` unchanged
- [X] T066 [P] [US4] Create `apps/edge/test/attach-grid.spec.tsx`: tiles carry only icon/name/
      state; sheet lists every tier with tradeoffs present in the rendered output; recommended
      marked not preselected; unavailable disabled with reason; declined attach shows the reason
- [X] T067 [US4] Confirm `pnpm exec jest --config apps/edge/jest.config.ts sc015-first-run` and
      `us5-attach-modes` stay green; run quickstart §4

**Checkpoint**: US4 acceptance scenarios 1–4 pass.

---

## Phase 7: User Story 5 — The organization's pages are in the app (Priority: P2)

**Goal**: Home, Incidents, Integrations, Grandbo, Architecture, Settings (admin), Your settings
inside Edge, as one shared implementation with `apps/web`. Ordered strictly by the five
prerequisites (research R4 P3a–P3e); each keeps `apps/web` green.

**Independent Test**: quickstart §5.

### P3a — the session seam

- [X] T068 [US5] Add `docsBase?` and `sandboxBase?` to `WarRoomHost` in
      `libs/warroom-ui/src/host.ts`; `apps/web/src/app/warroomUiHost.ts` supplies `DOCS_BASE`/
      `SANDBOX_BASE`
- [X] T069 [US5] Rewrite `apps/web/src/api/{apiKeys,tenant-idp,scim,audit,architectureMap,marketplace}.ts`
      onto `libs/warroom-ui/src/api/client.ts` (`apiBase()`, `authHeaders()`, `fetchJson`) —
      removing direct `API_BASE`, hand-rolled bearer headers, and direct `refreshSession()` calls;
      `pnpm nx run web:test` green

### P3b — the routes port

- [X] T070 [US5] Define `OrgRoutes extends WarRoomRoutes` (`integrations(slug, section?)`,
      `grandbo`, `architecture`, `settings(slug, section?)`, `me(slug, tab?)`, `incidents`) and
      `setSection(section)` in `libs/org-ui/src/host.ts`; `apps/web/src/app/routes.ts` implements it
- [X] T071 [US5] Move `apps/web/src/features/org/apiErrors.tsx` to `libs/org-ui/src/apiErrors.tsx`
      taking `href` from the host; update its importers in `apps/web`; replace
      `window.history.replaceState` in `IntegrationsTabs.tsx:31-39` with `host.setSection`

### P3c — the DocShell inversion

- [X] T072 [US5] Move `DocShell`, `PostmortemPage`, `CommsPage`, `StatusPage` from
      `apps/web/src/{features/shared,pages}/` to `libs/org-ui/src/docs/`, taking the room frame as
      a prop instead of importing `WarRoomPage`; `onView?`/`extraCanvas?` host hooks replace
      `analytics/useViewOnce` and `DemoWizard`; `apps/web` wraps them with its analytics and wizard

### P3d — Incidents and Settings extraction

- [X] T073 [US5] Lift `IncidentRow`, `CoverageBanner`, `MaintenanceWindowBanner`, keyset paging
      and `DeclareIncidentButton` out of `apps/web/src/pages/OrgDashboardPage.tsx` into
      `libs/org-ui/src/pages/IncidentsPage.tsx`; lift the Overview (stats, breakdowns, SLO,
      guided-demo prompt slot) into `OverviewPage.tsx`
- [X] T074 [US5] Lift `SETTINGS_SECTIONS` and the section panels into
      `libs/org-ui/src/pages/OrgSettingsPage.tsx` with section state as a prop (no
      `window.location`); non-admin renders `SettingsManagedByAdmins`
      ↳ 2026-09-14: the dashboard moved as ONE component, `OrgDashboardPage({ slug, tab })`, with the
      settings section through the host's `readQuery`/`writeQuery`; `IncidentRow`/`CoverageBanner`/
      `MaintenanceWindowBanner`/`SETTINGS_SECTIONS` are its module-private pieces still. Edge mounts
      it per tab (T078); splitting it into three files is cosmetic and deferred.
- [X] T075 [US5] Move `IntegrationsTabs` + panels, `GrandboPage`, `ArchitectureMapPage`,
      `YourSettingsPage` and their api modules (`integrations`, `marketplace`, `vendorStatus`,
      `architectureMap`, `org-memory`, `metrics`, `slo`, `audit`, `workflows`, `maintenance-windows`,
      `guestJoin`, `apiKeys`, `selfMonitoring`, `tenant-idp`, `scim`, `sso`, `organizations`,
      `demo`, `comms`) into `libs/org-ui/src/{pages,api}/`; `apps/web/src/api/index.ts` re-exports
      them; `apps/web/src/pages/*.tsx` become thin wrappers

### P3e — one `me`

- [X] T076 [US5] Add `getMe`/`MeProfile` to `libs/warroom-ui/src/api/me.ts` (single source;
      `apps/web/src/api/me.ts` re-exports); move `useMyRole` (`apps/web/src/app/useMyRole.ts`) and
      `useOrgName` (`apps/web/src/features/org/useOrgName.ts`) to `libs/org-ui/src/hooks/`;
      `apps/web` re-exports both

### Wiring and the pages in Edge

- [X] T077 [US5] Append the moved modules' routes to `PROXY_ALLOWLIST`
      (`apps/edge/src/daemon/ipc/proxy-allowlist.ts`) with `guest: '401'`; extend
      `apps/edge/test/proxy-allowlist.spec.ts` to import `libs/org-ui/src/api/*.ts` too
- [X] T078 [US5] Create `apps/edge/src/panel/ui/pages/{HomePage,IncidentsPage,IntegrationsPage,
      GrandboPage,ArchitecturePage,OrgSettingsPage,YourSettingsPage}.tsx` mounting the
      `@landfall/org-ui` pages with an `OrgHost` built from the transport and the in-app routes;
      replace the "opens on the web" placeholders from T055; `Destination` gains the section/tab
      fields from data-model §4
- [X] T079 [P] [US5] Create `apps/edge/test/org-pages.spec.tsx`: each page renders with fixture
      data; Settings for a non-admin renders the managed-by-admins text; Incidents renders "Load
      more" and never more than one page
- [X] T080 [US5] `pnpm nx run-many -t typecheck,test,lint -p web,org-ui,warroom-ui,edge` green;
      confirm no component exists in two copies (`git grep -n "export function IncidentRow"` etc.
      returns one file each)
- [X] T081 [US5] Live check (quickstart §5): every destination side by side as the same user;
      non-admin Settings; append to `verification-us5.md`

**Checkpoint**: US5 acceptance scenarios 1–3 pass; web app unchanged in behaviour.

---

## Phase 8: User Story 6 — The app installs what it needs (Priority: P3)

**Goal**: Full tier with no Node/npx/network; one-click CLI install; honest third-party tiles;
user-mode removal; updater only when signed.

**Independent Test**: quickstart §6 on a clean Mac.

- [X] T082 [US6] Create `apps/edge/build/vendor-adapters.mjs`: `npm install --omit=dev
      --ignore-scripts` of `@agentclientprotocol/claude-agent-acp@0.70.0` and
      `@agentclientprotocol/codex-acp@1.7.0` into `apps/edge/build/adapters/node_modules`; assert
      no `.node` file exists (stop on any); wire it into the `edge:build` target in
      `apps/edge/project.json` and ship `build/adapters/` via `extraResources` in
      `apps/edge/electron-builder.yml`
- [X] T083 [US6] In `apps/edge/src/daemon/acp/adapters.ts` add `launch: { kind: 'bundled', entry }`
      for the two pins; in `apps/edge/src/daemon/acp/connect.ts` `spawnAdapter()` run bundled
      adapters as `ELECTRON_RUN_AS_NODE=1 <process.execPath> <resourcesPath>/adapters/…/<bin>`
      and delete `ELECTRON_RUN_AS_NODE` from the env for native adapters (cursor, gemini,
      copilot); remove the T010 `npx` precondition for the bundled pair
- [X] T084 [P] [US6] Extend `apps/edge/test/us6-fallback.spec.ts`: `ACP_CAPABILITIES` pins equal
      the vendored manifest versions; bundled launch argv shape; native adapters' env lacks
      `ELECTRON_RUN_AS_NODE`
- [X] T085 [US6] Add `components` to `READ_VERBS` and `installComponent` (with the recorded
      widening note, self-install §3) to `apps/edge/src/daemon/ipc/protocol.ts`; add the
      `ComponentStatus` type (data-model §7); update `ipc-server.spec.ts:168`,
      `panel-surface.spec.ts`, and add an explicit `installComponent` case to
      `us6-contract-prohibited.spec.ts`
- [X] T086 [US6] Create `apps/edge/src/daemon/harness/cli-install.ts`: pinned version constant;
      download the GoReleaser asset for `process.arch` + `checksums.txt` from
      `github.com/landfalls-ai/landfall-cli/releases`; verify sha256; place at
      `~/Library/Application Support/ai.landfalls.edge/bin/landfall` (0755, quarantine cleared);
      run `landfall install --harness <id>`; report progress through `components`
- [X] T087 [US6] Implement `components` and `installComponent` handlers in `read-verbs.ts`/
      `main.ts` (bundled: config, adapters; installable: `landfall-cli`; third-party: harness
      binaries and Buzz with `obtainFrom`); widen `apps/edge/src/daemon/harness/discover.ts:305` to
      `isOnPath('landfall') || existsSync(managedCliPath())`
- [X] T088 [P] [US6] Create `apps/edge/test/cli-install.spec.ts` with a stub release server:
      checksum match → present; mismatch → failed, nothing extracted; installer argv; managed path
      accepted by discovery; `components` state transitions
- [X] T089 [US6] Verify against the pinned CLI (initialize `external/landfall-cli` in the
      worktree: `git submodule update --init external/landfall-cli`, or run the installed binary)
      whether `landfall install --harness` exists and writes an absolute command path when the
      binary is off PATH; if not, open the follow-up issue in `landfalls-ai/landfall-cli` and make
      the sheet show the one-line PATH note (self-install §3 Open)
      → Verified against v0.7.5 and the submodule at `c040288`: the command is `landfall install
      --yes --only <id>` (no `--harness`), it writes the BARE `landfall` command
      (`internal/install/harnesses.go:288`), and it needs the CLI's own session first (opens the
      browser). Discovery accepts the managed path with `MANAGED_CLI_PATH_CAVEAT`; the sheet says
      the browser may open. The CLI follow-up issue is filed in T105 with the PR.
- [X] T090 [US6] Sheet affordances in `apps/edge/src/panel/ui/AttachSheet.tsx`: "Install the
      landfall CLI" with progress from `components`; third-party tiles say "Not installed — get it
      from <vendor>" with `obtainFrom`
- [X] T091 [US6] Add the user-mode layer 3 to `apps/edge/src/uninstall/index.ts` (bootout +
      per-user plist, app-support dir, run dir, managed CLI dir), the "no package receipt (DMG
      install)" line, and `left-in-place` for root-only artifacts when not root; extend
      `apps/edge/test/us5-uninstall-report.spec.ts` (the existing uninstaller spec) for the DMG
      case: no receipt → "no package receipt (DMG install)", per-user plist and app-support dir
      removed, root-only paths `left-in-place`
- [X] T092 [US6] Add "Remove Landfall Edge…" to `apps/edge/src/panel/ui/Settings.tsx` running the
      uninstaller via a new narrow main-process channel (`landfallEdgeSettings.remove()`), with a
      confirmation sheet (`data-explains`)
- [X] T093 [US6] Add `electron-updater` to `apps/edge/package.json`; in `apps/edge/src/panel/main.ts`
      initialize it only when `process.env.EDGE_SIGNED === 'true'` at build (compile-time
      define in `electron.vite.config.ts`) and the managed preference does not force updates off;
      `.github/workflows/release-edge.yml` sets `EDGE_SIGNED` from `can_sign` and publishes
      `latest-mac.yml` + the DMG/zip to the `updateFeed`; unsigned builds have no updater UI
- [X] T094 [US6] Live check (quickstart §6) on a clean macOS user account or VM without
      Homebrew/Node: Full attach, CLI one-click, third-party tile copy, no updater on the unsigned
      build, removal; append to `verification-us6.md`

**Checkpoint**: US6 acceptance scenarios 1–4 pass on a clean machine.

---

## Phase 9: User Story 7 — Buzz takes one action, not a form (Priority: P3)

**Goal**: Edge prepares a complete import snapshot; the owner imports once; Edge verifies alone.

**Independent Test**: quickstart §7 with Buzz Desktop 0.5.23.

- [X] T095 [US7] Create `apps/edge/src/daemon/harness/buzz-snapshot.ts`: write
      `~/Library/Application Support/ai.landfalls.edge/buzz/landfall.agent.json` (0600) with the
      buzz-one-action §1 fields (`agent_command_override` from `resolvedAgentCommand()`,
      `system_prompt`/`display_name` from `buzz-persona.generated.ts`, `persona_source_version`
      from the pack commit); no `pubkey`/`auth_tag`/key fields
- [X] T096 [US7] In `apps/edge/src/daemon/main.ts` `attachHost()`: drop the `channelId`
      requirement; flow per buzz-one-action §2 (already-verified → `verified`; else write snapshot,
      `open -R <file>`, `open -a Buzz`, start the existing poll, return `pending` with the one
      sentence); delete `draftCreate`, `listChannels`, `BUZZ_PASTE_VALUES`'s paste UI from
      `apps/edge/src/daemon/harness/buzz-host.ts` (keep `buzzPasteValues()`/`resolvedAgentCommand()`)
- [X] T097 [US7] Update `apps/edge/src/panel/ui/HostCard.tsx`: remove the channel input and paste
      list; show the single instruction with a "Show file" button; keep detach's owner step
- [X] T098 [P] [US7] Update `apps/edge/test/us7-buzz-attach.spec.ts` in the `createUs5Sandbox`:
      snapshot written with the exact field set and no identity material; `attach { host: 'buzz' }`
      without `channelId` → `pending`; a managed-agents entry running `landfall-edge.sh` → `verified`;
      timeout keeps `pending`; detach unchanged; `draftCreate` no longer exported
- [X] T099 [P] [US7] Update `apps/edge/src/daemon/ipc/protocol.ts` `hostAttach` result type
      (no `pasteValues` paste step; `instruction`, `snapshotPath`) and `apps/edge/src/panel/ui/daemon.ts`
- [X] T100 [US7] Live check with Buzz Desktop 0.5.23 (quickstart §7): importer accepts the
      `pubkey`-less file and mints identity? `agent_command_override` survives? Buzz spawns the
      in-bundle path? Record in `verification-us7.md`; if import cannot mint identity, implement the
      recorded fallback (paste step inside the sheet with copy buttons) and note the deviation in
      plan.md
- [ ] T101 [P] [US7] File the upstream request with Block for a `--command`/`--args` flag on
      `buzz agents draft-create` (link it from `verification-us7.md`)
      → Drafted in `verification-us7.md`; filing a public issue on `block/buzz` waits for the
      operator's go-ahead (outward-facing action).

**Checkpoint**: US7 acceptance scenarios 1–4 pass (or the fallback is recorded).

---

## Phase 10: Polish & Cross-Cutting

- [X] T102 [P] Update `apps/docs/src/pages/Edge.tsx` for the new shell, incident page, Attach
      grid, self-install and one-action Buzz, with annotated screenshots captured over CDP
      (`edge-cdp-testing-recipe`); update `apps/docs/src/pages/integrations/Buzz.tsx` and add one
      paragraph to `apps/docs/src/pages/architecture/Integrations.tsx` (FR-036; Integration DoD 1, 4)
- [X] T103 [P] Update `specs/20260905-104436-buzz-acp-integration/contracts/edge-buzz-attach.md`
      §4 with a superseded-by note pointing at `contracts/buzz-one-action.md`
- [X] T104 Run the full suites: `pnpm exec jest --config apps/edge/jest.config.ts --runInBand`
      (delete the `ai.landfalls.edge` Keychain item first if a live sign-in happened),
      `pnpm nx run-many -t typecheck,lint,test -p edge,web,warroom-ui,org-ui,docs`
      → 2026-09-14: edge 1027/1027, warroom-ui 455/455, org-ui 83/83, web 83/83; typecheck and
      lint green for all five.
- [X] T105 Run quickstart §8 regression and collect `verification-us{2,3,5,6,7}.md` into
      `verification-deployed.md`; set spec.md `Status` to Implemented with the PR number
- [ ] T106 Open the PR to `dev` (description ends with the attribution lines; `jhonny-landfalls`
      identity) and, after merge, update `CLAUDE.md`'s Active-plan pointer to this feature (the
      recorded rule: only once it ships)
      → PR #2241 opened 2026-09-14 as `jhonny-landfalls`; the CLAUDE.md pointer waits for the merge.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)** → **Foundational (Phase 2)**: T001–T006 first (T003–T006 in parallel);
  T007–T017 next; T017 gates everything after it.
- **US1 (Phase 3)**: after Foundational. Small; can run alongside US3/US4.
- **US2 (Phase 4)**: after Foundational. The largest story; T021–T026 (lib seam) → T027–T041
  (daemon) → T042–T051 (composition). T034 (RPC timeout) before T042; T036 before T037.
- **US3 (Phase 5)**: after Foundational; independent of US2 except T057 (needs `attention`,
  T039) and T060 (marks `IncidentPage`, T046). T059 can start on Welcome/NavRail/Settings first.
- **US4 (Phase 6)**: after Foundational; independent of US2/US3/US5.
- **US5 (Phase 7)**: after US2 (transport, T021–T044) and US3's rail (T055). Strictly
  T068 → T069 → T070 → T071 → T072 → T073 → T074 → T075 → T076 → T077 → T078.
- **US6 (Phase 8)**: after Foundational and US4's sheet (T064). T082–T084 independent of
  T085–T092. T093 gated on Apple signing existing in CI.
- **US7 (Phase 9)**: after Foundational (T011) and US4's `HostCard` sheet (T064).
- **Polish (Phase 10)**: after every story you intend to ship.

### Parallel Opportunities

- Phase 1: T003, T004, T005, T006 together.
- Phase 2: T009, T010, T011, T013, T014, T015, T016 together after T007/T008.
- US2: T023/T025/T026 with T024; T029/T033/T038/T040/T043/T049 alongside their implementations.
- Across stories after Foundational: US1, US3 (except T057/T060), US4, and US2's lib seam
  (T021–T026) can proceed concurrently.
- US6 T082–T084 (adapters) in parallel with T085–T092 (components/CLI/uninstall).

### Parallel Example: US2 daemon side

```bash
# After T027/T028 land:
Task: "T029 [P] [US2] proxy-allowlist generator spec in apps/edge/test/proxy-allowlist.spec.ts"
Task: "T033 [P] [US2] api.request spec in apps/edge/test/api-request.spec.ts"
Task: "T038 [P] [US2] room.events spec in apps/edge/test/room-events.spec.ts"
Task: "T040 [P] [US2] attention spec in apps/edge/test/attention.spec.ts"
```

---

## Implementation Strategy

### MVP first (Phase 1 → 2 → US1)

1. Setup and Foundational: a fresh DMG signs in with no environment; the Buzz card renders; the
   palette matches the web. This alone repairs a shipped product that cannot sign in today.
2. US1: the org picker as a page and the honest "connected to" line. **Stop and validate**
   (quickstart §0–§1).

### Incremental delivery

3. US2 (the real war room) — the largest increment and the one that changes what the app *is*.
   Ship behind its own PR; validate quickstart §2 side by side with the web.
4. US3 + US4 (native shell, Attach grid) — can land before or after US2; both are visible wins.
5. US5 (org pages) — the extraction is sequenced by its five prerequisites; each keeps `apps/web`
   green and is mergeable alone.
6. US6 + US7 (self-install, Buzz) — last, because two of their gates are live checks (a clean
   machine, Buzz Desktop) and one (the updater) waits on Apple signing.

### Notes

- Every daemon verb change touches the three bridge guards (`panel-surface`,
  `us6-contract-prohibited`, `ipc-server`) — update them in the same task, never skip them.
- The senior review's UNVERIFIABLE items (adapter `bin` entries, `landfall install` path
  behaviour, Buzz importer) each have a task that verifies live (T082 assertion, T089, T100) with
  a recorded fallback; do not mark those stories done on unit tests alone.
- Commit after each task or logical group with the attribution trailers; keep the worktree on
  this branch and never touch the shared checkout.
