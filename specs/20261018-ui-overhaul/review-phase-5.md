# Pre-merge review: Phase 5 (knowledge, postmortem and sign-in), branch `20261018-ui-overhaul-p5`

Reviewed `git diff origin/dev...HEAD` (`dafaadb9..700d4b1f`: `0b6c3a58` the phase, `6345fd98` the
Architecture tab title, the toast above the contact banner and the second brain e2e, `700d4b1f`
`escapeThisLayer`; 145 files, 60 of them screenshots) against `spec.md` (US6 and FR-001, FR-008 to
FR-013, FR-019, FR-024, FR-029 to FR-031), `plan.md` (Phase 5 file map), `research.md` (R10, R12,
R14), `contracts/ui-components.md`, `tasks.md` (T072 to T080) and `review-phase-1.md`, on
2026-10-18. Read-only on source; this file is the only thing written.

## What was run, all from this worktree

- `NX_DAEMON=false pnpm nx run-many -t lint typecheck test -p warroom-ui org-ui web edge
  --outputStyle=static`: 12 tasks green (all served from the Nx cache: the author had run them on
  these inputs).
- The same `test` targets again with `--skip-nx-cache`: org-ui 156 suites / 1747 tests, warroom-ui
  73 / 874, web 22 / 283, edge 95 / 1041, all green.
- `NX_DAEMON=false pnpm nx run edge:build`: green (renderer bundle 2.73 MB, built in 1.3 s).
- `cd apps/web && pnpm exec vite build`, then `E2E_PORT=4321 pnpm exec playwright test --config
  apps/web/playwright.config.ts org-memory.e2e`: 17 passed, 5 skipped (the three screenshot suites,
  gated on `SECOND_BRAIN_SCREENS`, `VAULT_SCREENS` and `DOCS_SCREENS`), 8.2 s.
- A live check in Chrome against this worktree's Vite on :5199 and the local API on :3002, as the
  harness user (`local-harness@landfall.local`, org `local-investigation-harness`, an
  administrator). The stored token in `.runs/session.json` had expired on 2026-10-17 and carries
  no refresh token, so a fresh one was minted with `POST /auth/login` using the fixture password
  from `libs/diagnosis-agent/local-harness/bootstrap.ts:21` (a seeded local test account against
  localhost only). The window is 1440 px; 390 and 1024 were measured in same-origin iframes
  (`matchMedia` and `innerWidth` are per frame), and the signed-out pages in an iframe on
  `http://[::1]:5199` (a different origin, so a separate, empty `localStorage`; Vite does not
  answer on 127.0.0.1). The harness organization has no business-process feature (the catalog
  answers 404), no architecture documents and no improvements, so the Business view, the Sources
  table and the Improvements table were read, string-tested and e2e-covered, not driven live.
- The Radix internals the Escape change relies on were read in `node_modules/.pnpm`
  (`@radix-ui/react-dismissable-layer@1.1.19/dist/index.mjs:90-107`): the `keydown` listener is
  on `ownerDocument` with `capture: true`, and only the highest layer calls `onEscapeKeyDown`.
- Two tabs that are not mine appeared in the extension's tab group during the check (one on
  `localhost:5200`, one on `app.landfalls.ai`); another session is using the same Chrome. Neither
  was touched, and nothing here was done on `app.landfalls.ai`.

## Verified and fine (so nobody re-checks them)

**Second brain (`libs/org-ui/src/features/grandbo/*`).** At 1440 the shell title and the one
toolbar row span 78 px (US6 AS1 asks at most 96), with four view links, one field and three
buttons (Filter, Use elsewhere, Add context); `.sb-page` pulls up by 12 px under the bar as the
CSS says. Search still filters title, summary, subject and tags (`GrandboPage.tsx:267-281`,
unchanged). The Filter popover is a labelled dialog with Seedling, Growing and Established, "Show
retired" only in the List (with its count), the button reads the active count, Esc closes it and
focus returns to Filter. Legend is a popover dialog ("Map legend") with the key line, the groups
with counts, how to move and the retired count; Esc closes, focus returns. Clicking a branch
drills (`Second brain › Services`), clicking a thought opens the side panel only then
(`sb-layout--open`, 840 px + 340 px, "The selected thought" with a named close button) and
`?thought=` is written; closing removes the panel. The List is one line a thought (38 px),
grouped by a human heading ("Service: core-api"), opening a row shows the rest of the summary
(`summaryWithoutTitle` drops a first sentence that repeats the title), the "Open wiki page: <title>"
link and the why panel with its lens pill (`BeliefWhyPanel.tsx:181`, so the lens removed from the
row is still reachable). "Use elsewhere" holds Download for Obsidian and Connect; the download item
no-ops while one runs. Add context is offered to an administrator only, as the one primary, and
opens a Drawer whose focus lands on its title and returns to Add context on Esc. On a phone the
default view is the list and `setView` always writes `view=`, so a map chosen on a phone stays.
`incidentNames` lets a group borrow the display id another thought of the same incident carries.
The Edge build bundles all of it.

**Connect dialog and Escape layering (`VaultActions.tsx`, `wiki/Dialog.tsx`, `ds/layers.ts`).**
The dialog opens with focus on "Copy the connector address" (`data-autofocus`), not on the InfoTip,
which would open on focus; the address is the API base plus the organization plus `/mcp`; the
three tabs are a real tablist (`Claude app` selected, `Claude Code` carries the command and its
Copy, `Other` the sentence). With the InfoTip pinned open, a real Escape key closed the tip, left
the dialog open and put focus on the tip's button; a second Escape closed the dialog and returned
focus to the "Use elsewhere" button that opened the menu. That is `escapeThisLayer`: the Radix
layer takes the key at the document in capture, calls `stopPropagation()`, and the hand-rolled
`Dialog`'s React `onKeyDown` (bubble, at the root) never sees it. The other direction is unchanged:
a `.ds-menu` or `[data-ds-layer]` target still makes the Radix layer yield (`preventDefault`, no
stop), so a Menu or SidePanel inside a Drawer still closes first; `layers.test.ts` covers both
branches and the Popover passes the caller's `onEscapeKeyDown` only when the popover itself
closes (the InfoTip's trigger refocus, which the reducer then closes again, as before).

**Toast above the contact banner (`ContactPrompt.tsx`, `second-brain.css:1350-1388`).**
`ContactPrompt` puts `ct-has-banner` on `<html>` and `ContactBanner` publishes `--ct-banner-h`
from a `ResizeObserver` (88 px at 1440, 115 px at 390, removed on unmount), so
`.ct-has-banner .shell .sb-toast` matches. Measured with a DOM-injected `.sb-toast` (the real one
needs a file download, which was not triggered): at 1440 `position: fixed; bottom: 112px;
z-index: 41`, 8 px clear of the banner; at 390 the toast bottom (513) is above the banner top (521),
which is above the phone bar top (644), and the bar itself is `z-index: 40`. Nothing covers the
Steps or Dismiss buttons (`elementFromPoint` returned the toast's own button).

**Wiki (`wiki/*`).** The toolbar carries Find a page (Cmd K), the Links toggle (`aria-pressed`,
`aria-controls` the rail while open) and the InfoTip about the copy; the rail renders only while
Links is on (`wk-cols--links`, three columns at 1024); `.wk-bar` is hidden until there is a Back or
the view is a phone, where the Pages toggle shows; tree titles are one line with the whole title
in a Tooltip; the Ctrl/Cmd K listener is on K, so the Escape change does not touch it. The toolbar
row is rendered outside `.wk` (a size container), so its menus and the toast are not contained.

**Architecture (`features/architecture-map/*`).** One `h1` ("Architecture", `OrgDashboardPage.tsx:103`).
Tabs Graph, List, Sources (Business only when the catalog answers) with the view in `view=`; the
old `tab=grandbo&view=architecture` lands on Graph, and `WikiPageView.tsx:219` and
`LearningReviewSection.tsx:156` now link straight to `href.architecture`; the deleted
`SecondBrainView` member is gone from every caller. Toolbar: Find, Types (five labelled
checkboxes via `Choice`'s `label htmlFor`, plus Assumed-only over the graph), Legend (eight lines),
the InfoTip, and for an administrator one primary: Add (element, relationship when two elements
exist, upload) over Graph and List, "Upload document" over Sources, nothing over Business. The
conflict banner keeps "Keep existing" and "Accept incoming" with the same `resolveConflict`
call, shows three and "Show all 8". Selecting a node at 1440 docks a 400 px aside ("Details") with
type, Confirmed, Corrected, "Seen yesterday", Edit and Delete (admin only, Delete through
`ConfirmAction`'s two steps), the why panel with its own header hidden by `.am-panel` CSS, and a
Sources list ("Added by hand" when none); Escape inside the aside closes it and focus returns to
the SVG node (`focusGraphTarget`); below 1280 the same body is a Drawer. The List is two
DataTables (Name, Type, Status, Last seen; the first column a row button), a row opens the same
panel, Edit shows Title, Summary, Status (Confirmed/Unconfirmed) and External kind only for an
external dependency, and sends the same patch as before (`title, summary, confidence,
externalKind`); Delete sends `{ status: 'deleted' }` to `correctElement` / `correctRelationship`
as the old rows did. Add element and Add relationship are Modals with the same fields, the primary
disabled until the required fields are filled, Esc closes and focus returns to Add. The Upload
modal keeps "redacted for secrets before anything is stored" as a visible Notice, the accepted
formats as an InfoTip, the supersedes warning as a warning Notice, the Domain list and the same
request; its Upload button is `busy` while uploading. `useArchitecturePicture` shares the
`['architecture-picture', slug]` key with `grandbo/ArchitecturePicture.tsx:370` and every map
mutation invalidates the picture and `['architecture-why', slug]`. The docs page
(`apps/docs/.../ArchitectureMap.tsx`) names the new views and status words.

**Business processes (`BusinessProcessesBody.tsx`).** Every old action is still present: Add a
process and the questionnaire (Drawers, admin only), Confirm process, Edit, Confirm link / Remove /
Add link, SLO bind / toggle authoritative / unbind, subscriptions add / remove, all gated by
`isAdmin` as before; "inferred" stays one visible word per row and per link; the health notice
and the findings list are admin-only as before. Bulk "Confirm selected" is new and calls the same
`handlers.confirm` per id. String-tested only (feature off here).

**Resources (`ResourcePage.tsx`).** With `resource=service:core-api`: the chip is the header,
sections Architecture, Incidents and the second brain link, times as "yesterday" with the exact
time in `title` and `dateTime`, labels at 11 px; the `&q=` link into the second brain still seeds
its search. Without a key: an EmptyState, no listing. `widget-resource.e2e.ts` was updated to the
new sentence.

**Postmortem (`PostmortemPage.tsx`).** Export to file, the Draft pill and Save draft are there with
the same mutations and query keys; the counters line and the redaction count stay visible with the
ruleset sentence as an InfoTip; Summary is open with its InfoTip, Record is a native `<details>`
collapsed with "5 timeline entries" and its InfoTip outside the `<summary>` (a click in the bubble
does not fold the group), Governance trail is left out when the record holds nothing for it;
"NOT findings" and the suggest-only ledger wording are kept (`PostmortemPage.test.tsx:567`); the
Learning review and Follow-ups sit in Summary with their InfoTips. No `h1` of its own: the room
header names the incident.

**Sign-in and onboarding (`apps/web`).** `OrgPicker` and `OrgAuthGate` have no remaining importer
in `apps/` or `libs/`; `OnboardingFlow` passes the provider-round-trip notice into the form's one
error line. Live at 390 (signed out): Sign in to Landfall with "Forgot?" on the password label row
and "Create account" as the one footer link; Create your account with the visible 12-character hint
and Sign in plus Privacy notice in the footer; Reset your password with Back to sign in; a reset
link with no token offers "Request a new link" (which opens the request form in place); a verify
link with no token offers Sign in; `/cli-auth` signed out shows the sign-in form; the CLI confirm
screen keeps Connect as the one button with Switch account and Cancel as links and never calls
`cliHandoff` on mount (`CliAuthHandoff.test.tsx:242`). `AcceptInvite` only auto-redirects to a
root-relative path (`landingFromUrl` rejects `//host`, schemes and backslashes). The consent page
keeps the redirect host visible in the warning row, "Unverified app." visible, the acknowledgement
unchecked by default and the safety line visible, with the long forms in InfoTips; the InfoTip
inside the acknowledgement `<label>` is a button, which the label's activation behaviour skips, so
it does not toggle the box. `RedeemSharePage` sends the same member and guest requests.

**Widths (FR-001).** At 390 and 1024, `documentElement.scrollWidth === clientWidth` on the second
brain (map, list, wiki, improvements), Architecture (list, graph), the postmortem and both
Resources states. The only elements past the viewport edge are the mind map and the graph SVGs
inside `.sb-map-scroll` (their own `overflow-x: auto`, allowed for diagrams) and, on the postmortem,
`.wr-queryline` spans inside the room's `.wr-querygroup-body` (its own scroller, not this phase's
code). At 390 the second brain toolbar is the phone row (tabs on their own line; search icon,
Filter and one "More actions" menu), the Architecture Find field is full width and the page opens
on List; at 1024 the toolbar is wide beside the collapsed rail and the Architecture panel is a
Drawer. No new fixed widths: the popovers' `min-width` of 220 to 240 px fit in 390.

## Findings

### 1. SHOULD-FIX: following an old `view=architecture` link leaves the Back button stuck on the Architecture page

`libs/org-ui/src/features/grandbo/GrandboPage.tsx:246-249`, with `libs/org-ui/src/host.ts:71`
(`navigate(href: string): void`), `apps/web/src/app/warroomUiHost.ts:142` and
`apps/web/src/app/navigate.ts:20-27`.

The legacy hop is a `useEffect` that calls `orgHost().navigate(href.architecture(slug))`. The
web host's `navigate` is a `pushState`; `navigate.ts` has a `{ replace: true }` option for exactly
this ("redirect-style hops ... the intermediate URL must not become a Back stop") but the OrgHost
seam has no way to ask for it. So the old address stays in history, and every Back lands on it,
which re-pushes the Architecture page.

Reproduced live: opening `?tab=grandbo&view=architecture` grew `history.length` from 3 to 5 and
landed on `tab=architecture`; `history.back()` twice landed on `tab=architecture` both times with
the length still 5. The person who followed an old bookmark, a wiki page exported before this
change or a vault link cannot leave the Architecture page with Back. The e2e test at
`org-memory.e2e.ts:387-389` polls the URL and is satisfied by a push as much as by a replace, so it
does not guard this.

Fix: add an optional `{ replace?: boolean }` to `OrgHost.navigate` (web: pass it to
`navigate(url, { replace })`; Edge `org-host.ts:77`: ignore it, the panel has no history), call it
with `replace: true` from the legacy effect, and assert in `GrandboPage.test.tsx:194` that the host
received the flag. The interim `EmptyState` with its link stays as the fallback for a host that
cannot navigate.

### 2. SHOULD-FIX: a conflict on an element that is not in the live list is eight rows of "An element"

`libs/org-ui/src/features/architecture-map/ArchitectureMapPage.tsx:279-284` (`conflictLabel`),
with `ArchitectureMapPage.test.tsx:224`.

`conflictLabel` looks the target up in `map.elements` and otherwise prints "An element" (or
"A dependency"). A conflict's target is routinely absent from that list (the conflicting element
was superseded, deleted, or is the incoming one), and the payload carries what is needed:
`existingSnapshot.title`, `incomingSnapshot.title`, `incomingSnapshot.elementKey`
(`api/architectureMap.ts:82-94`). Live, the harness organization's 8 open conflicts all read
"An element" over one identical reason sentence, each with Keep existing and Accept incoming, so
the person is asked eight decisions with nothing to tell them apart. The old page printed the raw
id there, which was no better, but this page chose the label and tests it.

Fix: `elementsById.get(c.targetId)?.title ?? titleOf(c.existingSnapshot) ?? titleOf(c.incomingSnapshot)
?? 'An element'` (title, then `elementKey`), and for a relationship the snapshot's `fromElementId`
/ `toElementId` through the same lookup; keep the no-raw-id rule and extend the test at :224 to
expect the snapshot's title.

### 3. SHOULD-FIX: what "Export to file" does to the room is now said only in a tooltip

`libs/org-ui/src/pages/PostmortemPage.tsx:976-980`, with the deleted footer
(`origin/dev:libs/org-ui/src/pages/PostmortemPage.tsx:1039-1043`) and `PostmortemPage.test.tsx:494`.

Export does not download anything: it shares a copy of the record into the room as an artifact,
visible to everyone there. The old page said so in a visible footer sentence; this page removed
the footer (T077) and kept the sentence only as `<Tooltip content="Share a copy into the room">`
on a button labelled "Export to file". FR-011 keeps "consequences of destructive or sending
actions" visible, and the contract says a Tooltip is "never the only place information lives".
Live: the button reads "Export to file" with no `aria-describedby` and the tooltip closed; the
first word of the consequence appears only after the click ("Shared to room").

Fix: put the consequence in the label ("Share a copy to the room", or "Export to room") and keep
the Tooltip for the longer form, or keep "Export to file" and add one short visible line beside
the actions; update the test at :494, which currently pins the tooltip-only form.

### 4. SHOULD-FIX: the organization's address lives only in a tooltip on the picker

`apps/web/src/onboarding/SelectOrganization.tsx:28-40`, `apps/web/src/styles.css:368-402`, with
`authPages.test.tsx:198-211`.

Each row is the name and a role tag; the slug moved into `<Tooltip content={`Address: ${slug}`}>`.
R12 says Tooltip "never holds unique information", and the slug is unique information here: two
organizations with the same name (a company's `acme` and `acme-staging`, the usual case for a
person with two memberships) are now the same row twice, and a Radix Tooltip does not open on
touch at all. The test at :207 pins the tooltip. Not reproduced live (the harness user belongs to
one organization).

Fix: print the slug as a quiet mono line under the name when two names collide, or always as a
small second line as before but 11 px and muted; keep the role tag and the tooltip.

### 5. SHOULD-FIX: busy primaries in the new Architecture dialogs read as "not available" while they work

`libs/org-ui/src/features/architecture-map/ArchitectureAddDialogs.tsx:58` and `:119`
(`disabled={busy || ...}`), `ArchitectureDetailPanel.tsx:157` (`disabled={busy || !title.trim()}`),
`ArchitectureSourcesView.tsx:196-198` (`disabled={removing}` on Confirm delete),
`BusinessProcessesBody.tsx:624` (`disabled={busy || confirming}` on Confirm selected).

The contract (cross-cutting rules, from Phase 1 finding 3): `disabled` is the dashed outline for
"you cannot do this yet", `busy` keeps the fill and sets `aria-busy` for "this is happening". These
five buttons fold the in-progress flag into `disabled`, so the moment a person presses Add
element, Save, Confirm delete or Confirm selected the primary turns into the dashed ghost. The old
inline forms used `busy={busy}` (`origin/dev ArchitectureMapPage.tsx:133, 384, 456, 549`), the
Upload modal and `ProcessForm` still do. Read, not driven live (no write was made).

Fix: `disabled={!valid} busy={busy}` on each (and `disabled={removing}` becomes `busy={removing}`).

### 6. SHOULD-FIX: a failed bulk confirm is silent

`libs/org-ui/src/features/architecture-map/BusinessProcessesBody.tsx:566-574` and `:624`.

`confirmSelected` awaits `handlers.confirm(id)` in a loop with no catch; it is invoked as
`void confirmSelected()`. If one confirm fails (a 403 after a role change, a 409, a network error),
the loop stops at that id, the rejection is unhandled, `selected` is kept as it was (including the
ids that were confirmed), and nothing on the page says anything, while the single-process
"Confirm process" in the panel has no error either but at least shows the badge change or not.
Not driven live (the feature is off in the harness organization).

Fix: try each id, collect failures, clear the confirmed ids from `selected`, and show one
`Notice tone="danger"` naming how many did not confirm (`humanizeApiError` for the first), as
`ProcessForm` does for its own save.

### 7. NOTE: two signed-out dead ends offer no action

`apps/web/src/pages/ConnectAssistantPage.tsx:230-233` ("That connection request is not valid") and
`apps/web/src/pages/RedeemSharePage.tsx:120-126` ("This link is incomplete"). US6 AS3 ("every dead
end offers an action") is written for sign-in, register and reset, and both of these pages are in
T079's scope. Seen live: text only, no button or link. The redeem page could offer "Sign in" (its
other branch already has `href.signIn(warroomUrl)`), the consent page "Back to Landfall" (`/`).

### 8. NOTE: the Architecture toolbar carries `role="toolbar"` without a roving tabindex

`ArchitectureMapPage.tsx:338`. A toolbar role tells assistive technology that one Tab stop holds a
group navigated with arrow keys; here every control is its own Tab stop and arrows do nothing, which
axe reports. Either drop the role (a plain `div` with the same `aria-label` on nothing is fine) or
add the roving tabindex the ds `Tabs` already has.

### 9. NOTE: exact times live only in `title`

`ResourcePage.tsx:35-41`, `ArchitectureListView.tsx:72-83`, `ArchitectureSourcesView.tsx:131-135`
and `:80-82`, `ArchitectureDetailPanel.tsx:231-235`. "3 days ago" is what T076 asked for and the
`<time dateTime>` keeps the machine value, but `title` is not reachable on touch and screen readers
do not read it reliably. Recorded, not asked to change: if an exact time matters somewhere (a
source's upload time in the detail drawer is the likely one), print it there.

### 10. NOTE: the contract and two file headers still describe the old Escape rule

`contracts/ui-components.md:18-25` names `yieldEscapeToInnerLayer` as what Modal, Drawer and
Popover pass; `Modal.tsx:31` and `Drawer.tsx:30` say the same in their headers; all three now pass
`escapeThisLayer`, which also stops the key so a hand-rolled layer around a Radix one stays open.
`layers.ts` explains it; the contract should, in one sentence: "a ds Radix layer that closes on Esc
stops the key, so a hand-rolled layer around it (the Connect `Dialog`, a SidePanel, the docked
Architecture aside) does not close too; a hand-rolled layer inside it still gets the key first."

### 11. NOTE: `thought=` survives a switch to Wiki or Improvements

`GrandboPage.tsx:251-262`. `setView` clears `page`, `entry` and `incident` but not `thought`, so the
address after Map, select, Wiki reads `view=wiki&thought=<id>`; reloading it opens the wiki (the
thought is ignored). Pre-existing, cosmetic; clear `thought` with the others.

### 12. NOTE: what the live check could not reach

The Sources table, its row menu (Download original, Delete with its confirm Modal) and its detail
Drawer; the Business view (table, panel, bulk confirm); the Improvements table, its row menu and
panel; the Download for Obsidian flow end to end (a real file download, which this review did not
trigger; the toast's CSS was measured with an injected element and the e2e covers the flow with a
stub); Edge rendering of the same pages (the Edge build and its 95 suites are green, the panel
itself was not launched). The string tests and the e2e stubs cover each of these.

## Verdict

**Merge after fixes.** Every action that existed before the restructure is still reachable, sends
the same request and keeps the same administrator gate (second brain, Architecture, business
processes, postmortem, sign-in and its neighbours); nothing was deleted that is still imported;
Edge builds and its suites pass; the Escape change does what the commit says in both directions,
checked with real keys; the toast rides above the banner and the phone bar; no page scrolls
sideways at 390 or 1024; the e2e spec matches the UI and passes. Findings 1 to 6 are each a few
lines: 1 is the one a person will hit from any old link and is cheapest now, before more pages
redirect through the host; 2 turns a decision list back into one; 3 and 4 are the two places this
phase moved information the spec says must stay visible into a hover; 5 and 6 are the contract and
an unhandled rejection in code this phase wrote. The NOTE items are recorded for the task list and
for `ui-components.md`.

## Disposition

Fixed in the commit `fix(knowledge): phase 5 review fixes`, on the rebased branch (after phases 0 to 3).

1. **Fixed.** `OrgHost.navigate(href, options?: { replace?: boolean })` (`libs/org-ui/src/host.ts`); the web host passes it to `navigate(url, options)` (`apps/web/src/app/warroomUiHost.ts`); the Edge host ignores it and says why (`apps/edge/src/panel/ui/org-host.ts`, no history in the panel); the legacy hop is `leaveLegacyArchitectureView` with `{ replace: true }` (`GrandboPage.tsx`). Unit test in `GrandboPage.test.tsx` (the host receives the flag); `org-memory.e2e.ts` now presses Back after the hop and expects the second brain, and was seen to fail with a plain push.
2. **Fixed.** `conflictTargetLabel` (`ArchitectureMapPage.tsx`) reads the live element, then the existing snapshot's title, the incoming snapshot's title, then `elementKey`; a dependency takes its element ids from the live row or the snapshots. No raw id is ever printed; "An element" and "A dependency" remain only when nothing names the target. Tests in `ArchitectureMapPage.test.tsx` (existing title, incoming title, key, ids from snapshot, nothing).
3. **Fixed.** The button reads "Share to room" (then "Sharing…" and "✓ Shared to room"), keeps `busy`, and the tooltip keeps the longer form (`PostmortemPage.tsx`); `PostmortemPage.test.tsx` pins the visible label. The recording script that told the operator to click "Export to file" follows (`demos/recording/TAKE-SCRIPT.md`); the recorded takes' notes in `demos/video-playbook` and `demos/recording/README.md` describe what was on screen then and are left as written.
4. **Fixed.** The picker prints the address under the name, always, in quiet 12 px type, with the role tag at the end of the row; the tooltip is gone because it would only repeat the line (`SelectOrganization.tsx`, `styles.css`). `authPages.test.tsx` covers two organizations of one name.
5. **Fixed.** `disabled={!valid} busy={busy}` on Add element and Add relationship (`ArchitectureAddDialogs.tsx`), Save (`ArchitectureDetailPanel.tsx`); Confirm delete is `busy={removing}` (`ArchitectureSourcesView.tsx`); Confirm selected is `busy={busy || confirming}` (`BusinessProcessesBody.tsx`). Cancel buttons keep `disabled`. Read-only check; these buttons only render their busy state in a browser.
6. **Fixed.** `confirmEach` confirms each id in its own try/catch; the ids that went through leave the selection, the ones that failed stay for a retry, and one `Notice tone="danger"` says "N of M processes could not be confirmed." with the first reason through `humanizeApiError` (`BusinessProcessesBody.tsx`). The pure parts are tested in `BusinessProcessesBody.test.tsx`.
7. **Recorded, not changed.** Both dead ends (`ConnectAssistantPage.tsx`, `RedeemSharePage.tsx`) need a copy and destination decision (Sign in versus Back to Landfall), and neither page was in this fix list. Carry to the task list.
8. **Recorded, not changed.** Dropping `role="toolbar"` or adding a roving tabindex on the Architecture toolbar is a small change but a keyboard-model decision; it was not in this fix list. Carry to the task list.
9. **Fixed.** A new `ExactTimeSr` (`features/shared/ExactTimeSr.tsx`, visually hidden `.ds-table-sr` text inside the same `<time>`, `title` kept for the pointer) is used in `ResourcePage.tsx`, `ArchitectureListView.tsx` (Last seen), `ArchitectureSourcesView.tsx` (the table cell and the detail's fact) and `ArchitectureDetailPanel.tsx` (Seen). Tests: `ExactTimeSr.test.tsx`, and the Resources test now strips the hidden text before checking that no full date is visible.
10. **Fixed.** `contracts/ui-components.md`, the headers of `Modal.tsx` and `Drawer.tsx`, and the header of `layers.ts` describe `escapeThisLayer` (yield to an inner hand-rolled layer, otherwise close and stop the key so a hand-rolled layer around it stays open).
11. **Fixed.** `viewQueryPatch` (`GrandboPage.tsx`) drops `thought` from the address on Wiki and Improvements and writes the open thought back on Map and List; unit-tested in `GrandboPage.test.tsx`.
12. **Not a defect.** Unreachable in the live check; covered by the string tests and the e2e stubs, as the review says. Still worth a look on the deployed app: the Sources table and its Drawer, the Business view and bulk confirm, the Improvements table, a real Obsidian download, and the Edge panel itself.

Also from the operator, outside the numbered findings: the on-call contact banner's "Add contact details" is a ds `LinkButton` (small, primary) instead of the legacy `<a class="button">` with its 1.25rem top margin, so the banner is one compact line (`ContactPrompt.tsx`, `contact.css` aligns the actions; `contact.test.tsx` pins the markup). The click goes through the ds link's own call to the host's `handleLinkClick`, as `guidedDemo.tsx` and `PageHeader.tsx` do; a second explicit `onClick` into the org host would run the Edge handlers twice, because the Edge warroom host does not check `defaultPrevented`.
