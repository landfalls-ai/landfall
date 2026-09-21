# Verification: resource identity on every widget (2026-09-21)

Branch `20260921-112107-widget-resource-identity`, worktree `.claude/worktrees/widget-review`, on
`dev` `54557fc9` (phases 1 and 2 merged).

## Unit and typecheck

| Suite | Result |
|---|---|
| `libs/contracts` | 210 tests green (`entity.spec.ts` new: schema, open vocabulary, key round trip, ARN ids splitting on the first colon, malformed keys). |
| `libs/signals` | 364 green (the kind is open; the recursive `relations` kept for the two scenarios that nest two deep). |
| `libs/triggers` | 94 green. |
| `libs/edge-consolidation` | 64 green (optional `entity` on an edge widget, conditional spread). |
| `libs/simulation` | 3 green (scenarios name real kinds: `database`, `cache`, `table`, `queue`, `host`). |
| `apps/core-api` (whole suite) | 276 suites, 2610 tests green. New: `widget-entity.spec.ts` (every derivation rule, the five real resource strings, every output validated against the strict schema), `resources.service.spec.ts` (9 cases: grouping, the 50 cap with full totals, the four-query shape, architecture match on both key forms, 400/404), `find-element-by-keys.spec.ts`. |
| `libs/warroom-ui` | 75 suites, 568 tests green (`EntityChip.test.tsx`, `CanvasPanel.entity.test.tsx`, info-panel entity/none cases). |
| `libs/org-ui` | 22 suites, 86 tests green (`ResourcePage.test.tsx`). |
| `tsc --noEmit` | clean for contracts, signals, triggers, simulation, edge-consolidation, architecture-map, core-api, warroom-ui, org-ui, web, edge. |

## Playwright (`apps/web/test/e2e/`, chromium)

**Whole suite: 56 passed.** New `widget-resource.e2e.ts` (4 tests):

| Screenshot | What it shows |
|---|---|
| `widget-resource-01-chip-{light,dark}.png` | the Info view's Resource section with the entity chip (`DISTRIBUTION E123ABC`). |
| `widget-resource-02-dimmed-{light,dark}.png` | hovering the chip: the log-group card dimmed, the two distribution cards not. |
| `widget-resource-03-page-light.png` | the Resources tab: the chip, the architecture element, the triggered incident, the incident whose widget read the entity with that widget, "and 1 more", the Grandbo link. |

Assertions: every card carries `data-entity`; hovering the chip dims only non-matching cards and
leaving restores; the chip navigates to `tab=resources` and the page requests
`?key=cloudfront_distribution:E123ABC`; the widget row's href ends `&widget=w-5xx` and following it
returns to the war room with that card flashing (phase 1 consumes and strips the parameter); a
resource page without a key explains itself.

## Defects found and fixed

1. **The war-room host did not expose the new route.** `installWarRoomUiHost` narrows `href` to the
   routes the war room may link to, and I had added `resources` only to the organisation host, so
   the chip rendered as plain text and clicking it did nothing. Fixed in `warroomUiHost.ts`.
2. **`resolveTrigger` gained a field that ten exact-shape assertions pinned.** `TriggerResolution`
   now carries `entityDerived`; `providers.spec.ts` asserted the whole object with `toEqual`. All
   eleven assertions updated to pin the new field, which also documents which providers resolve a
   real entity (`hint`) and which fall back to the title (`title`: cloudwatch, sentry, buzz,
   cortex-xdr).
3. **Duplicate kind in the resource page header** (the chip already names the kind). The label
   beside it is now the entity's own label when it has one.

## Pre-existing failures repaired on the way

Four end-to-end tests were already red on `dev` before this branch (verified by rebuilding the
frontend from `origin/dev` and re-running: the same four failed). End-to-end tests do not run in
CI, so they had drifted:

- `tour.e2e.ts` "05 — dashboard, settings": the stubbed `GET /me/organizations` carried no `role`,
  so since settings scoping (20260904-091743) `useMyRole` reported a non-admin and the tab rendered
  "managed by admins" instead of its sections. The fixture now carries `role: 'owner'`.
- `governance.e2e.ts` ×3: two assertions looked for a composer placeholder (`Address Beacon`) that
  the 2026-09-03 design revision replaced with "Ask Beacon anything…", and one expected the Context
  tab badge to show the room's waiting count when the 2026-09-13 change made it the viewer's own
  actionable count.

## The index, proved against a real Postgres

CI and local dev use `db push`, so migration `0068` is absent in both. To check the planner actually
matches the index, I built a throwaway database on the local Postgres 16, created a table with the
columns the read touches, loaded 200,000 rows across 20 tenants and 2,000 incidents (one row in
forty carrying an `entityKey`, so the partial index stays genuinely partial), applied the migration
verbatim, and ran `EXPLAIN (ANALYZE, BUFFERS)` on the three query shapes the service runs. The
database was dropped afterwards; the organisation's own database was never touched.

| Query | Plan | Buffers | Time |
|---|---|---|---|
| widget rows (`agent.widget.validated`) | Bitmap Index Scan on `timeline_events_entity_key` | 173 | 0.44 ms |
| trigger rows (`incident.triggered`) | Bitmap Index Scan on `timeline_events_entity_key` | 171 | 0.22 ms |
| `COUNT(DISTINCT incident_id)` | Bitmap Index Scan on `timeline_events_entity_key` | 170 | 0.08 ms |
| **control**: the Prisma Json-path form (`payload @> '{...}'`) | **Parallel Seq Scan**, 66,611 rows removed by filter | **3,491** | 6.86 ms |

The control row is the point. The design note in `resources.service.ts` says the read must use
`$queryRaw` with the identical `payload->>'entityKey'` expression because Prisma's own Json filter
compiles to a containment test that cannot match an expression index. That is now measured, not
asserted: the same logical query costs twenty times the buffers and scans the table.

## Not run here (owed)
- No backfill: widgets built before this feature carry no entity, so they do not appear on a
  resource page. Recorded in the spec's assumptions.
- `edge.widget.entity` is accepted but nothing sends one yet; a `landfall-cli` follow-up is owed.
