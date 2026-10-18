# Pre-merge review: Phase 1 (Foundations), branch `20261018-ui-overhaul-p1`

Reviewed `git diff e24883aa..acab7b27 -- . ':!pnpm-lock.yaml' ':!specs'` (commits `ddbaae00` shared
components, `acab7b27` responsive shell; 71 files) against `spec.md`, `plan.md`, `research.md` (R1, R2,
R12, R15), `contracts/ui-components.md`, `data-model.md` and `senior-review.md`, on 2026-10-18.

What was run, all from this worktree:

- `pnpm nx affected -t typecheck --base=e24883aa --head=acab7b27`: 52 projects, green.
- `pnpm nx run-many -t test -p web warroom-ui org-ui edge --skip-nx-cache`: 95 suites, 1041 tests, green.
- `pnpm nx run edge:build --skip-nx-cache`: green (the renderer bundles the new Radix packages from
  `libs/warroom-ui`, as R14 says).
- A live check in Chrome against Vite on :5190 and the local API on :3002 with the harness user:
  the org Home and a war room at 1800 px, the same pages inside same-origin iframes at 1016 px and
  382 px (the window would not resize below 1800, so the narrower widths were measured in iframes,
  which have their own viewport for `matchMedia` and `innerWidth`), the account menu, the rail
  tooltips, the phone bar, the More sheet, the Switch organization hand-off, and the rebuilt Modal on
  the Declare incident dialog. The DataTable finding below was reproduced on a static page built
  from the committed `tokens.css`, `ds.css`, `overlays.css` and `components.css` with the exact
  `placeMenu` code.
- The Radix internals the new code relies on were read in `node_modules/.pnpm` (dialog 1.1.23,
  dismissable-layer 1.1.19), not taken from the comments.

Verified and fine (so nobody re-checks them): the Modal on an existing screen gets its name from the
title (`aria-labelledby` -> "Declare an incident"), focuses the first input, closes on Esc and on a
scrim pointer-down, returns focus to the Declare button both ways, and restores `aria-hidden` and the
body's `pointer-events`; Radix 1.1.23 sets `aria-describedby` only when a `Description` is present, so
Modal and Drawer log no dev warning; Radix spreads caller props after its own `aria-labelledby`, so the
`label`-beats-string-title override works; the rail is 196 px at 1800 on a page and in a room, 56 px at
1016 with no labels and `data-state` on every link (Tooltip wired), tooltip "Home" renders at x=56 with
`role="tooltip"`; the phone bar is four items in 382 px with no horizontal overflow, `.shell-main`
padding 136 px with the banner, the banner at `bottom: 64px`; the More sheet is a labelled dialog,
Esc closes it and focus returns to More, Switch organization opens the Modal after the sheet's focus
hand-back; the account menu opens beside the avatar with `rail--raised` and nothing paints over it;
all 15 Modal call sites pass string titles (the two Edge ones included) so no `label` is needed yet;
`IconButton` has one caller (`RoomBar.tsx:624`, migrated); every `Badge tone="warning"` caller is a
caution (stale, degraded, suppressing, working theory, not delivered, autonomous mode), so amber is
right for all of them; `--warn`/`--warndim`/`--warnbd` are defined in all three theme blocks; no
`dangerouslySetInnerHTML`, no token or credential is logged, `signOut` moved verbatim, `learnMore`
opens with `rel="noopener noreferrer"`; `resolveRailExpanded`, `viewportBand` and `isRoomUrl` match
`data-model.md` and the five room kinds in `parseRoute` (`routes.ts:91-99`); every listener added in
`AppRail`, `Tabs` and `DataTable` is removed by its cleanup.

## Findings

### 1. MUST-FIX: a DataTable row menu is painted under the actions cells of the rows below it

`libs/warroom-ui/src/ds/components.css:491-505` and `libs/warroom-ui/src/ds/DataTable.tsx:63-81`.

`.ds-table tbody .ds-col-actions { position: sticky; z-index: 1; background-color: var(--sf) }` makes
every actions cell its own stacking context. `placeMenu` turns the open `.ds-menu` into
`position: fixed` with `z-index: 20`, but that z-index only counts inside the cell of the row that
opened it; the actions cells of the following rows are sibling stacking contexts at the same level
(1), later in tree order, and opaque, so they paint over the menu wherever they overlap. The menu is
right-aligned to the trigger, so the overlap is the whole right strip of the list.

Reproduced on a static page (five rows, row 1's menu opened with the committed `placeMenu`):
`document.elementFromPoint` at the menu's right edge returned `td.ds-col-actions` at the top, middle
and bottom of the list, and the screenshot shows the list cut by a white strip with the rows' "..."
triggers drawn on top of it. Only the last row's menu is whole. The menu items' right third is
unclickable there, and the list looks broken.

Fix: remove `z-index: 1` from the tbody rule (lines 499-502). A sticky cell with `z-index: auto` is
still painted in the positioned layer, above the non-positioned cells that scroll under it, and it
stops being a stacking context, so the fixed list then takes its z-index in `.ds-table-wrap`'s
context (the container is one) and sits above every cell. Keep `z-index: 2` on the thead cell. If a
row's menu can open upward over the sticky header, give the opening row's cell `z-index: 3` while
open (`.ds-table-row:has([aria-expanded='true']) > .ds-col-actions`), or lift the list out of the
table in Phase 2 when a portal root exists. Add a browser check for this to the DataTable task in
Phase 2: the string tests cannot see it.

### 2. SHOULD-FIX: Esc inside a hand-rolled layer nested in a Radix Modal, Drawer or Popover closes the Radix layer first

`libs/warroom-ui/src/ds/Modal.tsx:56`, `Drawer.tsx:44-47`, `Popover.tsx:53-55`, with
`libs/warroom-ui/src/ds/Menu.tsx:112-118`.

Radix listens for Escape on `document` in the capture phase
(`@radix-ui/react-dismissable-layer/dist/index.mjs:105`,
`ownerDocument.addEventListener("keydown", handleKeyDown, { capture: true })`) and only the top-most
Radix layer dismisses. The ds `Menu`, `SidePanel`, `SeverityControl`, `ResolveControl` and the widget
bodies handle Escape in React's bubble phase and the Menu's `e.stopPropagation()` stops nothing that
already ran at the document in capture. So with a Menu open inside a Modal or Drawer, Esc closes the
dialog (and then the Menu, which focuses a trigger that is being unmounted). Senior review 10 assumed
the opposite ("nested inside a Radix Popover they still work because their roots are inside the
dismissable layer"); that holds for outside-click dismissal, not for Esc.

Today's exposure is small: no Modal call site holds a Menu, and the widget Escape handlers reached
through the expand Modal (`CanvasPanel.tsx:491`, `CardActions.tsx:45`; handlers at
`widgets/bodies.tsx:381`, `widgets/viz/TimeSeriesChart.tsx:270`, `widgets/WidgetCard.tsx:294`) call
`preventDefault()` but never `stopPropagation()`, so the old `window` listener closed the Modal on Esc
too; the one visible change is that `WidgetCard.tsx:294` checks `!e.defaultPrevented` and Radix now
prevents first, so Esc inside the expand Modal no longer zooms a zoomed card out before the Modal
closes. Phase 2 puts Menus (DataTable row actions, PageHeader overflow, SettingsLayout's narrow menu)
inside Drawers and the header controls inside the state Popover, where this becomes a daily
annoyance: Esc to close the row menu throws away the form.

Fix: in `Modal`, `Drawer` and `Popover` pass `onEscapeKeyDown={(e) => { if ((e.target as Element | null)?.closest('.ds-menu, [data-ds-layer]')) e.preventDefault(); }}`
(Radix hands over the native event, whose target is the focused `li[role=menuitem]`), and have
`SidePanel` and the three header popovers mark their root with `data-ds-layer` while open. Add a
line to `ui-components.md` under the cross-cutting rules: "Radix dismisses Esc at the document in
capture; a hand-rolled layer inside a Radix layer must be marked so the Radix layer yields."

### 3. SHOULD-FIX: a primary button disabled while busy now reads as "not available"

`libs/warroom-ui/src/ds/ds.css:52-57`, `apps/web/src/styles.css:168-177` and `:208-214`,
`libs/org-ui/src/features/shared/SaveBar.tsx:29`.

`.ds-btn:disabled` now strips the fill and draws a dashed outline. That is right for "cannot do this
yet" (the Declare dialog's primary until a title is typed; checked live, transparent with a dashed
border), but 28 call sites in `libs/org-ui`, `libs/warroom-ui` and `apps/web` set
`disabled={saving|submitting|busy|pending|isPending|loading|sending}` on a primary during the action
(`BeaconSettings`, `MaintenanceWindowsConfig`, `UploadArchitectureDocModal`, `ContactStep`,
`FollowUpsSection`, `KubernetesConnectionView`, `LayersEditor`, `OnCallTab`, and more), and the new
`SaveBar` does the same with its "Saving..." primary. The moment a person presses Save, the filled
button turns into a dashed ghost, which the spec's own rationale defines as "not available". Users
read that as the save having failed or been refused.

Fix: keep the fill for a busy button: `.ds-btn:disabled[aria-busy='true'] { background/border/color
of the variant; opacity: .7; cursor: progress }` (and the same for `button[type='submit']` in
`styles.css`), set `aria-busy` on the busy primaries as `SaveBar` already does (a one-line edit at
each site, or a `busy` prop on `Button` that sets both `disabled` and `aria-busy`), and record the
rule in `ui-components.md`: disabled means unavailable, busy means in progress, and they look
different.

### 4. SHOULD-FIX: the SaveBar sticks under the phone bar

`libs/org-ui/src/features/shared/layout.css:174-177` (`position: sticky; bottom: 0; z-index: 3`),
with `apps/web/src/shell/shell.css` (`.rail--phone`, fixed, 56 px, `z-index: 40`).

On a phone a settings form is taller than the viewport, so while the person scrolls the bar sticks to
the viewport's bottom edge, which is where the fixed phone bar is. The phone bar is at z 40 in the
root context; the SaveBar's z 3 is below it, and the `.shell-main` padding only applies once the form
is scrolled to its end. Save and Discard are hidden behind Home, Incidents, On-call and More for the
whole scroll. `Drawer`'s footer handles this correctly (it is a full-screen sheet above the bar);
`SaveBar` does not. No caller yet; Phase 2's Settings sections will be the first.

Fix: `@media (max-width: 719.98px) { .sb-bar { bottom: var(--phone-bar-h, 56px) } }` in
`layout.css`, and add the phone case to `SaveBar.test.tsx`'s sibling browser check in Phase 2. Better,
have the shell publish `--shell-bottom-inset` (0 on desktop, `--phone-bar-h` on a phone) and let the
SaveBar, the contact banner and `.wr-root` all read it instead of each repeating the bar's height.

### 5. SHOULD-FIX: Tabs in link mode without `onChange` does a full page load

`libs/warroom-ui/src/ds/Tabs.tsx:320-333` and `:272-275`.

Link mode renders plain `<a href>` elements and only calls `preventDefault()` when an `onChange` is
given; without one, a plain left click lets the browser navigate, and the More menu's `onSelect`
calls `window.location.assign(item.href)`. Both are full reloads in an app where every internal link
goes through the host's client-side navigation (`LinkButton` uses `handleLinkClick` from
`libs/warroom-ui/src/navigation.ts:45`; the org pages use the org host's `navigate`). The contract
names URL-driven Settings and Integrations as the link-mode users, so the first Phase 2 caller that
forgets `onChange` ships a tab strip that reloads the SPA, drops the war-room socket and the query
cache, and re-fetches `me` on every tab change. The Edge panel would navigate its webview away.

Fix: in link mode, when no `onChange` is given, route a plain left click through
`handleLinkClick(e, item.href)` and the More menu item through the same navigation (the module is
already imported by `Button.tsx`), so the default is client-side; keep the `onChange` path for callers
that own the URL. Add the case to `Tabs.test.tsx` (string render: the anchor has the handler; pure
helper: `isPlainLeftClick`).

### 6. SHOULD-FIX: a Drawer (and so the More sheet) opens with focus on its close button

`libs/warroom-ui/src/ds/Drawer.tsx:47-57`, `apps/web/src/shell/MoreSheet.tsx:27`.

Radix focuses the first tabbable element in the content, which is the `×` "Close" button rendered
first in the header. Checked live on the phone sheet: `document.activeElement` after opening is
"Close". A screen-reader user who taps More hears "More, dialog, Close, button" and has to move past
it to reach the destinations; a keyboard user's first Enter closes the sheet they just opened. The
same will be true of every form drawer in Phase 2.

Fix: pass `onOpenAutoFocus={(e) => { e.preventDefault(); titleRef.current?.focus(); }}` with
`tabIndex={-1}` on `Dialog.Title` (the dialog's own name is then read once and Tab goes to the first
item), or move the close button after the body in DOM order and position it with CSS `order`. Record
the rule in `ui-components.md` ("a Drawer opens with focus on its title").

### 7. NOTE: the More button sits inside `role="tablist"` and the arrow keys skip it

`libs/warroom-ui/src/ds/Tabs.tsx:365-387`.

In tab mode `{moreMenu}` is rendered inside the `role="tablist"` element, so the list holds a
`button[aria-haspopup=menu]` that is not a tab (an ARIA structure error, flagged by axe), and it is a
second tab stop inside the roving-tabindex group. `nextTabIndex` cycles over `shown.length`, so
ArrowRight from the last visible tab wraps to the first and never reaches More; hidden tabs are
reachable only by Tab then Enter. Fix: render the More menu as a sibling of the tablist inside
`.ds-tabs-list` (flex keeps it on the row), which also makes `aria-owns` unnecessary.

### 8. NOTE: `more` mode paints every tab for the first frames

`libs/warroom-ui/src/ds/Tabs.tsx:238-255`.

`containerWidth` is 0 and `widths` is empty until two effects have run, and during that time
`shown = items`, so a strip that will end up as "3 tabs + More" first paints all nine tabs
overflowing the row, then collapses. Measure in a layout effect, or hide the row
(`visibility: hidden`) until `widths.length === items.length`, so the first visible paint is the
final one.

### 9. NOTE: the InfoTip length warning never fires in the browser

`libs/warroom-ui/src/ds/InfoTip.tsx:106`.

The guard is `typeof process !== 'undefined' && process.env.NODE_ENV !== 'production'`. Vite replaces
`process.env.NODE_ENV` with a literal but does not define `process`, so the first clause is false in
the app and the 40-word warning only runs under Jest. `EmptyState.tsx:20-26` does it right with a
try/catch. Reuse that helper (export it from one place) so the limit is caught while someone writes
the copy, which is the point of the warning.

### 10. NOTE: PageHeader's phone query disagrees with everything else by 0.02 px

`libs/org-ui/src/features/shared/PageHeader.tsx:47` uses `(max-width: 720px)`; `shell.css`,
`warroom.css`, `overlays.css` and `breakpoints.ts` all treat exactly 720 px as a rail, not a phone
(`719.98px`, `width < 720`). At a 720 px viewport the header moves its secondary actions into the
menu while the rail is still a desktop rail. Use `(max-width: 719.98px)` and point the constant at
`BREAKPOINTS.phone` in the comment.

### 11. NOTE: `Chip` warning is still grey while `Badge` warning is amber

`libs/warroom-ui/src/ds/ds.css:146-149` (`.ds-chip--warning` on `--am`) versus
`components.css:10-14`. The Edge panel uses `Chip tone="warning"` for "Not configured", "Stale",
"Waiting"; a page that shows a warning Chip and a warning Badge side by side now says the same word
in two colours. Either move `.ds-chip--warning` to `--warn` in the same commit (every Chip warning
caller is also a caution) or record in `ui-components.md` that Chip stays neutral on purpose.

### 12. NOTE: the boot-time room sniff is looser than `parseRoute`

`apps/web/src/shell/railWidth.ts:89-92` treats any non-empty `warroom|context|postmortem|comms|status`
parameter as a room; `parseRoute` (`routes.ts:85-99`) also needs `slug` and `incident`. A URL with
`?warroom=1` and no incident paints 56 px, then `App` passes `inRoom={false}` and the rail jumps to
196 px. Not a real address anyone types, but if the sniff is kept it should mirror the full
condition (or `parseRoute` should be the thing `main.tsx` calls).

### 13. NOTE: the contract says "bottom sheet", the build is a full-screen sheet

`contracts/ui-components.md` (Shell): "More opens a bottom sheet with the rest and the avatar
items." `MoreSheet.tsx:27` renders `Drawer size="sm"`, which `overlays.css:220-232` makes `inset: 0`
under 720 px: the whole screen, with a title bar and a close button. Checked live: 382 x 836. Either
is defensible; pick one and make the contract and the code agree, because Phase 2's review will read
the contract.

### 14. NOTE: two small things the tests cannot see, for the Phase 2 browser checklist

- `.ds-col-actions .ds-menu-root { opacity: 0 }` (`components.css:510-517`) hides the "..." on fine
  pointers until the row is hovered or has focus within. The open list is inside that element, so it
  is visible only because `Menu` focuses the first item on open; a future change that stops the Menu
  from moving focus would make the open list invisible. Worth a comment next to the rule.
- `useReturnFocus` reads `document.activeElement` during render (`returnFocus.ts:18-21`). It is
  correct today because the opener's click handler has just run; it would read the wrong element if
  a Modal were ever opened from a timer or a socket event with focus elsewhere. The 80 ms hand-off in
  `AppRail.tsx:240-242` is exactly that case and happens to work because the Drawer has focused the
  More button by then (verified live). A comment on the hook saying "opened by the element that has
  focus" would stop the next caller from being surprised.

## Verdict

**Merge after fixes.** The shared components and the shell do what the contract says and the
existing screens that use `Modal`, `Button`, `IconButton`, `Badge` and the rail behave the same or
better, with the focus trap and focus return now real; the Edge panel builds and its suites pass.
One defect must be fixed before merge because the first Phase 2 table would ship it: the DataTable
row menu is painted under the rows below it (1), a two-line CSS change. Findings 2 to 6 are each a
few lines and are cheapest now, before Phase 2 builds on these components; 3 and 4 in particular
change how existing screens read on the day this merges (every "Saving..." primary) or will on the
first phone settings form. The NOTE items are recorded for the Phase 2 task list and for
`ui-components.md`.
