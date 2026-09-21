# Contract: UI surfaces

## Card face (`WidgetCard`)

```
.wg-card[data-widget-id][data-widget-type]
  .wg-head
    button.wg-handle (⠿, hidden until .wg-card:hover / :focus-within; always in tab order)
    span.wg-title
    button.wg-dot[aria-label="<state> · <detail>"][title=…] > .ds-dot
    MenuButton.wg-menu (⋯, aria-haspopup="menu", aria-expanded)
  .wg-body
  {footer}            (remediation only, unchanged)
  {chrome.grip}       (resize, unchanged)
```

Removed from the face: `.wg-window`, `.wg-pinned`, `SourceBadge`, `.wg-status` text badge,
`.wg-refresh`, `details.wg-versions`, `.wg-provenance`. Their CSS classes stay (the panel reuses
`.wg-version`), so no other consumer breaks.

## Menu (`ds/Menu`)

```
<button aria-haspopup="menu" aria-expanded="false|true" aria-controls=id class="wg-menu">⋯</button>
<ul role="menu" id=id class="ds-menu" aria-label="Widget actions">
  <li role="menuitem" tabindex="-1">Info</li>
  <li role="menuitem">Refresh</li>              (query-backed only)
  <li role="menuitem">Expand</li>
  <li role="menuitem">Pin to canvas | Unpin</li> (edge widgets with a handler)
  <li role="menuitem">Copy link</li>            (when the host can mint a web link)
  <li role="menuitem">Ask Beacon about this widget</li>
  <li role="separator"></li>
  <li role="menuitem">Hide</li>                 (not on protected items)
</ul>
```

Keyboard: Enter/Space/ArrowDown open + focus first; ArrowUp open + focus last; ArrowUp/Down wrap;
Home/End; Escape closes + refocuses trigger; Tab closes; Enter/Space activates; outside pointerdown
closes. Pointer: click toggles. Items are `<li role="menuitem">` with `tabindex="-1"` and roving focus.

## Info panel (`ds/SidePanel` + `warroom/WidgetInfoPanel`)

Docked (≥ 900px): `<aside class="wr-info" role="complementary" aria-label="Widget info: <title>">` as the
right child of `.wr-canvas-split`, width 380px, own vertical scroll. Overlay (< 900px): the same
`WidgetInfoBody` inside `ds/Modal`.

Sections (each a `<section>` with an `<h3>`; omitted when it has nothing to show):

1. **What it shows**: title, type label, catalogue purpose (`WIDGET_CATALOG` entry `purpose`), rationale.
2. **Resource**: `resource` string, `SourceBadge` + source label.
3. **Query**: definition list (source, operation, connection, account, window, group-by, step) +
   `<pre>` of `params` + "Copy as JSON" (copies `detail.query`).
4. **Freshness and trust**: fetched/captured at (absolute + ago), sliding vs fixed, `refresh` state
   word, quarantine line, "Depends on timeline #N" links (each calls `onShowSeq(seq)`, which scrolls
   the chat/timeline to that seq via the existing `flash`/attention path), creator line.
5. **Data**: `<table>` from `flattenWidgetData`, 500-row cap with count, "Download CSV".
6. **Versions**: the former `.wg-versions` list, newest first, each with meta + body.
7. **Build**: moduleId, sha256, executor kind, `pluginCalls` rows (source, operation, fetchedAt,
   partial ⚠), first render at.

Failure states: detail 404/500 → sections 1, 2, 4, 5, 6 render from the VM; 3 and 7 show
"Build details are not available for this widget." Edge widgets never request detail.

## Toolbar addition

`hidden (n)` `MenuButton` after the status line, present only when n > 0; items: one per hidden
widget ("Show · <title>"), separator, "Show all".

## URL

`?widget=<widgetId>` on the war-room route; consumed once on mount, then removed with
`history.replaceState`.

## Store

`composerPrefill`, `prefillComposer(text)` on `useWarroomStore`.
