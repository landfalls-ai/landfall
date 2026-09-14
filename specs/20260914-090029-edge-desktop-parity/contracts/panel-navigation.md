# Contract: the native shell — destinations, the incident page, menus, sheets, no prose

**Feature**: `specs/20260914-090029-edge-desktop-parity` | research R5–R8, R15

## 1. Destinations (rail order = `⌘1…⌘7`; matches `apps/web/src/shell/AppRail.tsx`)

| # | Destination | Shown when | Content (all from `libs/warroom-ui` / `libs/org-ui`) |
|---|---|---|---|
| 1 | Home | signed in, org chosen | Overview: stats, severity/status breakdowns, SLO, guided-demo prompt |
| 2 | Incidents | signed in, org chosen | keyset-paged list, coverage + maintenance banners, Declare incident |
| 3 | Integrations | signed in, org chosen | catalog / marketplace / vendor-status sections |
| 4 | Grandbo | signed in, org chosen | org memory explorer |
| 5 | Architecture | signed in, org chosen | map + sources; upload gated to admins |
| 6 | Settings | admin only | the web's `SETTINGS_SECTIONS`; non-admins get the same "managed by admins" text |
| 7 | Your settings | `me.available` | profile / assistants / api-keys |
| – | Attach | always (also signed out) | icon grid of harnesses and hosts; per-tile sheet |
| – | Incident | when opened | see §2 |

Rail chrome: org monogram + name (opens the org switcher) at the top; user avatar + name at the
bottom (opens Your settings); a collapse toggle (56px ⇄ 196px, persisted like the web's
`landfall.railExpanded`). Signed out: Welcome page; joined-by-link while signed out: the incident
page with the rail in guest mode (Attach and the sign-in affordance only).

## 2. The incident page

Composition mirrors `apps/web/src/pages/WarRoomPage.tsx`:

```
IncidentPage
 ├ WarRoomHeader (displayId, LIVE/archived, severity, status, category, elapsed, Start investigation,
 │                Share menu, attention badge; slots: StageControl, ResolveControl, CategoryOverrideControl)
 ├ body
 │   ├ RoomPanel (presence strip, crew filter, chat stream, composer)
 │   └ tab === 'canvas' ? CanvasPanel (+ OnCallPanel, PagingActionsPanel, VettingPanel in `extra`)
 │                       : IncidentSubTabs + (ContextView | PostmortemDoc | CommsDoc | StatusDoc)
 └ overlays: VoicePanel, AgentShareDialog, ShareIncidentDialog, ConnectAssistantAction
```

- Tabs: `canvas | context | postmortem | comms | status` (`IncidentSubTabs`, lib). `⌘[` returns to
  the previous destination; the daemon keeps following the room (FR-016).
- `WarRoomRoutes` (`host.ts:97-105`) map to in-app navigation: `org(slug)` → Home,
  `warroom/postmortem/comms/status/context` → the incident page with that tab.
  `handleLinkClick` intercepts these and lets every other link open externally (`shell.openExternal`).
- Offline: `StaleBadge` in the header shows the mirror's age from the envelope (`servedFrom:
  'mirror'`); the composer stays enabled and its sends queue through the lib's normal request
  path (the daemon returns a network error the lib already surfaces).
- Voice: `VoicePanel` mounts as-is. The lib's voice is simulated (`api/voice.ts:12-18`:
  `joinVoice` returns `{ simulated }`; no `getUserMedia`, `MediaRecorder` or WebRTC anywhere in
  `libs/warroom-ui`), so no microphone entitlement or `Info.plist` usage string is added; parity is
  the same panel and controls (senior review F16, spec Assumptions).
- Guest (joined by link, signed out): the governance/admission-policy reads and admin-admit return
  401/403 for the incident session (research R2); the page renders a one-line "Sign in to use
  this" in those slots and everything else works (FR-005).
- Viewer identity: the page takes `humanActorId` from `status.viewer` (transport-seam §5), never
  from a token; nothing in the Edge composition reads `window.location`.

## 3. Application menu (`Menu.setApplicationMenu`, main process)

| Menu | Items |
|---|---|
| Landfall Edge | About, **Settings… ⌘,**, Services, Hide/Hide Others/Show All, **Quit ⌘Q** (panel only; daemon unaffected) |
| Edit | standard `editMenu` role (Undo/Redo/Cut/Copy/Paste/Select All) |
| View | Home ⌘1 … Your settings ⌘7, Attach ⌘8, **Back ⌘[**, Reload (dev only), Toggle Full Screen |
| Window | standard `windowMenu` role |
| Help | Landfall Docs (opens `/edge` on the docs site), Report a problem (opens support mail) |

Menu → renderer via `landfallEdgeNav.onNavigate`; the renderer reports the current page back with
`landfallEdgeNav.report` so items can be enabled/disabled (Settings is disabled for non-admins).

## 4. Attention surface

- `attention` verb polled by the main process every 5 s on its `DaemonRpcClient`.
- Dock badge = `votesWaiting.length + urgentDeliveries` (`app.dock.setBadge`), cleared at zero.
- One `Notification` per new item, titled with the incident's display id and the statement's
  first 80 characters; clicking reveals the panel on that incident's Context tab.
- Never fires for items the responder has already seen (the lib's `seen.ts` marks are read
  through `attention`'s fold).

## 5. Sheets and popovers (the "no prose" rule)

- A page shows **titles, labels, controls, values and status chips** only. Any sentence longer
  than a label lives in an element marked `data-explains="<subject>"` (an attribute introduced by
  this feature) inside a `Modal` sheet, a popover anchored to the element it explains, or a
  tooltip. Content written by people or the room — chat messages, claim statements, timeline rows,
  error strings — lives in slots marked `data-content` and is not chrome; the rule does not apply
  to it.
- Attach tiles: icon, name, found/not-found chip, attached-tier chip. The sheet holds
  `HarnessCard`/`HostCard` (exported from their modules first; both are module-private today)
  with every tier's tradeoffs inline (FR-017/FR-018). This is a deliberate reversal of
  `AttachModePicker.tsx:19-22`'s "not behind a disclosure" rule for the harness *choice* only —
  the tradeoffs of the chosen harness stay unhidden — and that header comment is rewritten in the
  same change (senior review F22).
- Guardrail: the existing `GuardrailIndicator` dot + popover (unconditional dot, full text one click
  away).
- Connection: the existing `ConnectionState` row (`Ready`/`Connected`/`Reconnecting…`); the
  banner branches stay banners — a real problem is not prose.
- Enforced by `no-prose.spec.tsx` (research R15): every page component is server-rendered with
  fixture props; any text node > 140 characters outside `[data-explains]` fails.

## 6. Appearance

- `index.html` drops `data-theme="dark"`; `panel.css` drops `color-scheme: dark` and every private
  token; the renderer inherits `libs/warroom-ui/src/ds/{tokens,base,fonts}.css` and follows
  `prefers-color-scheme`. Verified by a snapshot of computed `--bg`/`--t1` under both schemes.

## 7. Welcome and org picker (unchanged from 2026-09-13, restated)

- Welcome: mark, title, one primary action (sign in), the join-by-link field beneath a divider.
- Org picker: mandatory when signed in with several organizations and none chosen; the same
  `OrgSwitcher` component in page mode.
