# War room review (UX/UI)

Scope: `apps/web/src/pages/WarRoomPage.tsx`, `libs/warroom-ui`, and the Postmortem, Comms and Status pages in `libs/org-ui`. The Edge panel renders the same components (`apps/edge/src/panel/ui/pages/IncidentPage.tsx`), so every change also lands there.

Two corrections to the notes:

- The widths in `notes.md` (canvas about 530, chat about 490 at 1440) are screenshot pixels, scaled 0.82 to 0.93. In CSS pixels the reviewed browser had chat 599 and canvas 644 at 1440, and canvas 228 at 1024. That chat width is saved in localStorage (`landfall.warroom.chatLayout`), not the CSS default. Both cases are computed below.
- `wr-querygroup-body` (468px in 213px) is the chat's "N queries" disclosure, which scrolls on purpose (`warroom.css:1668-1675`). The cut-off widget text comes from `.wg-log { max-height: 180px; overflow-y: auto }` (`widgets/widgets.css:547-550`), which clips the Remediation card mid-line with no scroll cue.

## 1. Diagnosis

### 1.1 Why it does not fit

Column math from the CSS:

- `.wr-root` starts at `left: var(--rail-width, 56px)` (`warroom.css:17-28`). The rail defaults to expanded, 196px (`apps/web/src/shell/railWidth.ts`). `AppRail` is mounted once (`App.tsx:241`) and is not room-aware, so a room never gets the 56px rail.
- Chat: `flex: 2 1 460px; min-width: 380px; max-width: 620px` (`warroom.css:407-417`; 300px below 860px, `:1406-1410`).
- Canvas: `flex: 3 1 640px; min-width: 0` (`warroom.css:1125-1127`). No floor: it takes what the chat leaves.
- Saved width: `RoomPanel.tsx:397` sets `flex: 0 0 Wpx; maxWidth: none`. `clampChatWidth` (`state/chatLayout.ts:25-28`) allows min(760, 70% of `window.innerWidth`) and ignores the rail (`RoomPanel.tsx:362, 372`).

Canvas width in CSS px (container = viewport minus rail):

| Viewport | Rail | Default: chat / canvas | Saved 600 chat: canvas | Saved max chat: canvas |
|---|---|---|---|---|
| 1920 | 196 | 620 / 1104 | 1124 | 964 |
| 1536 | 196 | 556 / 784 | 740 | 580 |
| 1440 | 196 | 518 / 726 | 644 | 484 |
| 1366 | 196 | 488 / 682 | 570 | 410 |
| 1280 | 196 | 453 / 631 | 484 | 324 |
| 1024 | 196 | 380 / 448 | **228** | **112** |
| 1024 | 56 | 405 / 563 | 368 | 252 |

The room fits only at the default split. One drag of the divider is persisted and never re-checked against the rail. Widgets then render 165px wide, one word per line (1024 screenshot).

Height is the second budget. At 1440x900 the first widget starts at y=248 (27%): header 75px (two rows), tab strip 42, toolbar and control row 131. At 1024x768, y=373 (49%). The toolbar sits inside the scrolling wall (`CanvasPanel.tsx:760-763`), so it scrolls away.

The tab strip is inside the canvas column (`CanvasPanel.tsx:735`, `WarRoomPage.tsx:635-649`), so Context, Postmortem, Comms and Status inherit the canvas width. At 228px "Postmortem" is cut.

Phone (`warroom.css:2333-2352`, `:29-34`): chat is `55vh`, canvas `min-height: 40vh`, header about 185px (4 rows), global bar 56px: roughly 125vh in a fixed layer whose `.wr-body` has no overflow rule. By CSS arithmetic the canvas cannot be fully reached (the 390 screenshot shows only chat); verify on a device. A saved width also overrides the 55vh rule inline, and the divider is hidden on phones.

Stage bug ("Converging on a resolved room"): `StageControl` prints the current stage ("Triggered") and then an advance button "→ Converging" (`StageControl.tsx:57-67`). It hides only for archived rooms (`:46`), so a resolved room still shows "Triggered" and offers to advance. It reads as "Converging" and is wrong twice.

### 1.2 Why it feels busy

An empty room (Landfall 192, 1440) shows about 30 interactive controls and 12 passive indicators before any content, plus 11 rail items:

- Header: 7 buttons (back, severity, advance stage, Classify, Share, Start investigation, Resolve), 5 passive items (LIVE, status, stage word, "Unclassified", timer).
- Tab strip: 4 links and a truncated sentence. Toolbar: 5 controls and 2 texts on a canvas with nothing to control. Chat bar: 7 controls. Composer: add, send, collapse, a "try:" chip, a 2-line footer.

The same fact appears two or three times: Start (header, canvas, chat sentence), Resolve (header, Status tab), collapse chevron (`RoomBar.tsx:624`, `Composer.tsx:779`), scope (bar chip and chip strip), severity and status (header, Postmortem badges and meta cells, Status tiles), incident title (header plus an H1 on each doc tab). Widget prose is 11px monospace (`widgets.css:551-558`).

## 2. Target layout

1. In a room the app rail is icons only (56px), not persisted, with a click-to-peek overlay. Gain 140px.
2. The split is sized by the room container, never the window: chat 340 to 560 (default 36%), canvas floor 420, saved as a ratio and re-clamped on resize.
3. The divider carries "focus canvas" and "focus chat" buttons (Alt+[ and Alt+]), resets on double-click, and becomes keyboard operable (`tabIndex=0`, arrows move 24px, `aria-valuenow`).
4. Mode follows room container width (`useElementWidth`), not viewport media queries: wide at 880px or more, narrow below.

Wide, 1024 to 1920 (header is always one 48px row; at 1024 chat is about 400, canvas about 560, one widget column):

```
+---+----------------------------------------------------------------+
|   | <- L192 Otel..  [SEV3.open v] 02:39 [Resolve][> Start][...]    |
+---+--------------------------------------+-------------------------+
|ico| Canvas 4  Context  Postmortem  Comms | (a)(b)+ Beacon scope [Q]|
|   | [o Incident window . live v][r] [...]| messages, confidence    |
|   | +----------+ +---------+ +----+      |                         |
|   | | chart    | | table   | |stat|      | Beacon: ...  [supported]|
|   | |          | |         | +----+      | 2 sources               |
|   | +----------+ +---------+             |                         |
|   |               [<<] seam [>>]         | [+] Message the room [^]|
+---+--------------------------------------+-------------------------+
```

Narrow (under 880px: tablets, phones): one pane at a time. The segmented control sits under the header from 720px, and at the bottom on phones, replacing the global bottom bar inside a room (that bar is 440px in a 390 viewport, labels overlap). The composer is sticky in the Chat pane; a pending vote is a dot on Context.

```
+------------------------------------+
| <- L192 Otel..  [SEV3 . open v] [.]|
+------------------------------------+
|  (active pane: Chat)               |
|  Beacon: finding ... [supported]   |
|  you: ...                          |
|                                    |
| [+] Message the room         [^]   |
+------------------------------------+
| [Chat] Canvas  Context  More v     |
+------------------------------------+
```

"More" holds Postmortem and Comms. Phone header: back, state pill, title, menu; the timer moves into the pill popover. Start investigation shows full width in the Canvas pane's empty state on phones only, so two copies never share a screen.

## 3. Header

Today: two rows at 1440, 12 items (section 1.2).

Proposal, one 48px row: `[back] id · title  [state pill ▾]  timer     [votes chip] [Resolve] [Start investigation] [⋯]`

| Today | Becomes |
|---|---|
| LIVE | Pulsing dot inside the state pill (dot plus word keeps color, shape and text). |
| Severity, status, stage word, advance button | One pill, `SEV3 proposed · Triggered`. While open the word is the stage; once ended it is the status ("resolved"), which also fixes the stage bug. The popover (same `role="menu"` pattern as `SeverityControl`) has Severity (4 levels, proposal marked), Stage (the four stages as a list, not a "next" button) and Classification. |
| "Unclassified" plus Classify | Nothing when null; a chip only while a suggestion is unconfirmed. Classify is a popover section. |
| Share ▾ | "Invite" in the People popover in the chat bar (beside the avatars), and in ⋯ for keyboard users. |
| Votes-needed chip | Stays, conditional. |
| Start investigation | The only filled button. Its optional "what do you suspect?" field opens as a popover, not inline (the first click today inserts an input and reflows the row, `WarRoomHeader.tsx:93-118`). |
| Resolve, Reopen | Resolve stays an outline button while open (closing a false alarm stays one click); Reopen replaces it on an ended room. Confirm text stays. |
| Investigate again | In ⋯ and the empty canvas. |

Result: 5 interactive items plus title and timer, from 12. At most one filled button.

Duplicates: delete the canvas empty-state Start and field (`CanvasPanel.tsx:799-810`) and the chat sentence (`ChatStream.tsx:1305`); delete `ResolveControl` from the Status banner (`StatusPage.tsx:174-185`); hide stage on ended rooms (`StageControl.tsx:46`).

## 4. Canvas

- Render the toolbar only when a query-backed widget exists (`liveCount > 0`).
- Collapse its 5 controls and 2 texts into one chip in the tab strip's trailing slot, `◷ Incident window · live 15s ▾`, plus a ↻ icon (tooltip "Refresh now, updated 12s ago"). The popover holds presets, custom range, Live and interval, and the status line. It sits outside the scrolling wall, so it stays reachable.
- Compact, Share arrangement and "hidden (n)" go into one ⋯ menu (`ds/Menu.tsx`). The "shared a new arrangement, Use it, Keep mine" bar stays as a slim strip because it asks for a decision (`CanvasPanel.tsx:606-612`).
- Delete the byline (`CanvasPanel.tsx:52-57`); show the count as a tab badge, "Canvas 4", as Context does. Target: first widget at y of about 110 at 1440x900.

Cards:

- Prose (finding, remediation, hypothesis, status lines) in the UI font at 12.5px/1.45; mono only for data. Replace the `.wg-log` cap with `min(40vh, 320px)` and a bottom fade while scrollable.
- Trust states hidden in a tooltip: the dot puts "flagged wrong, content may be out of date" and "stale" only in `title` and `aria-label` (`WidgetCard.tsx:86-94`, `status.ts:67,76`). A flagged or stale card needs a visible tag; only live and snapshot may stay dot-only.
- Error cards ("...A person in the room can add it.. That is not the same as no activity.", note the double period, plus two buttons): show "Source not read", the reason, and one button, "Try again" ("Ask Beacon" is in the card menu). An expected reason ("not part of this investigation") becomes a quiet "Not in scope, add" row; several unreadable cards fold into one strip.
- Hide "Blast radius: n/a ... Undo: n/a" and "nothing evidence-backed" for `no-action` suggestions (`SuggestionsCard.tsx:60,96-98`). The Remediation widget and the Suggestions card print the same no-action text twice. The suggest-only line stays whenever a suggestion exists.
- The Investigation status card duplicates the Beacon chip, but it is in `NEVER_HIDDEN` on purpose (`canvasHidden.ts`): a product call.

Container queries: set `container-type: inline-size` on `.wr-wall`. `WidgetCard.tsx:280` writes the flex basis inline, which blocks CSS, so write `--wg-flex` and use `.wg-card { flex: var(--wg-flex) }` (removes the `!important` block at `warroom.css:2385-2395`). By wall inner width (canvas minus 48):

| Wall width | Columns | stat | table, logView, timeline, codeFinding | chart, geo, events, graph |
|---|---|---|---|---|
| to 440 | 1 | 100% | 100% | 100%, compact, no resize grip |
| 441 to 760 | 2 | 50% | 50% | 100% |
| 761 to 1100 | 3 | 33% | 50% | 100% |
| over 1100 | 4 | 25% | 33% | 50% |

Also `min-width: 0` and `overflow-wrap: anywhere` on bodies (the notes measure the wall at 733px in a 644px column), and show the drag handle always on touch (`opacity: 0` until hover, `widgets.css:36-45`).

## 5. Chat column

- Room bar (`RoomBar.tsx:487-627`): 7 controls in 42px. Keep people (with Invite), Beacon and search. Fold Filter and voice into one ⋯; show voice only while a session exists (the red muted microphone is the loudest item).
- Scope appears twice: the bar chip ("scope 12") and the removable chips above the composer. Keep the chip and its popover; show a count badge on "+".
- Composer: remove the second collapse chevron, the "try:" chip and the footer sentence (`Composer.tsx:779-799`, about 55px). Placeholder "Message the room, @ to mention" (today's 56 characters wrap at 390px). The Beacon sentence is a one-time tip, then a "?" InfoTip beside "+".
- Density (from screenshots, not a source read): Beacon paragraphs carry two chips each; keep the confidence chip, fold sources into "2 sources"; consecutive messages by one author share a header.

## 6. Tabs

Strip: remove every helper sentence (`COMMS_NOTE`, `STATUS_NOTE`, `POSTMORTEM_NOTE`, `canvasByline`; `subtabs.css:37-47` truncates them). It carries tabs, count badges and the tab's actions only.

- Remove the duplicated H1 and badge rows (`PostmortemPage.tsx:415-420`, `CommsPage.tsx:255-259`, Status banner title) and the centered footers (`doc-footer-note`). Postmortem's Severity and Status meta cells go; keep Participants, Suggested fixes, Widgets built as one counters line.
- Context: the counts line repeats the filter chips (`ContextHeader.tsx:38-43`). Drop it, move "times in UTC" to a column tooltip, "No agents joined" into the People popover, and "Governance settings" to Settings > Governance.

Must stay visible: Comms "No channel connected, so this is recorded in the room and not delivered." (`CommsPage.tsx:45`), the "Goes to #incidents once you approve it." line, the "Approve and send" label, and a "Not sent" chip on the draft card that becomes "Sent" (this turns the sentence about approval into a state, so the gate stays explicit). Also: Resolve confirm text, the suggest-only line, gate off and report-only notices (`governance/status.ts:16-17`), the "Autonomous mode is on" banner, "NOT findings" on not-admitted claims (`PostmortemPage.tsx:838`), the redaction count (`:430`), and "Leading hypothesis [dash] unsupported".

Status: merge into Comms, not Postmortem or the header. The header already holds severity, status and timer; its "Updates" list is Comms' "Outbound messages"; its live feed is the chat; its tiles repeat the header. The one unique item, on-call join state, belongs in the People popover (where you decide whom to page). Comms gets two views, Draft and Sent. Tabs go 5 to 4. Postmortem is the wrong home: about 15 sections, already too long. Group it as Summary (open: summary, root cause, established findings, learning review, follow-ups), Record (collapsed: timeline, participants, lines of investigation, ruled out) and Governance trail (collapsed: decisions, wrong context, not admitted, shared context, pinned).

## 7. Text inventory

`[dash]` = an em dash in the source. InfoTip = toggletip button (`aria-label`, Esc closes, focus returns).

| String | File:line | Decision |
|---|---|---|
| "How long the incident was open", "Mark this incident resolved", "Reopen this incident", "Confirm or change this incident's classification", "...Click to accept or pick the severity." | WarRoomHeader.tsx:452; ResolveControl.tsx:42,51; CategoryOverrideControl.tsx:50; SeverityControl.tsx:88-89 | Remove (label or timer says it); keep `aria-label`s |
| "This incident is about Landfall's own infrastructure, not a customer incident"; "The last run ended without finding a root cause [dash] add context in chat..." | WarRoomHeader.tsx:440,474 | Keep as tooltips, shorter |
| "The clock stops, the room stops presenting itself as live, and participants are notified." | ResolveControl.tsx:60 | Keep visible (consequence) |
| "No classification [dash] no trigger source suggested one..." | CategoryBadge.tsx:43 | Remove with the badge when null |
| "Add a repository, component, source, time window, artifact or past incident..."; "Tell the room, @Beacon to ask, or reshape the canvas..." | Composer.tsx:747,767-769 | Tooltip "Add context"; placeholder "Message the room, @ to mention" |
| `try: "What changed in the last hour?"` | Composer.tsx:795 | Empty-stream suggestion only |
| "Mention @Beacon to ask; a question no one answers gets a reply; past incidents live in the Company second brain, not here." | Composer.tsx:798-799 | One-time tip, then InfoTip: "@Beacon answers when asked or when a question goes unanswered. Past incidents live in the Company second brain." |
| "Press Start investigation to have Beacon look into it here, or tell the room what you see." | ChatStream.tsx:1305 | Remove (third copy) |
| Byline "Built by Beacon, ask in chat to reshape it" and variants | CanvasPanel.tsx:53-56 | Remove; tab badge |
| "Nothing here yet." and "Start the investigation and Beacon adds widgets here as it works."; "The guided demo was skipped or finished. Replay it from Home to watch Beacon investigate." | CanvasPanel.tsx:784,797,793 | One line "No widgets yet. Beacon adds them as it works."; "Demo ended. Replay it from Home." |
| "Fit more cards on the wall" / "Show the wall at full size"; "The window every query-backed widget is read for"; "Re-query every widget now"; "not refreshed yet, 0 live widgets" | CanvasPanel.tsx:632; CanvasToolbar.tsx:112,126,130-131 | Menu labels carry the first; tooltips on chip and ↻; status line inside popover, none at zero |
| "The source could not be read: ... That is not the same as no activity." | WidgetCard.tsx:153 | Card "Source not read" plus reason; the distinction as InfoTip |
| "Landfall does not apply fixes. When one is applied outside Landfall, record what was done here." | SuggestionsCard.tsx:168 | Keep visible when a suggestion exists: "Landfall never applies fixes. Apply it yourself, then record it here." |
| "Drafted from the room's current state . nothing is sent until a person approves it" | CommsPage.tsx:39 | Remove from strip; "Not sent" chip carries the gate |
| "Built from the incident's title, severity, status and the findings the room has admitted. Edit it before you approve it."; footer "The draft follows the room as it changes until you edit it. Nothing is posted anywhere until a person approves it." | CommsPage.tsx:119,281 | One InfoTip on "Status update draft"; footer removed |
| "No channel connected, so this is recorded in the room and not delivered." | CommsPage.tsx:45 | Keep, unchanged |
| "Built from the room's state . updates show once a person approves them"; "since first timeline event", "approved by a person", "from all investigators"; "Every update here was approved by a person..." | StatusPage.tsx:73,218-230,288 | Remove (tab merged) |
| "A draft built from the timeline . edit it before you share it"; "Draft . review before publishing" | PostmortemPage.tsx:356,415 | One "Draft" pill beside Save draft |
| Section subtitles ("admitted to the shared context", "every proposal, who voted...", "lines the room actively disproved...", "who was chasing what...", "rows the room marked worth keeping") | PostmortemPage.tsx:113,577,670,704,1010 | Remove; one InfoTip per group |
| "suggested in the room, applied by people outside Landfall" | PostmortemPage.tsx:186 | Keep: "suggested here, applied outside Landfall" |
| "Generated from the structured incident timeline. This live view is the record of reference; "Export to file" shares a copy..." | PostmortemPage.tsx:1040 | Remove; Export tooltip "Share a copy into the room" |
| "What somebody will do after this incident. Jira only ever tells Landfall how a ticket is going; Landfall never edits it." | FollowUpsSection.tsx:37 | InfoTip |
| "This incident has not been resolved yet. The second brain learns from it once it is."; "times in UTC" | LearningReviewSection.tsx:44; ContextHeader.tsx:42-43 | "Learns once resolved."; column tooltip |
| Autonomous mode explanations; "Governance settings" | AutonomousModeBanner.tsx:40,44,46,120 | Banner "Autonomous mode is on" stays; text as InfoTip; settings link to Settings |

## 8. Prioritized change list

P0 (broken)

1. **Chat width clamp.** Clamp against the room container, floor canvas at 420, store a ratio, ignore the saved width in narrow mode. Files: `state/chatLayout.ts`, `RoomPanel.tsx`, `warroom.css`. S. Done when at 1024 to 1440 with any dragged width the canvas is at least 420px or the room is narrow; at 390 `.wr-room` has no inline flex; `clampChatWidth(px, containerWidth)` is unit tested.
2. **Narrow mode.** Single pane, segmented control, sticky composer, one-row header, no global bottom bar in a room. Files: `WarRoomPage.tsx`, new `RoomPaneSwitch.tsx`, `warroom.css` (replace the 700px block), `shell.css`, `App.tsx`. L. Done when at 390x844 and 768x1024 every pane is reachable, no horizontal scroll, composer visible, header 56px or less.
3. **Stage on ended rooms.** Files: `StageControl.tsx`, `WarRoomHeader.tsx`. S. Done when a resolved room shows neither "Triggered" nor "→ Converging".

P1

4. **Rail icons in a room**, not persisted, peek overlay. Files: `AppRail.tsx`, `railWidth.ts`, `App.tsx`, `shell.css`. M. Done when the container is 1310px at 1366 and `landfall.railExpanded` is unchanged after leaving.
5. **InfoTip component.** Files: new `ds/InfoTip.tsx`, `ds/ds.css`, `ds/index.ts`; reuse `useDismiss`. M. Done when it is a real button with `aria-expanded`, Esc and outside click close it, focus returns, touch works, and section 7 strings are migrated.
6. **One-row header** with the state popover; Share to People and ⋯. Files: `WarRoomHeader.tsx`, `SeverityControl.tsx`, `StageControl.tsx`, `CategoryOverrideControl.tsx`, `ResolveControl.tsx`, `WarRoomPage.tsx`, `warroom.css`, Edge `IncidentPage.tsx`. L. Done when the header is one 48px row from 1024 to 1920 with at most one filled button and every old action keyboard reachable.
7. **De-duplicate Start and Resolve.** Files: `CanvasPanel.tsx`, `ChatStream.tsx`, `StatusPage.tsx`. S. Done when each appears once per screen.
8. **Canvas toolbar.** Hide when empty, time chip and ↻ in the strip, ⋯ menu, no byline. Files: `CanvasToolbar.tsx`, `CanvasPanel.tsx`, `IncidentSubTabs.tsx`. M. Done when the first widget starts at y of 130 or less at 1440x900.
9. **Tab and document chrome.** Remove notes, H1s, badge rows, footers; "Not sent" chip. Files: `CommsPage.tsx`, `StatusPage.tsx`, `PostmortemPage.tsx`, `DocShell.tsx`, `doc.css`, `subtabs.css`. M. Done when no `doc-footer-note` or in-room `doc-title` remains and a test asserts `NO_CHANNEL_NOTE` still renders.
10. **Composer.** Files: `Composer.tsx`, `RoomPanel.tsx`, `warroom.css`. S. Done when the composer block is 56px or less at rest.
11. **Wall container queries and card density.** `--wg-flex`, section 4 table, `.wg-log` cap and fade, mono for data, flagged and stale tags. Files: `WidgetCard.tsx`, `widgets.css`, `warroom.css`, `registry.ts`. M. Done when at wall widths 360, 520, 760 and 1100 `scrollWidth <= clientWidth` with 1, 2, 3, 4 columns.

P2

12. **Merge Status into Comms**; on-call join state to People; drop the feed. Files: `IncidentSubTabs.tsx` (`IncidentTab`), `apps/web/src/app/routes.ts`, Edge `IncidentPage.tsx`, tests. L. Done when `/?status=1` redirects to Comms and nothing is lost.
13. **Postmortem grouping** and counters line. File: `PostmortemPage.tsx`. M. Done when it opens at under two screens.
14. **Focus control and keyboard divider.** Files: `RoomPanel.tsx`, `state/warroomStore.ts`, `warroom.css`. M. Done when Alt+[ and Alt+] switch focus and arrows move the divider.
15. **Chat density.** Files: `ChatStream.tsx`, `messageRenderers.tsx`, `RoomBar.tsx`. M. Done when 20 messages take at least 30% less height.
16. **Suggestion and error-card noise.** Files: `SuggestionsCard.tsx`, `suggestions.ts`, `WidgetCard.tsx`. S. Done when room 188 shows no "n/a".
17. **Context tab header.** Files: `ContextHeader.tsx`, `ContextView.tsx`. S. Done when counts appear once.

Guardrails for all: popovers keep `role="menu"` or `dialog` with Esc and focus return; the narrow switcher keeps `aria-current`; the divider gains focus and `aria-valuenow`; nothing that gates a decision moves into a tooltip; honor `prefers-reduced-motion`. Re-run the Edge panel check after each change (`apps/edge/test/incident-page.spec.tsx` shares these components).
