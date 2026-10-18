# Pre-merge review: Phase 2 (War room), branch `20261018-ui-overhaul-p2`

Reviewed `git diff acab7b27..12080e75 -- . ':!specs'` (95 files, +4736/-1499) against `spec.md` (US1, US3,
FR-003, FR-011, FR-013 to FR-019, FR-032, FR-033), `plan.md`, `research.md` R3 to R5,
`contracts/routes-and-aliases.md`, `contracts/ui-components.md`, `review/agent-warroom.md` and
`review-phase-1.md`, on 2026-10-18. The worktree HEAD (`77b141b4`) is the same change rebased onto the
Phase 1 squash (`dafaadb9`): `git diff dafaadb9..HEAD -- . ':!specs'` has the identical 95-file stat and
no file differs between `12080e75` and HEAD beyond the base drift, so everything below holds for HEAD.

What was run, all from this worktree:

- `pnpm nx run-many -t typecheck -p web warroom-ui org-ui edge --skip-nx-cache`: green.
- `pnpm nx run-many -t test -p warroom-ui org-ui web edge --skip-nx-cache`: 95 suites, 1042 tests, green.
- `pnpm nx run edge:build --skip-nx-cache`: green.
- `pnpm nx run-many -t lint -p web warroom-ui org-ui edge --skip-nx-cache`: green (note: `web`'s lint
  target is a placeholder `echo`, `apps/web/project.json:21-25`, and `apps/web/tsconfig.json` includes
  only `src/`, which is why finding 1 reached this branch).
- A live check in Chrome against Vite on :5197 and the local API on :3002 as the harness user: the
  running room "Local Investigation Harness 24" and the idle room "Local Investigation Harness 15"
  at 1440x779, and the same rooms inside same-origin iframes at 390 px, 1024 px, and 1024 px with the
  rail explicitly expanded (the 828 px room body of spec edge case 2 and senior review 17). The
  Comms tab was exercised through an old `?status=1` address. Measurements were taken from the DOM,
  not from screenshots.

Verified and fine (so nobody re-checks them):

- 1440: the header is one 52 px row, `data-density="wide"`, `scrollWidth == clientWidth`, no filled
  button on a running room; the first widget starts at y=108 (14% of 779, SC-004); the state pill
  opens Severity, Stage and Classification as lists, with only the next stage enabled (forward-only,
  R4); the canvas ⋯ in the tab strip holds "Fit more cards on the wall" and "Share arrangement"; the
  header ⋯ holds Share, Share with agent, Connect an assistant; `html.wr-in-room` is set; no console
  errors or Radix warnings.
- `.wr-wall` is now a size container (`container: wall / inline-size`, `warroom.css:1197`) and also the
  scroll container. I checked whether that makes it the containing block for the in-place Radix
  popovers inside cards (the new "About an unread source" InfoTip): a `position: fixed` probe appended
  to the wall lands at viewport (0,0), so current Chrome does not apply layout containment to size
  containers and nothing inside the wall is re-anchored or clipped by it. The `ds/Menu` lists inside
  cards are `position: absolute` as before.
- 1024 with the automatic rail (56 px): two-pane, body 968, canvas 563 (floor 420 holds), chat 405,
  header `full`, no overflow. 1024 with the rail explicitly expanded (196 px): body 828, one-pane,
  switch under the header, header `full` with Resolve and Start visible, no overflow.
- 390: one-pane, the switch is the bottom bar (y 691 to 740, over the hidden `.rail--phone`), no
  horizontal overflow, header `phone` with back, pill and ⋯, the tab strip is `wr-subtabs--slim` with
  no tabs (the committed `screenshots/phase-2/room-390.png` predates this: it shows the four tabs
  duplicated above the switch and a wrapped card menu, see finding 16). The hidden pane is
  `visibility: hidden; pointer-events: none` and exposes 0 reachable controls; Chat shows the composer
  on screen; the Context segment navigates client-side (`context=1`), marks itself and shows the
  ledger; Postmortem at 390 keeps Export to file and Save draft in the slim row and one `h1`.
- The idle room: no time chip and no canvas ⋯ until a live widget exists (FR-016), "No widgets yet.
  Beacon adds them as it works.", "No messages yet.", the try chip only while the stream is empty.
- Guardrails (FR-011, FR-032, constitution V): the Suggestions card prints "Landfall never applies
  fixes. Apply it yourself, then record it here." whenever it renders, including the no-action case
  (`SuggestionsCard.test.tsx` covers both); the Comms Draft view shows the "Not sent" chip, "Approve
  and send" and the no-channel warning (seen live); `draftSentState` reads "Sent" only for a message
  with `status === 'sent'` and exactly this text, so a failed or approved-but-unsent message never
  reads Sent, and an edited draft returns to "Not sent"; the stage list enables one step forward and
  renders nothing on an ended or archived room; a resolved room's pill says the status, never a stage.
- Routes: `?status=1` parses to `comms` on the Sent view in the web app; Edge `destinationFromRoute`
  maps `status` to `comms` plus `view=sent` before the tab validity check; `tabFor('status')` lights
  Comms; `href.status` builds the Comms Sent address in both hosts and both Jest setups; `joinDisplay`
  moved with its exhaustive switch intact; `Button` renders `type="button"`, so Cancel inside the Start
  popover's `<form>` does not submit it; `Menu`'s default trigger content is ⋯, so the header and
  room-bar menus that pass no children are visible; `useInRoomClass` removes the class on unmount and
  `WarRoomPage` is keyed by incident, so the next room re-adds it.

## Findings

### 1. MUST-FIX: `alert-recovery.e2e.ts` no longer parses

`apps/web/test/e2e/alert-recovery.e2e.ts:92`.

The edit added a third `});` after the describe's own closing. `ts.transpileModule` reports
"Declaration or statement expected" twice. Playwright aborts the whole run when a test file fails to
load, so every local e2e walkthrough for this feature (the plan's verification step 3 and the later
phases') fails before a single test runs. CI cannot see it: `apps/web/tsconfig.json` includes only
`src/`, and `web`'s lint target is an `echo`.

Fix: delete line 92.

### 2. SHOULD-FIX: on an old Status link, choosing Draft is lost on reload

`libs/org-ui/src/pages/CommsPage.tsx:302` (`writeQuery({ view: next === 'sent' ? 'sent' : undefined })`)
with `apps/web/src/app/routes.ts:103` (`?status=1` without `view` is Sent) and
`apps/edge/src/panel/ui/App.tsx:539`.

Choosing Draft deletes the `view` parameter instead of writing `view=draft`. On a `?comms=1` address
that is right (no parameter means Draft), but on a `?status=1` address no parameter means Sent.
Reproduced live: open `/?status=1&slug=…&incident=…`, land on Sent, click Draft (the Draft view shows,
chip "Not sent", Approve and send and the no-channel note visible), the address still has no `view`,
reload, Sent again. `routes.test.ts` "an explicit view on an old status link wins, so a choice made on
the page survives a reload" tests an address the page never writes. The same gap means a `?status=1`
link cannot be shared on its Draft view. It also leaves a latent bounce: `useEffect([initialView])`
(`CommsPage.tsx:297`) re-asserts the route's view whenever the host re-renders with a different value;
the web host only avoids it because `writeQuery` is a bare `replaceState` with no re-render.

Fix: always write the view (`writeQuery({ view: next })`), or, better, rewrite the retired address
once on first interaction (`writeQuery({ status: undefined, comms: '1', view: next })`) so the alias
disappears from the bar; update the routes test to assert what the page writes.

### 3. SHOULD-FIX: on a phone, Start investigation and Resolve are on screen zero times

`libs/warroom-ui/src/warroom/WarRoomHeader.tsx:513` (`investigationNode = phone ? null : …`), `:400` (Start
as the first ⋯ item), `:578` (Resolve into the pill popover);
`libs/warroom-ui/src/warroom/CanvasPanel.tsx:285, 809` (`startInEmptyState`, which no host passes:
`apps/web/src/pages/WarRoomPage.tsx:691`, `apps/edge/src/panel/ui/pages/IncidentPage.tsx:449`);
`libs/warroom-ui/src/warroom/roomLayout.ts` `defaultRoomPane(0)` opens an empty room on Chat.

FR-015 and US3 acceptance scenario 5 say Start investigation and Resolve each appear once on the screen;
spec US3 is "one obvious next action". Measured live on the idle room at 390: visible buttons containing
"Start investigation": 0; the header is back, title, pill, ⋯. The action exists only as the first item
behind ⋯, and Resolve only inside the pill's popover. The `startInEmptyState` escape hatch would not help
as wired, because an empty room opens on the Chat pane, not the Canvas. Scenario: a responder paged at
night opens a fresh SEV1 on their phone and sees a title and two unlabelled buttons; the one action the
room wants from them is behind the ⋯ they have no reason to open.

Fix: on `phone` density keep one filled "Start" in the header row (the phone row has about 150 px to
spare once the title name truncates: back 32, pill about 170, ⋯ 32, gaps) and let the title give way
first; or render the primary once in the Chat pane above the composer while the stream is empty (the
pane the room opens on) and once in the Canvas pane's empty state via `startInEmptyState`, never both at
the same time. For Resolve, a `phone` row can carry an outline "Resolve" if Start is absent (running,
concluded), which is the common state when someone resolves.

### 4. SHOULD-FIX: every open room now polls the on-call join states every five seconds

`libs/warroom-ui/src/warroom/RoomBar.tsx:595-597`.

`useQuery(['oncall-join-states'], { refetchInterval: 5000 })` runs for the life of the room, in both hosts,
on every route (measured: 4 requests in 20 s with the room on the Postmortem route), whether or not the
People popover is ever opened. The Status page it replaces polled this only while that tab was open. The
data is visible in exactly one place, the popover. For an incident-scoped guest the endpoint is behind
`@RequirePermission('member', …)` (`apps/core-api/src/oncall/oncall.controller.ts:14`), so for a `/j/`
viewer this is a refused request every five seconds, retried by React Query first (check with a share
link; I could not open one here).

Fix: `enabled: pop === 'people'` and `refetchInterval` only while open (the popover already closes on
dismiss), or derive the join states from the room's own `oncall.*` timeline events and presence, which
the page already streams; skip the query entirely for `readOnly` viewers.

### 5. SHOULD-FIX: the state pill opens an empty dialog on an archived room

`libs/warroom-ui/src/warroom/StatePill.tsx:122-165`.

At `wide` and `full` density `before` is undefined (the timer is in the row), `!archived && severitySlot`
and `!archived && categorySlot` are false, `!text.ended && stageSlot` is false, and the recovered line is
hidden once ended, so `<div class="wr-state-body">` renders with no children. The trigger still carries
`aria-haspopup="dialog"`, so a click or Enter opens a 280 px empty panel named "Incident state". The
harness has archived demo rooms where this is one click away. (A resolved room is fine: Severity and
Classification still show.)

Fix: compute whether the body has content and render the pill as a static `<span>` (same text, no
Popover, no `aria-haspopup`) when it does not; or put the timer and a one-line "Archived on …" inside so
the popover always says something.

### 6. SHOULD-FIX: "times in UTC" became hover-only

`libs/warroom-ui/src/governance/LedgerView.tsx:18-23`.

The ledger's time column now carries "Times are in UTC" as a Radix Tooltip on a non-focusable `<span>`.
Keyboard and touch users have no way to reach it (FR-033), and R12 says a Tooltip never holds unique
information. The row's `aria-label` keeps "UTC" for screen readers only; a sighted keyboard user or a
phone user reads bare clock times with no zone.

Fix: show "UTC" once, visibly, in the ledger's column header or on the first divider line (one word, no
helper budget to speak of), and keep the tooltip as a courtesy; or make the trigger focusable
(`tabIndex={0}`) so focus and tap open it.

### 7. NOTE: SC-005 is not met yet, and the microphone is the reason T042 cannot meet it

An empty room shows 20 visible controls at a 984 px body (back, pill, Resolve, Start, ⋯, people, Beacon,
scope, search, microphone, room ⋯, collapse, +, the composer InfoTip, the message box, send, the try
chip, Context, Postmortem, Comms) and 18 at 390 (the four switch segments replace Resolve, Start,
collapse and the three tabs). The target is 15. "Muted · click to unmute" is on every room because
`useVoice` auto-joins (`libs/warroom-ui/src/warroom/hooks/useVoice.ts:139`, `autoJoin ?? true`, the
2026-09-19 passive-presence directive), so RoomBar's "voice on the bar only while a session exists"
never hides it and the loudest item the review named is still there. Record the measured number in the
PR, and either count the auto-joined microphone as a deliberate exception or show it only after the
person joined by choice (`left.current` already distinguishes an explicit leave; an explicit join flag
would do the same).

### 8. NOTE: "Investigate again" is now offered after a concluded run

`libs/warroom-ui/src/warroom/WarRoomHeader.tsx:485` (`canRetry` includes `concluded`).

The old header offered the retry only after a give-up; a concluded run showed a status and nothing to
press. The ⋯ now offers a second Beacon run (model time, a new `agent.run.started`) one click away
with no confirmation on every finished investigation. If that is intended, say so in the record;
otherwise `canRetry = !archived && investigation === 'gaveup'`.

### 9. NOTE: the classification chip is absent from the header between 828 and 999 px

`libs/warroom-ui/src/warroom/WarRoomHeader.tsx:575` (`density === 'wide' && category !== null`).

Spec 639 FR-009 asks for a visible classification badge wherever severity and status render; at `full`
density the row shows both and the classification lives only in the pill's popover. The design's
rationale (room at 828) is sound; record the deviation against 639 in `research.md` R4 or show a
one-word chip at `full`.

### 10. NOTE: a tap before the events arrive is overwritten

`libs/warroom-ui/src/warroom/hooks/useRoomPane.ts:68, 75`.

`chosen` stays false until `loaded`, so a person who taps Canvas or Chat in the first second of a slow
room is moved again by `defaultRoomPane(widgetCount)` when the events land. Rare, but it is exactly the
moment someone is tapping. Fix: let `RoomPaneSwitch` set a "chosen by the person" flag in the store that
the second effect respects.

### 11. NOTE: "Hide the investigator filter" is unreachable

`libs/warroom-ui/src/warroom/RoomBar.tsx:266` with `libs/warroom-ui/src/warroom/CrewFilter.tsx:107`.

Opening the room ⋯ is an outside `mousedown` for the filter's `useDismiss`, which collapses it before
the menu renders, so the item always reads "Filter by investigator". Harmless; drop the branch or
anchor the filter popover to the ⋯ trigger.

### 12. NOTE: `isStreamEmpty` doubles the chat fold

`libs/warroom-ui/src/warroom/RoomPanel.tsx:307`, `libs/warroom-ui/src/warroom/ChatStream.tsx:118`.

For one boolean the panel re-runs `filterChatEvents`, `projectRuns`, `foldedRunSeqs` and
`deriveWidgetBuild` on every events change, the same work `ChatStream` does a few lines later. In a
room with thousands of events that is a second linear pass per arriving event. Have `ChatStream`
report emptiness through a callback (it already computes `chatEvents.every(isDeclarationRow) &&
!hasWidgetLine`), or memoise the fold once and share it.

### 13. NOTE: Phase 1 finding 2 now has a daily path

On a phone, `ResolveControl`'s confirm (`.wr-resolve-pop`) renders inside the pill's Radix Popover
(`WarRoomHeader.tsx:578` via `before`). Esc in the confirm dismisses the pill first (Radix listens at
the document in capture). The Phase 1 fix (`onEscapeKeyDown` yielding to `data-ds-layer`) must mark
`ResolveControl`'s popover as a layer, or the phone's Resolve confirm loses to Esc.

### 14. NOTE: the MCP app canvas still embeds the pre-Phase-2 card

`libs/warroom-ui/src/mcp-app/entry.tsx:125` renders `WidgetCard` with no `menu` and no `onAskBeacon`, so
T040's removal of "Ask Beacon why" from failed cards costs it nothing. But
`apps/core-api/src/mcp-gateway/mcp-app-canvas.generated.ts` (last regenerated 2026-10-09) bundles its
own copy of `WidgetCard` and `widgets.css`; the `--wg-flex` basis, the flagged and stale tags and
"Source not read" reach the connector's `ui://landfall/canvas.html` only when it is regenerated. Decide
whether this phase regenerates it or the follow-up does, and say which.

### 15. NOTE: the Draft view no longer shows the outbound ledger

`libs/org-ui/src/pages/CommsPage.tsx:344-360`.

A failed send is visible on the Draft view only through the transient `result` line; after that it is
listed under Sent > "Not sent". Consistent with FR-018, worth one line in the record so nobody files
"the failed send disappeared".

### 16. NOTE: the committed 390 screenshot does not show the shipped build

`specs/20261018-ui-overhaul/screenshots/phase-2/room-390.png` shows the four tabs above the canvas and
the pane switch below it, and the Remediation card's ⋯ wrapped under its title. The live build at 390
renders `wr-subtabs--slim` with no tabs and keeps the ⋯ on the title line (`.wg-title { flex: 1 1 4ch }`).
Retake both screenshots with the audit script so the PR evidence matches the code.

## Verdict

**Merge after fixes.** The room does what Phase 2 set out to do: one-row header with a single state
control, one pane at a time below 880 px of room width with the composer on screen, the canvas floor
kept at 1024, no toolbar until a live widget exists, Status folded into Comms with the approval gate as
a visible state, the suggest-only line kept, stages forward-only, resolved rooms offering no stage.
Typecheck, 1042 unit tests, lint and the Edge build are green, and the Edge panel shares every change
through the same components and tests. One MUST-FIX is a one-line deletion that otherwise breaks every
local Playwright run (1). Of the SHOULD-FIX items, 3 is the one that touches the spec's own acceptance
scenario (Start and Resolve nowhere on a phone screen) and should land in this PR; 2, 4, 5 and 6 are each
a few lines and are cheapest now, before Phases 3 to 5 build on the pill, the Comms views and the room
bar. The NOTE items are for the record, the PR body and the Phase 3 task list.

## Disposition (2026-10-18, commit `fix(warroom): phase 2 review fixes`)

Fixed in this phase:

- **1 MUST-FIX, fixed**: the stray `});` is gone from `apps/web/test/e2e/alert-recovery.e2e.ts`; it and the four other e2e files this branch touched transpile with no diagnostics (`ts.transpileModule`).
- **2, fixed**: `libs/org-ui/src/pages/CommsPage.tsx` `commsViewPatch` always writes the view, and rewrites a `?status=1` address to `comms=1` the first time a view is chosen; the Edge host honours an explicit `view` in `apps/edge/src/panel/ui/App.tsx`. Tests: `CommsPage.test.tsx` (the patch) and `routes.test.ts` (choose Draft on an old Status link, reload, still Draft).
- **3, fixed**: `WarRoomHeader.tsx` keeps one visible action in the phone row, a short "Start" (accessible name "Start investigation") while the room is idle, else Resolve (Resolve is the top of the pill popover only while Start holds the row, so each appears once). Start left the phone menu. `startInEmptyState` stays unused: the header button is the single Start. Tests: `WarRoomHeader.test.tsx`. Idle-room Resolve on a phone is still one tap away (the pill), by design: both buttons plus the pill do not fit 360 px. Follow-up after measuring the audit at 360 and 390: the first cut left the title one letter wide (390) and pushed ⋯ off the edge (360). The phone pill is now compact (`StatePill` `compact`: a severity dot and "SEV3"; "proposed" and the stage live in its accessible name and the first line of its popover; an ended room still says Resolved or Archived), the controls never shrink (`flex: 0 0 auto`) and the title takes what is left, and under 380 px (under 420 once ended, when the pill names the status and the button is "Reopen") Start, Resolve and Reopen show an icon with their words kept for assistive tech (`WarRoomHeader` `data-tight`). Measured title widths on the harness rooms, 360 / 390 px: live with Resolve 132 / 131, idle with Start 132 / 146, resolved with Start 81 / 111, resolved with Reopen 80 / 110, archived 122 / 152; no overflow in the audit's room, room-context and room-comms at 360, 390, 1024, 1440.
- **4, fixed**: `RoomBar.tsx` `joinStatesPolling` reads and polls the join states only while the People popover is open, never for a read-only or guest viewer.
- **5, fixed**: `StatePill.tsx` renders a static label (no caret, no `aria-haspopup`) when `statePillHasBody` says the popover would be empty.
- **6, fixed**: `governance/LedgerView.tsx` shows "Time (UTC)" as a visible header over the ledger and the tooltip is gone (`UTC_TIP` removed).
- **Integration note (`canvasCount`), fixed**: `CanvasPanel` already passed it on the canvas view; `WarRoomPage.tsx` (web) and `IncidentPage.tsx` (Edge) now pass the same widget count where they mount `IncidentSubTabs` for Context, Postmortem and Comms, so the Canvas badge no longer vanishes on those views.

Notes, no code change:

- **7, recorded**: SC-005 measured 20 visible controls on an empty room at 984 px and 18 at 390 against a target of 15. The microphone stays because voice auto-joins by the 2026-09-19 passive-presence directive; revisit with an explicit-join flag in Phase 5's audit. State the measured numbers in the PR.
- **8, recorded**: "Investigate again" after a concluded run is intended (a second run is a deliberate one-click choice from the menu); the word of the item says what it does.
- **9, recorded**: no classification chip at `full` density (828 to 999 px) is a deliberate deviation from spec 639 FR-009 (the room is 828 px beside an expanded rail); the pill's popover carries it. Add the line to `research.md` R4 in the final audit.
- **10, deferred**: a tap in the first second of a slow room is overwritten by the default pane; rare, and the fix needs a store flag in `RoomPaneSwitch`. Phase 3 task list.
- **11, deferred**: "Hide the investigator filter" is unreachable (the menu's outside-press collapses the filter first); harmless, drop the branch or anchor the filter to the trigger in Phase 3.
- **12, deferred**: `isStreamEmpty` repeats the chat fold once per event; measure on a thousand-event room before changing it (Phase 3 task list).
- **13, already handled**: `ResolveControl` marks its confirmation `data-ds-layer` while open (`ResolveControl.tsx:50`), so Esc yields to it inside the pill popover.
- **14, deferred**: `mcp-app-canvas.generated.ts` is regenerated once, at the end of the overhaul (Phase 5), so the connector's `ui://landfall/canvas.html` picks up every card change together.
- **15, recorded**: the Draft view no longer lists failed sends; they are under Sent > "Not sent" (FR-018). Nothing disappeared.
- **16, fixed**: `screenshots/phase-2/` now holds `room-360`, `room-390`, `room-1440`, `room-comms-390` and `room-comms-1440` as WebP, taken with the audit script from the fixed build; the stale PNGs of the same views (`room-390`, `room-1440`, `canvas-room-390`, `canvas-room-1440`, `canvas-room-comms-390`, `canvas-room-comms-1440`) are deleted.
