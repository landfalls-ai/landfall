# Research: Landfall Edge Desktop Parity

**Feature**: `specs/20260914-090029-edge-desktop-parity` | **Date**: 2026-09-14
**Inputs**: the 2026-09-14 desktop review (four source-verified investigations of `apps/web`,
`apps/edge`, Buzz 0.5.23, and the runtime dependency set), plus direct reads of the seam files
cited below. Every file:line here was opened, not recalled.

Decisions are numbered R1–R15. Each states what was chosen, why, and what was rejected. Where a
decision rests on something not yet verified live, it says so in a **Verify** line — those lines
are the senior design review's checklist and become tasks.

---

## R1: How the shared war-room components get data inside Edge

**Decision**: add one optional field to `WarRoomHost` (`libs/warroom-ui/src/host.ts:47-86`):

```ts
transport?: WarRoomTransport;   // { request(url, init) → Promise<Response>; realtime(opts) → RealtimeConnection }
```

`libs/warroom-ui/src/api/client.ts:86-92` (`request()`) is the single place every `fetchJson`/
`fetchVoid` call reaches the network; it becomes `(warRoomHost().transport?.request ?? fetch)(url, init)`.
`libs/warroom-ui/src/api/warroom.ts:181` (a raw `fetch` for an artifact blob) uses the same
transport. `libs/warroom-ui/src/warroom/hooks/useLiveRoom.ts:49` (`io(...)`) becomes
`transport?.realtime ?? socketIoRealtime` with the identical event surface (`connect`,
`disconnect`, `incident.event`, `presence.updated`, `voice.partial`, `resync`, `incident.subscribe`).
The web host omits `transport` and is byte-for-byte unchanged in behaviour.

Edge's host (`apps/edge/src/panel/ui/main.tsx:39-61`) supplies a transport that routes over the
existing preload bridge (`apps/edge/src/panel/preload.ts:53-84`) to two new daemon verbs (R2, R3).
The renderer's CSP stays `connect-src 'none'` (`apps/edge/src/panel/ui/index.html:30-33`),
`getAccessToken` stays `() => null`, and no verb returns a credential.

**Rationale**: the war room's components (`WarRoomHeader`, `RoomPanel`, `CanvasPanel`,
`VettingPanel`, `OnCallPanel`, `PagingActionsPanel`, `VoicePanel`, `StageControl`,
`ResolveControl`, `IncidentSubTabs`, `ContextView`, the widget renderer) already live in
`libs/warroom-ui` (`src/index.ts:92-110`); `apps/web/src/pages/WarRoomPage.tsx` is a composition
of them. They are unreachable from Edge for exactly three reasons (no base URL, no token, CSP) and
all three are answered by one seam that hands the network to the daemon. Exactly **three call
sites** touch the network outside `client.ts`'s `request()` — verified by grep on 2026-09-14 — so
the seam is small and auditable.

**Alternatives considered**:
- *Give the panel a base URL and a token.* Rejected: violates the credential-free rule enforced at
  `protocol.ts` `FORBIDDEN_VERBS` (`token`, `credential`, `session`), `preload.ts:14-18`, and the
  tests `us6-contract-prohibited.spec.ts`/`panel-surface.spec.ts`; puts a bearer token in a
  renderer that displays untrusted teammate and agent text.
- *Re-implement the room in Edge from the mirror.* Rejected: it is the duplicate `libs/warroom-ui`
  was extracted (T015) to prevent, and chat/canvas/vetting/paging are network-native surfaces the
  mirror does not hold.
- *Embed the web app in a webview with a session cookie.* Rejected: same token-in-renderer
  problem, loses the native shell and the offline mirror, and doubles the realtime client.

**Verify**: that no `libs/warroom-ui` component reads `window.location`/`document.cookie`, and
that `apps/web`'s twenty re-exporting api modules (`apps/web/src/api/index.ts`) still compile when
`transport` is optional.

---

## R2: The `api.request` verb — a guarded proxy, not a wildcard

**Decision**: a new panel-callable verb group `PROXY_VERBS = ['api.request']` in
`apps/edge/src/daemon/ipc/protocol.ts`, added to the preload allow-list and the main-process
allow-list (`apps/edge/src/panel/main.ts:356`). Params: `{ method, path, body?, headers? }` where
`path` is **origin-less** (`/o/:slug/…`, `/me/…`, `/auth/…`); the daemon prepends its own
`apiBase` (`resolveApiBase()`, `main.ts:698`). The daemon keeps an explicit allow-list of
`(method, path-pattern)` pairs generated from the lib's api modules (`contracts/transport-seam.md`
§3) and refuses anything else with `rejected-locally`. Token selection is by path: incident-scoped
paths use the followed room's incident session; everything else uses `orgAccessToken`
(`main.ts:318-326`); a 401 triggers the daemon's existing refresh (`recoverOrgSession`/
`CliRefreshService` path) once, then surfaces. Response envelope: `{ status, ok, body, servedFrom:
'network'|'mirror', freshnessMs? }`. Body size cap 8 MiB; `GET` results are never cached in the
panel beyond react-query's own cache.

**A6 preservation for the incident**: when the daemon is following an incident, `GET
/o/:slug/incidents/:id/events` and the frame read are answered **from the mirror** (`servedFrom:
'mirror'`, with `freshnessMs`), so the incident page keeps working offline exactly as the current
mirror-backed summary does. Organization-level reads (`/o/:slug/incidents` list, integrations,
memory, settings) are network reads, as they are on the web; offline they fail into the lib's
existing stale/empty handling with the age shown.

**Rationale**: Principle II default-deny at the boundary the renderer can reach; the endpoint set
is finite and already enumerated in `libs/warroom-ui/src/api/*.ts`. Path-only params mean a
compromised renderer cannot aim the daemon at another origin.

**Alternatives**: a per-endpoint verb for every API call (rejected: ~60 verbs, each a hand-written
copy of a lib function); a wildcard proxy (rejected: Principle II).

**Verify**: which core-api routes accept the org session vs the incident session (the review must
check `SessionAuthGuard` audiences for each pattern in the allow-list).

---

## R3: Realtime without a second socket

**Decision**: a long-poll **read** verb `room.events { incidentId, sinceSeq, timeoutMs ≤ 25000 }`
that resolves with `{ events[], presenceChanged, voicePartials[], asOfSeq }` as soon as the mirror
receives anything after `sinceSeq`, or with an empty page at timeout. The Edge transport's
`realtime()` implementation loops on it and emits the same events `useLiveRoom` expects. The
daemon's `LiveRoom` (`apps/edge/src/daemon/control-plane/live-room.ts:195-260`) already receives
every `incident.event`, `presence.updated`, `incident.delivery` and writes the mirror; it only
needs to notify waiters.

**Rationale**: keeps `read-verbs.ts:4-13` ("nothing in this file may await a network call")
literally true — the wait is on the mirror, not the network; requires no change to the IPC
framing (request/response over the Unix socket, `ipc/server.ts`); no second Socket.IO client
(`App.tsx:96-104`'s rule).

**Alternatives**: server-initiated push over the Unix socket (rejected: protocol and test surface
change for the same result); a second Socket.IO connection from the panel (rejected: CSP and the
duplicate-client rule).

**Verify**: `voice.partial` and `incident.delivery` are currently consumed daemon-side; confirm
they are stored (or can be buffered) so the long-poll can carry them.

---

## R4: Organization pages — extract, never copy

**Decision**: a new library `libs/org-ui` holding the organization-level pages and their API
modules moved out of `apps/web`: Overview (`OrgDashboardPage` stats/SLO), Incidents list
(`IncidentRow`, keyset paging, `CoverageBanner`, `MaintenanceWindowBanner`), `IntegrationsTabs` +
panels, `GrandboPage`, `ArchitectureMapPage`, the Settings sections (`SETTINGS_SECTIONS`,
`OrgDashboardPage.tsx:124-153`), `YourSettingsPage`, and the three incident documents
(`DocShell`, `PostmortemPage`, `CommsPage`, `StatusPage`). Their api modules (`integrations`,
`marketplace`, `vendorStatus`, `architectureMap`, `org-memory`, `metrics`, `slo`, `audit`,
`workflows`, `maintenance-windows`, `guestJoin`, `apiKeys`, `comms`, `selfMonitoring`,
`tenant-idp`, `scim`, `sso`, `organizations`, `demo`) move with them and are re-exported from
`apps/web/src/api/index.ts` unchanged. The session half (`client.ts` token store, `auth`,
`onboarding`, `invitations`, `billing`) stays web-only. `libs/org-ui` depends on
`libs/warroom-ui`'s host seam for transport and on a small `OrgHost` (`href` for the rail's
destinations, `useMyRole`).

**Rationale**: FR-023 (no page in two implementations), Principle VI (shared code in monorepo
libs), and the operator's decision that parity includes admin pages. `apps/web` re-exporting is
the pattern `client.ts` already established (`client.ts:20-24`).

**Alternatives**: copy pages into Edge (rejected by FR-023); "open in browser" from the rail
(rejected by the operator's scope decision); one giant lib (rejected: `libs/warroom-ui` is
incident-scoped by design — `host.ts:88-96` narrows `href` on purpose).

**Verify**: `useMyRole` and `useOrgName` (`apps/web/src/shell/AppRail.tsx`) depend on the
`['me']` query and `apps/web`'s `me.ts`; confirm `libs/warroom-ui/src/api/me.ts` carries enough.

---

## R5: Native shell

**Decision**:
- `Menu.setApplicationMenu` with the standard roles (`appMenu` with Settings… `CmdOrCtrl+,`,
  `editMenu`, `viewMenu`, `windowMenu`, `help`), plus `⌘1–⌘7` for Home / Incidents / Integrations /
  Grandbo / Architecture / Settings / Your settings, sent to the renderer as a navigation message
  over a new narrow preload channel `landfallEdgeNav` (`navigate(destination)`, and a `page`
  callback so the main process can enable/disable items).
- Theme: remove `data-theme="dark"` from `index.html:17` and `:root { color-scheme: dark }` from
  `panel.css:20-22`; the renderer follows `prefers-color-scheme` exactly as the web does
  (`tokens.css:101`). No `nativeTheme` plumbing needed.
- Attention: a new read verb `attention` (votes waiting for this responder, undelivered urgent
  deliveries) folded daemon-side from the mirror using the same `projectProposals`/
  `requiredForMajority` fold `App.tsx:212-220` uses today. The panel's main process polls it on
  its existing `DaemonRpcClient` and sets `app.dock.setBadge()` and posts a `Notification`
  (Electron main) naming the incident; clicking the notification reveals the panel on that
  incident.
- Window: unchanged (regular, activating, 1160×800, `panel/main.ts:48-49,181-209`).

**Rationale**: these are Electron primitives, no library; the only new surface is a one-method
navigation channel, kept as narrow as the settings bridge (`preload.ts:96-110`).

**Alternatives**: a global shortcut framework (rejected: menus are the macOS-native carrier for
shortcuts and are discoverable); computing attention in the renderer (rejected: the renderer
would need the whole timeline on every page; the daemon already holds it).

---

## R6: Palette and type — adopt the shared tokens, delete the private ones

**Decision**: `apps/edge/src/panel/ui/panel.css` is rewritten against
`libs/warroom-ui/src/ds/tokens.css` (`--bg --sf --sf2 --wl --hair --bd --t1 --t2 --t3 --ac
--on-ac --rd --am --gn`, fonts `--font-body --font-display --mono`) and keeps only layout rules.
The nine undefined tokens it uses today (`--accent --border --bg-raised --fg --fg-muted --danger
--warning --font-sans --font-mono`) are removed along with their hardcoded fallbacks. Components
reuse `Button`, `Card`, `Chip`, `Modal`, `SectionLabel`, `StatusDot`, `Toggle`, `UserIcon` from
`libs/warroom-ui/src/ds`.

**Rationale**: measured on 2026-09-14 — 9 of 10 tokens the panel references do not exist in the
shared system, so the app renders on fallback hex. This is the concrete cause of "does not look
like the web app".

---

## R7: Attach as an icon grid with a per-harness sheet

**Decision**: the Attach page reuses `FirstRun.tsx`'s tile grid (`HarnessTile`, monogram/icon,
found/not-found) for harnesses **and** hosts (Buzz as a tile). Selecting a tile opens a `Modal`
sheet containing the existing `HarnessCard` (or `HostCard`) unchanged — every tier, tradeoffs
inline, recommended marked not preselected, unavailable disabled with reason (`AttachModePicker.tsx:
10-29` rules). The Minimum-tier CLI paragraphs and the host paste instructions move inside the
sheet; the tile carries none of them.

**Rationale**: FR-033 says tradeoffs must be stated, not that eight harnesses' tradeoffs must be
on one page. Choosing a harness is navigation, not a disclosure of a cost; within the chosen
harness nothing is hidden. `sc015-first-run.spec.ts` tests `attach-modes.ts` data and keeps
passing.

**Alternatives**: accordion cards on one page (rejected: still a document); hiding tradeoffs behind
"details" (rejected: FR-033).

---

## R8: The incident as a page

**Decision**: navigation state in `App.tsx` gains `{ page: 'incident', incidentId, tab }`; an
`IncidentPage` composes the lib the way `apps/web/src/pages/WarRoomPage.tsx` does (header slots
for `StageControl`/`ResolveControl`/`CategoryOverrideControl`, `RoomPanel` left, `CanvasPanel` or
the tab's document right, overlays). The lib's `href` builders (`WarRoomRoutes`) map to in-app
navigation via `handleLinkClick`. The `NavRail` shows the incident as the active context with a
Back-to-Home affordance; `⌘[` returns. Joining by `/j/` link and `org.openIncident` both land on
this page. The daemon keeps following the room after the page is left (FR-016).

**Rationale**: mirrors the web exactly ("incident controls live on the incident",
`AppRail.tsx:17-26`); no new components.

---

## R9: The shipped control-plane default

**Decision**: `apps/edge/build/edge-config.json` (`{ apiBase, webBase, updateFeed? }`) shipped via
`electron-builder.yml` `extraResources` and read by the daemon as the **lowest-priority** source:
`options > env > bundled file`. Resolution of the bundle root is from `process.execPath`
(`…/Landfall Edge.app/Contents/MacOS/Landfall Edge` → `…/Contents/Resources/edge-config.json`),
the same derivation `resolvedAgentCommand()` uses, so it works under `ELECTRON_RUN_AS_NODE` where
`process.resourcesPath` may be absent. Values: `https://api.landfalls.ai`, `https://app.landfalls.ai`.
An MDM can override with a managed preference later; this feature ships the file.

**Rationale**: neither plist template sets the variables and subprocesses spawned by the harness
would not inherit them anyway; a file inside the bundle reaches every process shape.

**Verify**: `process.resourcesPath` under `ELECTRON_RUN_AS_NODE=1` — if defined, prefer it.

---

## R10: The Full tier without Node, npx or the network

**Decision**: at build time, install the two pinned adapters
(`@agentclientprotocol/claude-agent-acp@0.70.0`, `@agentclientprotocol/codex-acp@1.7.0`,
`apps/edge/src/daemon/acp/adapters.ts:64-100`) into `apps/edge/build/adapters/node_modules` and
ship that directory via `extraResources`; `spawnAdapter()` (`acp/connect.ts:101-106`) runs them as
`ELECTRON_RUN_AS_NODE=1 <execPath> <adapter bin>` instead of `npx --yes …`. Cursor, Gemini and
Copilot keep their native commands. Until this lands, `fullTier()` in `discover.ts` gains an
`isOnPath('npx')` precondition with a reason.

**Rationale**: FR-024; the plist's claim "no Node runtime needed" becomes true. Installing a
published, pinned package unchanged at build time is not the fork rule A4 forbids; it is
recorded in Complexity Tracking because it widens A4's letter.

**Alternatives**: bundle a Node binary (rejected: Electron already is one); keep npx (rejected:
FR-024).

**Verify**: each adapter's `bin` entry and whether either has native dependencies (notarization
requires every executable in the bundle to be signed).

---

## R11: One-click `landfall` CLI install

**Decision**: the CLI-tier sheet offers **Install the landfall CLI**. The daemon downloads the
GoReleaser release asset for the machine's arch from `landfalls-ai/landfall-cli` releases,
verifies it against the release's `checksums.txt`, extracts to
`~/Library/Application Support/ai.landfalls.edge/bin/landfall` (user-owned, no PATH edit, no
root), and then runs the CLI's own installer (`landfall install --harness <id>`) so the harness
registration the Minimum tier *is* (`{"command":"landfall","args":["serve"]}`) gets written by
the CLI, not by Edge (FR-032 in the Edge spec: Edge neither installs nor removes that tier's
registration). `discover.ts:304`'s `isOnPath('landfall')` widens to also accept the managed path.

**Rationale**: no Homebrew, no brew prompt, no signing conflict (the binary lives outside the
notarized bundle), and the tier stays CLI-owned.

**Verify**: whether `landfall install` writes an absolute command path when the binary is not on
PATH; if not, the CLI needs a follow-up in `landfalls-ai/landfall-cli` (own PR, after this one).

---

## R12: Buzz — one owner action

**Decision**: Edge writes a complete import snapshot
`~/Library/Application Support/ai.landfalls.edge/buzz/landfall.agent.json` using the field set
observed in Buzz 0.5.23's `managed-agents.json` (`contracts/buzz-one-action.md`), with
`agent_command_override` = `resolvedAgentCommand()`, `agent_args` = `["acp"]`, `acp_command`
`buzz-acp`, `mcp_command` empty, `display_name`/`system_prompt` from the persona pack; reveals it
(`open -R`) and activates Buzz (`open -a Buzz`); shows one sentence; verification is the existing
read-only poll (`runsLandfallEdge`). `draftCreate()` is retired: it cannot succeed without
`BUZZ_PRIVATE_KEY` and `BUZZ_AUTH_TAG`. FR-012's custody rule is unchanged; the stale "the file
holds private keys" comment is corrected (keys are in the Keychain on 0.5.23). A request for a
`--command` flag on `draft-create` is filed with Block in parallel.

**Rationale**: the operator's decision; verified on the real CLI that no headless route exists.

**Verify (live, the T041 the Buzz spec never ran)**: that Desktop's snapshot importer accepts a
file with no `pubkey` and mints a Keychain-held identity for it, and that
`agent_command_override` survives import. If import cannot mint identity, the fallback is the
current paste flow with the sheet's copy buttons — recorded, not hidden.

---

## R13: Updates

**Decision**: `electron-updater` with a generic provider pointed at `edge-dl.landfalls.ai`,
enabled **only** when the build is Developer-ID signed (gated by the same secret presence
`release-edge.yml` already branches on); it disables itself under the managed preference the
appcast README describes. Until signing exists the app shows no updater and the docs page says
updates are manual.

**Rationale**: Electron-native, no Sparkle framework to sign separately; honours FR-027.

---

## R14: Removal without administrator rights

**Decision**: Settings gains **Remove Landfall Edge…**, running the existing `uninstall.js` in
user mode: reverse journaled harness changes, remove the per-user LaunchAgent, remove the app's
own state, and report root-owned symlinks (a prior `.pkg` install) as `left-in-place` rather than
failing. Docs and `version-manifest.json` point DMG users here instead of `/usr/local/bin`.

**Verify**: `src/uninstall/index.ts` runs as root today; confirm its receipt-based bill of
materials tolerates the DMG case (no receipt).

---

## R15: "No free text" as a test, not a review

**Decision**: a spec `no-prose.spec.tsx` server-renders every page component with
`react-dom/server` against fixture props and asserts no `<p>`/text node over 140 characters
outside elements marked `data-explains` (popover, sheet, tooltip). SC-004's gate.

**Rationale**: a rule enforced only by review is one a refactor reverses silently — the same
reasoning `attach-modes.ts` and `guardrail-view.ts` record.

---

## Constitution-relevant evaluations (Principle I)

- **Transport/proxy**: no OSS component fits — the seam is 30 lines in the lib and one verb; a
  generic RPC framework would be plumbing for plumbing.
- **Menus, theme, notifications, badge**: Electron primitives.
- **Updater**: `electron-updater` adopted over Sparkle (native framework, separate signing).
- **CLI download verification**: GoReleaser `checksums.txt` (already published) over a custom
  manifest.
