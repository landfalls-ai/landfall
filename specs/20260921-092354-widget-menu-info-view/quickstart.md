# Quickstart: Canvas widget menu and info view

## Run it locally

```
pnpm install && pnpm dev:up && pnpm nx run persistence:db:generate
pnpm nx serve core-api          # or PORT=3002 if the operator's own core-api holds :3001
pnpm nx serve web
```

Open a war room with agent-built widgets. The fastest way to a populated canvas is the local harness
(`specs/119-local-investigation-harness/quickstart.md`):

```
pnpm nx run diagnosis-agent:local-harness -- --scenario=cloudfront-5xx
```

Then, on the canvas:

1. Every card shows title, one dot and ⋯. Hover a card: the ⠿ handle appears.
2. Hover or Tab to the dot: the tooltip reads e.g. `live · updated 12s ago`.
3. Click ⋯ (or focus it and press ArrowDown). Arrow through the items; Escape closes and focus is back on ⋯.
4. Choose **Info**. The wall narrows and the panel docks on the right. Check the Query section against
   the widget's `agent.widget.validated` event on the timeline; Copy as JSON and paste somewhere.
5. Choose **Info** on a second card: the panel switches without closing.
6. Narrow the browser below 900px: the panel becomes a centred overlay; Escape closes it.
7. Choose **Refresh** on one card with the network tab open: exactly one `POST widgets/data` with one
   id; only that card dims; the toolbar's "updated Ns ago" is unchanged.
8. Choose **Copy link**, open the link in a new tab: the canvas scrolls to the card and flashes it.
9. Choose **Ask Beacon about this widget**: the composer holds `about widget "<title>" [<id>]: ` and
   nothing was sent (the timeline has no new `chat.message`).
10. Choose **Hide** on two cards: they leave the wall; the toolbar shows `hidden (2)`; reload and they
    stay hidden; open `hidden (2)` and Show one. Sign in as another member: their canvas is unchanged.
11. The investigation status and remediation cards have no Hide item.

## Tests

```
pnpm nx test warroom-ui          # Menu, SidePanel, statusOf, flattenWidgetData/toCsv, canvasHidden, mergeLiveWidgets.lastRender
pnpm nx test core-api --testPathPattern widget-detail
pnpm nx test contracts           # agent-no-widget-mutation stays green, WidgetDetailSchema
pnpm exec playwright test --config apps/web/playwright.config.ts widget-menu
```

Screenshots land in `apps/web/test/e2e/__screenshots__/widget-menu-*.png` in both themes; copy the
docs-worthy ones to `apps/docs/public/images/widgets/` when the docs page is updated.

## Verification record

Write `verification.md` in this directory with the screenshot list, the network-tab evidence for
step 7, and the before/after timeline seq count for steps 8 to 10 (SC-005).
