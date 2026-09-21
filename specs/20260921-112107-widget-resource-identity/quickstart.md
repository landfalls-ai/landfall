# Quickstart: Resource identity on every widget

1. Run the stack and the local harness on `cloudfront-5xx`; open the war room.
2. Open Info on the 5xx chart: the Resource section shows a chip `distribution E123ABC`.
3. Hover the chip: cards on other entities dim; leave: all bright.
4. Click the chip: the Resources tab opens for `cloudfront_distribution:E123ABC` and lists this
   incident under "Read by widgets in" with the chart; click the widget row: back in the war room,
   scrolled to the card.
5. Run the harness again (a second incident); the page now lists both.
6. Trigger an incident about the distribution (the CloudWatch webhook fixture): it appears under
   "Triggered these incidents".
7. Upload an architecture doc naming the distribution: the page shows the element.

Tests: `pnpm nx test contracts`, `pnpm nx test core-api --testPathPattern "widget-entity|resources|resolve|incident-events"`,
`pnpm nx test warroom-ui`, `pnpm nx test org-ui`, `pnpm exec playwright test --config apps/web/playwright.config.ts widget-resource`.
Migration: `pnpm prisma migrate deploy` (0058 adds the partial index only).
