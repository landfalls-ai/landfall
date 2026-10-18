# Verification record: Landfall Edge driven in a real window, and the live-backend docs pictures

Run on 2026-10-18 from the worktree `20261018-ui-overhaul-pictures` (branch at `origin/dev`,
`4f92f0ac`). This closes two items of `verification.md`'s "Still open": the Edge desktop panel had
not been driven in a real window, and the docs pictures that need live backends had not been
retaken. Everything below was run; nothing is inferred from a build or a unit test.

## What was run

- Edge built from the worktree (`pnpm nx run edge:build`), then the **real built daemon**
  (`dist/main/daemon.js`, the `EdgeDaemon` class) and the **real built panel** (`dist/main/index.js`
  in the dev Electron 44 binary) in a real window on this Mac, driven over the Chrome DevTools
  Protocol: `Page.captureScreenshot` for pictures, real `Input.dispatchMouseEvent` and
  `Input.dispatchKeyEvent` for clicks, Tab and Escape, `Runtime.evaluate` for measurements, and a
  watcher on `Runtime.consoleAPICalled`, `Runtime.exceptionThrown` and `Log.entryAdded` for the
  console. The window was resized from the main process (`setContentSize`) to 1160 x 800 (the
  default), 700 x 800 (narrow) and 1456 x 964 (the docs pictures).
- A local Landfall: core-api on port 3007 and the web app on 5181, both from the worktree, against
  the local Postgres, Valkey and OpenFGA. A throwaway user `docs.edge@example.com` (display name Sam
  Rivera) in a new org Acme (`acme-edge`) on the local-only plan row `docs-capture-local`. Its
  password was generated in memory and never written down; when the session lapsed it was reset
  through the product's own password-reset email, read from the local mailhog.
- Edge signed in through its real browser handoff: the daemon's `openBrowser` was replaced by a
  logger, and the logged `/cli-auth?nonce=` URL was opened in a headless Playwright Chromium signed
  in to the local web app, where Connect was clicked.
- Example data: four incidents (two open, two resolved), chat in one room, two invitations, a
  Kubernetes agent and a MySQL agent fed the same `/agents/v1/register` and `/heartbeat` payloads a
  real agent sends (shapes from `apps/core-api/test/integration/cluster-agent.integration-spec.ts`),
  two rooms with those agents added (`.../agents/:integrationId/:connectionId/involve`), and the
  official `prom/prometheus:v3.0.1`, `grafana/loki:3.2.1` and `grafana/grafana:11.4.0` images on
  local ports 19090, 13100 and 13000 with a few example log lines and a Grafana service account.

## Isolation (the installed, signed-in Landfall Edge on this Mac was not touched)

- Throwaway roots: `HOME=/private/tmp/claude-501/lfe/home`, `XDG_STATE_HOME=/private/tmp/claude-501/lfe/state`
  (short on purpose: a Unix socket path is capped at 104 bytes and the scratchpad path alone is 108),
  Electron `--user-data-dir` and `app.setPath('userData' | 'sessionData' | 'crashDumps' | 'logs')`
  in the scratchpad, `LANDFALL_TEST_SYSTEM_ROOT` for the uninstaller's root checks, and a `PATH` of
  two stub harness scripts plus the system directories.
- Paths confirmed from the code before anything started, and asserted at start by the launcher
  (any path under `/Users/` aborts): socket `.../lfe/state/landfall-edge/run/<key>.sock`, lock,
  mirror, spool, change journal, workspace directory, app support, the CLI daemon socket and the
  bundled config all resolved under the throwaway roots; `os.homedir()` followed `HOME`.
- No Keychain access at all: the daemon was constructed with in-memory `credentialStore` and
  `keyStore` (the two constructor options the suites use), and the panel ran with
  `--use-mock-keychain`. No `security` command was run.
- The panel's in-process dev daemon (which would default to the Keychain stores) was suppressed by
  the launcher, which also replaced `shell.openExternal`, `app.setLoginItemSettings` and the
  daemon's `openBrowser` and `openExternal` with loggers, and forced the Remove channel to a dry run
  whatever the sheet asked (the log shows `remove forced to a dry run`).
- Edge pointed at `http://localhost:3007` and `http://localhost:5181` only. An attempt to make the
  local core-api print `https://api.landfalls.ai` in the agent install command (a display-only
  setting) was refused by the session's safety checks and not pursued; that address is blurred in
  the pictures instead.
- Before and after: the installed daemon kept its PID (996, started 2026-10-11),
  `launchctl print gui/$(id -u)/ai.landfalls.edge` reports it loaded, and its user data directory's
  modification time is unchanged (2026-10-11 19:36:13).

## What was checked in the window, and what was seen

| Area | 1160 px | 700 px |
|---|---|---|
| First run (Looking for AI harnesses), Next | crashed to a blank window (fixed, see 1) | |
| Welcome, browser sign-in | works | |
| Home (KPIs, Happening now, Join a war room) | no overflow | no overflow |
| Incidents: Open, Closed, All, search "payments" | right rows each time, query kept in the destination | no overflow |
| War room: header, pane switch, canvas, chat, People popover with Voice, Beacon and scope popovers | header covered the status bar (fixed, see 4); stale badge on a live room (fixed, see 5) | one pane at a time, Chat, Canvas, Context, More (Postmortem, Comms) |
| Settings: grouped navigation, Members, Sign-in and SSO, Audit log with a row opened | grouped navigation shows | Members menu button |
| Integrations: catalog, Grafana detail (drawer at 1160, docked at 1500 in the web app) | Escape closes the drawer, focus back on the card | last row under the contact banner (fixed, see 6) |
| On-call (New schedule drawer), Company second brain (Map, List, Wiki, Improvements), Architecture (Graph, List), Your settings | no overflow, Escape and focus work | no overflow |
| Rail and `--rail-width` | icons at 1160 (80 px), labels from 1280 px, follows the window | |
| Light theme (Your settings, Appearance) | lost on every launch (fixed, see 9) | |

The console watcher saw exactly two kinds of error in the whole run, both fixed below (React #310
and the CSP refusal of a bare `fetch`); none after the fixes. The microphone was not unmuted
(it would raise a macOS permission prompt for the Electron binary) and Launch at login was not
toggled.

## Defects found and fixed

1. **A fresh install went blank after the first-run wizard.** Two hooks sat after `PanelApp`'s
   first-run early return, so the render after Next called two more hooks and React threw #310.
   Present since #2241. Fix: `apps/edge/src/panel/ui/App.tsx:368` (both hooks moved above the
   return). Test: `apps/edge/test/panel-app-hooks.spec.tsx` (records the hooks `PanelApp` calls with
   the wizard showing and after, requires the same sequence; it failed with exactly the two extra
   hooks before the fix).
2. **Room push never connected; every room polled.** Vite replaced `ws`'s optional `bufferutil` with
   an empty object, so the require in ws's try/catch never threw and every masked frame of 48 bytes
   or more called `undefined`. Every Socket.IO CONNECT carries a token, so the daemon's room socket
   always failed silently ("push unavailable, polling"). This affects the packaged app too (same
   bundle). Fix: `apps/edge/electron.vite.config.ts:196` (ws's own `WS_NO_BUFFER_UTIL` and
   `WS_NO_UTF_8_VALIDATE` switches defined at build time). Test:
   `apps/edge/test/socket-io-bundle.spec.ts` runs the built `dist/main/socket-io.js` against a
   minimal WebSocket server and reads its first frame (fails without the fix, passes with it, skips
   when there is no build).
3. **Three org reads bypassed the transport.** `getDemoStatus`, `getBurnRate` and
   `getSelfMonitoringCoverage` called a bare `fetch`, which the panel's CSP refuses (seen on every
   Home load). Shared code, fixed in the three smallest files: `libs/org-ui/src/api/demo.ts:23,43`,
   `libs/org-ui/src/api/slo.ts:54`, `libs/org-ui/src/api/selfMonitoring.ts:48` (now `fetchResponse`
   and `fetchJson`). The daemon then refused them as unknown calls, so they got proxy rows:
   `apps/edge/src/daemon/ipc/proxy-allowlist.ts:221,361,362`; the web wizard's LocalStack
   confirmation is recorded as deliberately not proxied. Tests: `apps/edge/test/lib-network-sites.spec.ts`
   now also requires `libs/org-ui` to have no network site of its own;
   `apps/edge/test/proxy-allowlist.spec.ts` caught the missing rows.
4. **The room covered the panel's status bar.** The war room is a fixed layer pinned to the window
   top; in Edge that hid the guardrail indicator (which `App.tsx` says must not depend on the page)
   and cut "Reconnecting…" to "Reconne". Fix: `apps/edge/src/panel/ui/room-top.ts` (new; measures
   the status bar and publishes `--edge-room-top`), `App.tsx:374,504`, `panel.css:1195`. Test:
   `apps/edge/test/rail-width.spec.ts` (`roomTop` and the CSS rule).
5. **"Stale · 2m ago" on a quiet, connected room.** A followed room is always served from the
   mirror, and its age counted from the last event even with the socket up. Fix: the daemon reports
   a live room's mirror as current (`apps/edge/src/daemon/main.ts:1874`), and the badge needs an age
   past two missed polls (`apps/edge/src/panel/ui/transport.ts:51,54`, used at
   `pages/IncidentPage.tsx:288`). Tests: `apps/edge/test/api-request.spec.ts` (a quiet live room
   reads 0, the age returns when push drops), `apps/edge/test/incident-page.spec.tsx`.
6. **The contact banner covered the last row of a long page, even scrolled to the end.** The org
   page was a shrinking flex item, so its content overflowed its box and the pane's bottom padding
   ended above the overflow. Fix: `panel.css:1300` (`flex: 0 0 auto`, as tall as the page).
7. **The whole panel could be scrolled up out of reach.** contact.css pads `body` by 80 px for the
   web, and the shared table's screen-reader text (`.ds-table-sr`) had the window as its containing
   block, so the window document grew to 1,950 px and a focus or scroll-into-view shifted the panel,
   status bar and all, with no scrollbar to bring it back. Fix: `panel.css:40` (no body padding in
   the panel) and `panel.css:963` (the content pane is the containing block).
8. **A page opened part way down.** The content pane outlived the page, so after scrolling a long
   page the next one started scrolled, its first row under the header. Fix: `App.tsx:541` (one scroll
   pane per destination; filters and search on a page keep it). Tests for 6, 7 and 8:
   `apps/edge/test/rail-width.spec.ts`.
9. **The Light or Dark choice was lost on every launch.** Only the toggle applied it; the panel never
   called `initTheme()` the way the web app's `main.tsx` does, so every launch and every signed-out
   screen followed the OS. Fix: `apps/edge/src/panel/ui/main.tsx:103`. Test:
   `apps/edge/test/panel-theme.spec.ts`.
10. **Escape in a room-bar popover dropped focus on the page body.** The focused panel unmounted under
    the keyboard. Shared code, fixed in the smallest file:
    `libs/warroom-ui/src/warroom/hooks/useDismiss.ts:28,40` (`closeOnEscape` hands focus back to the
    trigger). Test: `libs/warroom-ui/src/warroom/hooks/useDismiss.test.ts`.
11. **Em dashes in the product strings the docs pictures show** (operator rule): attach grid chips,
    the three level labels and their bullets, the first-run copy, guardrail texts, the rail's
    external-item title, the org picker, the daemon-absent banner, the vote notification title and
    the uninstaller's detail lines (`AttachGrid.tsx`, `AttachModePicker.tsx`, `attach-modes.ts`,
    `FirstRun.tsx`, `guardrail-view.ts`, `NavRail.tsx`, `OrgSwitcher.tsx`, `ConnectionState.tsx`,
    `attention-surface.ts`, `daemon/harness/components.ts`, `daemon/harness/discover.ts`,
    `daemon/guardrails/hook-gate.ts`, `daemon/acp/capabilities.ts`, `daemon/main.ts`,
    `uninstall/index.ts`), with the tests that quote them updated.

## Found and left (not Edge code, or by design), and what became of each

Four of the six were fixed afterwards, with a unit test each. A line "Fixed" names where.

- **Fixed.** The browser page Edge's sign-in opens said "Connect the command line?" and "return to
  your terminal", and the audit log recorded the sign-in as "Signed in the command line" plus two raw
  "Auth cli handoff" rows. Edge now adds `client=edge` to the link (`apps/edge/src/daemon/control-plane/auth.ts:151`)
  and to its poll body (`:191`); the page names Landfall Edge for it and keeps the CLI's words for
  everything else (`apps/web/src/features/auth/CliAuthHandoff.tsx:88`, `:111`); the web client sends the
  same word to the handoff (`libs/org-ui/src/api/tenant-idp.ts`, `cliHandoff`'s `client`). core-api
  allow-lists it to the exact word `edge` (`apps/core-api/src/tenant-idp/cli-handoff-client.ts`), passes
  it from both routes (`cli-handoff.controller.ts:74`, `:133`) and records it in the service's audit
  row (`tenant-auth.service.ts:431`). It is a label only: no audience, lifetime or pin reads it. The
  log reads "Signed in from Landfall Edge" on that row and "Signed in from a desktop or terminal app"
  everywhere else, including the interceptor's two request rows, which carry no body and so cannot say
  which app it was (`libs/org-ui/src/features/settings/auditDescribe.ts:76`, `:242`, `:486`). Tests:
  `apps/web/src/features/auth/CliAuthHandoff.test.tsx`, `apps/edge/test/control-plane-auth.spec.ts`,
  `apps/core-api/src/tenant-idp/cli-handoff-client.spec.ts`, `auditDescribe.test.ts`. Two rows per
  sign-in are still written (the request row and the service's row, and one more for the poll); only
  their words changed.
- **Fixed.** Home's Happening now listed the synthetic guided-demo incident while OPEN counted 0. The
  server leaves a demo out of the metrics (`isSyntheticIncident`), so the panel now does the same: a
  `synthetic` incident is not listed as open and does not date "the latest incident"
  (`libs/org-ui/src/features/org/overviewModel.ts:25`). The demo in progress has its own strip on Home
  and the Incidents tab still lists it with its Demo pill. A self-monitoring incident is still listed:
  it is excluded from the metrics only, because it really happened, and the note beside the figures
  already says so. Tests: `overviewModel.test.ts`, `OverviewPanels.test.tsx`.
- **Fixed.** Members (1) counted members while the list also showed two invitations. The heading keeps
  the count of people who have joined and a quiet "2 invited" (or "1 invite expired") follows it
  (`libs/org-ui/src/members/MembersPanel.tsx:144`, `membersModel.ts` `invitationsMeta`, a new `meta`
  slot on `SectionHeader`). Tests: `MembersPanel.test.tsx`, `membersModel.test.ts`,
  `SectionHeader.test.tsx`.
- **Fixed, for the non-secret fields.** A provider form did not show its saved base URL when reopened.
  The listing already returns `nonSecrets`, so the form now starts from the saved value of every field
  the schema does not mark `secret` (`libs/org-ui/src/features/integrations/ProviderDetail.tsx:54`,
  `savedValuesOf`), from the `default` connection the form saves to. Secrets stay blank: the listing
  never carries one, and saving replaces the whole connection and requires each required secret again
  (`IntegrationsService.configure`), so Save behaves as before. A checkbox now also sends its saved
  state back instead of dropping it on a re-save. `key={p.id}` is unchanged. Tests:
  `ProviderDetail.test.tsx`. Left for a decision: keeping a saved secret when it is not retyped needs
  a server-side merge, which is a product choice and not part of this fix.
- **By design, left.** Below 720 px the room covers the Edge rail (the web's phone layout, where ←
  goes back); the rail stays from 720 px.
- Every daemon restart registered a new edge agent in the room, so the People popover listed stale
  "Landfall Edge agent" rows until presence expired (a test artifact of restarting the daemon).

## Docs pictures replaced (same paths and pixel sizes, example data, each inspected)

- Edge, from the isolated panel in the light theme, signed out: `edge/welcome.jpg`,
  `edge/attach-grid.jpg`, `edge/attach-sheet.jpg` (configuration paths blurred),
  `edge/buzz-sheet.jpg` (import path blurred; the attach wrote its file under the throwaway home
  and Finder and Buzz were not opened), `edge/settings-remove.jpg` (a dry run; the local address
  behind the sheet blurred).
- Kubernetes and MySQL, from the local web app: `kubernetes/cluster-connected.png`,
  `kubernetes/install-command.png` (API address and token blurred), `kubernetes/room-card.png`,
  `kubernetes/unreachable.png` (heartbeats paused past 90 s), `mysql/agent-connected.png`,
  `mysql/run-command.png` (API address and token blurred), `mysql/room-card.png`. The commands carry
  the insecure switch a local http API needs; the captions say so.
- Grafana, Loki, Prometheus, from the local web app against the local containers:
  `grafana/test-connection-ok.jpg`, `grafana/integrations-list-configured.jpg`,
  `loki/test-connection-ok.jpg`, `loki/integrations-list-configured.jpg`,
  `prometheus/test-connection-ok.jpg`, `prometheus/integrations-list-configured.jpg`.
- Captions and alt text rewritten on `Edge.tsx`, `integrations/Buzz.tsx`,
  `deploy/EdgeManagedDeployment.tsx`, `integrations/Kubernetes.tsx`, `integrations/Mysql.tsx`,
  `architecture/WarRoomChat.tsx`, `architecture/Integrations.tsx`, `integrations/Grafana.tsx`,
  `integrations/Loki.tsx`, `integrations/Prometheus.tsx` (Connected and a green dot, not
  Configured; no dashes). `pnpm nx run docs:build` passes its prerender gate.

## Not done, and why

- **Coralogix `test-connection-ok.jpg` and `saved-configured.jpg`**: Test connection and the
  save-time check always call `https://api.<domain>` with `domain` limited to seven Coralogix
  regions (`libs/integrations/src/coralogix-adapter.ts`); there is no supported setting that points
  them at a local fake, and no real account was used. Both pictures and captions are unchanged.

## Checks run

- `pnpm nx run-many -t lint typecheck test -p edge docs`: green, edge 1,071 tests.
- `pnpm nx run-many -t lint typecheck test -p org-ui warroom-ui` for the four shared files: green,
  warroom-ui 1,978 and org-ui 1,520 tests.
- `pnpm nx run edge:build` and `pnpm nx run docs:build`: green.

## Screenshots

`screenshots/edge-live/` (WebP): 01 first run; 02 and 03 the blank window after Next, before and
after; 04 and 05 the room over the status bar, before and after; 06 the narrow room with the false
stale badge; 07 the narrow room's More; 08 and 09 the last row under the banner, before and after;
10 and 11 the shifted panel on the audit log, before and after; 12 the People popover with Voice;
13 Settings' grouped navigation; 14 and 15 Home opening part way down, before and after; 16 the
room in the light theme; 17 the Attach grid at 1456 px.
