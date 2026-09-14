# Quickstart: Landfall Edge Desktop Parity — manual verification

**Feature**: `specs/20260914-090029-edge-desktop-parity`

Run against the deployed product (`app.landfalls.ai` / `api.landfalls.ai` — never
`dev.landfalls.ai`) with a real account, from a **fresh** Mac state: no `~/Library/Application
Support/ai.landfalls.edge`, no `ai.landfalls.edge` Keychain item, no `/Library/LaunchAgents/
ai.landfalls.edge.plist`. Build: `pnpm nx run edge:build && pnpm nx run edge:package:mac`, install
from the DMG. Nothing below sets an environment variable.

## 0. Phase 0 fixes (before any story)

1. Install from the DMG, open, click **Sign in to your organization** — the browser opens (no
   "Set LANDFALL_WEB_BASE"). Settings → This machine shows "Connected to app.landfalls.ai (bundled)".
2. Attach page: the Buzz tile renders (installed or "not installed"); `/tmp/ai.landfalls.edge.err.log`
   contains no `Cannot find module './buzz-host'`.
3. Switch the system appearance light ⇄ dark: the app follows within a second, palette matches the
   web app side by side.
4. Drag the app to `~/Applications` instead of `/Applications`, relaunch, open the Buzz tile's
   sheet: the agent command shown is the absolute path *inside that copy* of the bundle, not
   `/Applications/…` (the `resolvedAgentCommand` fix, research R9).

## 1. Sign-in (US1)

1. Fresh install → Welcome page. Sign in; complete the org's real sign-in in the browser; return.
   Expect the rail with your org monogram and email within 10 s.
2. Quit (⌘Q) and relaunch — still signed in, no prompt. `launchctl print gui/$(id -u)/ai.landfalls.edge`
   shows the daemon running throughout.
3. With a second organization on the account: sign in → the org picker page appears before any
   org content; choose; switch later from the rail monogram.
4. Sign out. Paste a `/j/<code>` link on Welcome → the incident page opens with the rail in guest
   mode (Attach + Sign in only).
5. Revocation (FR-003): while signed in with Home open, revoke this account's membership from
   the web app as an admin (or shorten the session TTL in a test environment). Within one refresh
   the app returns to Welcome; no organization content remains on screen and nothing hangs.

## 2. The incident page (US2)

1. Home → open an incident from the dashboard list (the Incidents destination arrives with US5).
   Expect header (display id, severity, status, elapsed, Start
   investigation, Share), chat left, canvas right, tabs Canvas / Context / Postmortem / Comms / Status.
2. Open the same incident on the web. Send a message from each side; cast a vote from each; pin a
   widget from each. Each appears on the other side within 5 s.
3. Cut the network (Wi-Fi off). The page stays, header shows `Stale · <age>`; send a message — it
   errors visibly, nothing hangs. Restore the network — the page catches up unaided.
4. ⌘[ → Home. Reopen the incident → same room, no re-hydrate delay. Quit the app; the daemon's
   `status` still reports the room followed (`landfall-edge` mcp-serve or the CLI can confirm).
5. Voice panel: the same simulated voice surface as the web (join, recording start/stop, summary)
   works identically; no microphone prompt appears (the lib has no capture; spec Assumptions).
6. Guest check: sign out, join by a `/j/<code>` link. Chat, votes, claims, comms and the canvas
   work; the governance-settings and admission-policy slots show "Sign in to use this" and the
   admin-admit control is absent; nothing errors (FR-005).

## 3. Native shell (US3)

1. Menu bar shows Landfall Edge / Edit / View / Window / Help. ⌘, opens Settings. ⌘1–⌘7 switch
   destinations; ⌘8 opens Attach; ⌘[ goes back.
2. From another account, open a proposal needing your vote: within 5 s the Dock badge shows `1`
   and a notification names the incident; clicking it opens the Context tab.
3. Walk every page and screenshot it: no paragraph of prose on any page; every explanation is in a
   popover, sheet or tooltip. `pnpm nx test edge -- no-prose` is green.

## 4. Attach (US4)

1. Attach page is a tile grid: icon, name, found/not-found, attached tier. Nothing else on tiles.
2. Click Claude Code: the sheet lists Full / Default / Minimum with tradeoffs visible, "best available
   here" marked but not selected, unavailable tiers disabled with a reason.
3. Attach at Default: tile shows the tier only after the daemon confirms; a declined attach shows
   its reason in the sheet.
4. `pnpm nx test edge -- sc015-first-run` is green.

## 5. Organization pages (US5)

For each of Home, Incidents, Integrations, Grandbo, Architecture, Settings, Your settings: open in
the app and the web as the same user; compare content and controls. As a member (non-admin), the
Settings item is absent from the rail and ⌘6 shows the "managed by admins" text. Incidents pages
with "Load more" identically to the web; never a wall.

## 6. Self-install (US6)

On a clean Mac (no Homebrew, no Node, no `landfall`):
1. Attach Claude Code at Full → succeeds; `ps` shows the adapter running under the app's own
   binary, no `npx`.
2. Minimum tier sheet → **Install the landfall CLI** → progress → the tier becomes available without
   restart; `~/Library/Application Support/ai.landfalls.edge/bin/landfall --help` works;
   `components` (Settings → This machine) shows it present with a version.
3. Cursor absent: its tile says "Not installed — get it from Cursor".
4. Unsigned build: no updater anywhere in the UI or the menus; docs say "download the new DMG".
5. Settings → Remove Landfall Edge… → harness changes reversed (`~/.claude/settings.json` has no
   Landfall hooks), LaunchAgent gone, app state gone; root-owned `.pkg` leftovers reported
   `left-in-place`.

## 7. Buzz (US7)

1. With Buzz Desktop installed: Attach → Buzz tile → Attach (no channel is asked for). Finder
   reveals `landfall.agent.json`, Buzz comes to the front, the sheet shows one sentence.
2. In Buzz: import the file, pick the channel Buzz asks for, Save. Within 10 s the tile shows
   attached; no value was typed. Record here whether Buzz accepted a file with no `pubkey` and
   whether `agent_command_override` survived — this is the live check the prior feature never ran.
3. Detach: the sheet names `buzz agents archive <pubkey>`; Buzz's files are untouched (compare
   `managed-agents.json` mtime).
4. Buzz not installed: the tile says so with where to get it.

## 8. Regression

- Full edge suite: `pnpm exec jest --config apps/edge/jest.config.ts --runInBand` green (except the
  three pre-existing `external/landfall-cli` pin suites if still unpinned).
- `pnpm nx run web:typecheck`, `web:test` green after the `libs/org-ui` extraction; the web app
  renders every moved page unchanged.
- Delete the `ai.landfalls.edge` Keychain item after live sign-in before running the suite.
