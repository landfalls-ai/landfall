# Verification record: UI overhaul (fit, focus and text)

Everything below was run, not assumed. Six PRs, each reviewed before merge by a Fable pre-merge
review (`review-phase-N.md`, each with a Disposition section), merged to `dev`, deployed to
production by `deploy-aws-dev`, and checked on app.landfalls.ai with Chrome.

## What shipped, in merge order

| Phase | PR | Merge commit | Deploy run | What |
|---|---|---|---|---|
| 0 Hotfixes | #2394 | `dd7594b6` | 39128452203 | mid-word breaks, radios, room canvas floor, safer deletes, `--t3` contrast |
| 1 Foundations | #2396 | `dafaadb9` | 39135158497 | ds overlays, data and layout components; the rail that gives width back; phone bar |
| 3 Daily pages | #2397 | `c7055a11` | 39137565258 | incident list Open/Closed/All and search (server side), Home leads with what is open |
| 2 War room | #2398 | `2b132376` | 39138459911 | one pane at a time under 880 px, one-row header with a state pill, Comms absorbs Status |
| 5 Knowledge and sign-in | #2399 | `e165340d` | 39140192407 | second brain toolbar, Architecture views, postmortem groups, sign-in layout, Escape layering |
| 4 Setup and settings | #2400 | `41d3a10e` | 39141802925 | one integrations catalog, grouped settings, plain-word audit log, on-call drawers, MCP App bundles |

Phases 2 to 5 were built in parallel worktrees and merged in the order they were ready; each later
branch was rebased onto the earlier merges and re-verified before its PR.

## Audit, before and after (T081)

`node apps/web/scripts/ui-audit/audit.mjs` against the local API, every signed-in route. The raw
reports are `audit/before.json` (taken at the start, before any change) and `audit/after.json` (taken
from `dev` at `41d3a10e`, after the last merge).

| Measure | Before (390/1024/1440) | After (390/1024/1440) | After, with 1366 |
|---|---|---|---|
| Checks | 81 | 81 | 108 |
| Passing every budget | 10 | 81 | 108 |
| Helper words, all pages and widths | 6,615 | 313 | 421 |
| Paragraphs over 20 words | 147 | 0 | 0 |
| Pages with overflow or horizontal scroll | 27 | 0 | 0 |
| Buttons on screen, summed | 919 | 788 | 1,048 |

Largest reductions in helper words at 1440: Governance 336 to 11, second brain wiki 212 to 0,
On-call 175 to 0, Workflows 162 to 0, Home 159 to 0, Postmortem 147 to 35, Sign-in and SSO 125 to 0.
Room pages carry no page title by design (the room header names the incident).

## Checks run before each merge

Each PR ran lint, typecheck and unit tests locally for every project it reached and `edge:build`;
CI `verify` passed on every PR. Final local counts on the last branch (phase 4, on top of the rest):
core-api 4,146, contracts 339, warroom-ui 1,898, org-ui 1,441, web 288, edge 1,044. Integration
suites run locally: `incidents-list` (3/3, including the INT4 overflow and blank-search cases) and
`audit` (10/10, including the `routine=hide` cases). The `org-memory.e2e` Playwright spec passed
(17, 5 screenshot suites skipped by design).

## Live checks on app.landfalls.ai

- Phase 1: automatic rail is 56 px at 1024 with no saved preference (the operator's saved
  "expanded" is honoured); the phone bar at 390 shows Home, Incidents, On-call, More; no horizontal
  scroll.
- Phase 3: Open shows the 4 open incidents only; Closed shows resolved and archived only; search
  "otel" finds the two collector alerts; an all-digit search of 11 digits answers "No incidents
  match" (it was a 500); the search box caps at 120 characters; Home shows the KPIs and three panels.
- Phase 2: a live room at 1440 has a one-row header (pill, Resolve, Start investigation); at 390
  nothing overflows, the title gets 146 px and the panes switch at the bottom.
- Phase 5: Company second brain map under one toolbar; Architecture graph with Types and Legend; the
  contact banner is one line (about 48 px, it was 88).
- Phase 4: grouped Settings navigation and one members list; the audit log hides routine activity by
  default behind "Show routine activity"; the integrations catalog shows 10 connected and a failing
  GitHub; the Datadog detail docks at 1440 with "Never shown again." under its secrets and a format
  hint under the URL field.

## Decisions taken during implementation

- The MCP App canvas frame grew to 410 KB because every card's tips and menus use the shared overlay
  layer (Radix tooltip and popover). SC-004 of `specs/20260921-160000-mcp-apps-server` now records a
  450 KB bound and why; the typefaces still stay out.
- The provider detail docks when its area is at least 1100 px wide (a 1366 window with the rail
  expanded), not from 1280 px of area as first planned, which needed a 1524 px window.
- `routine=hide` also hides heartbeat check-ins (`/ping`), opt-in like the rest; the default list is
  unchanged.
- A member who is not an administrator gets a read-only integrations catalog, so Vendor Status
  Watch stays theirs.
- An Escape that closes a ds Radix layer stops there (`escapeThisLayer`), so a hand-rolled dialog or
  side panel around a tip stays open; an inner hand-rolled layer still closes first.
- Secret hints read "Stored in the vault. Never shown again."

## Follow-ups, closed the same day

The automated PR reviews of #2394 to #2400 and every follow-up recorded in the phase reviews were
fixed in one more PR (`review-fixes.md` is its pre-merge review, verdict merge). Highlights:

- A refused request always shows in the audit log, whatever its path (`routine=hide` hides only
  allowed routine rows). The postmortems list has its own query schema.
- The second brain's map and list name a subject with one shared test.
- An empty war room shows 15 controls at 984 px and 14 at 390 (was 20 and 18): the muted
  microphone sits in the People popover until it is unmuted or someone speaks, search appears with
  the first chat item, Send appears with text. The composer InfoTip of T042 was removed to get
  there; its sentence is in the Beacon popover. The classification chip shows at full density, the
  phone canvas menu lives in the pane switch's More, a pane tap survives a slow load.
- Escape layering ignores a marked ancestor; link Tabs ignore modified clicks; Modal takes a
  description; on-call confirms keep a failure in the dialog and focus returns to the next row.
- Settings: load failures say so, one primary per view, Your settings uses the ds Tabs and keeps its
  title whole at 390, Workflows shows each operation's description, SortableList honours reduced
  motion.
- The signed-out consent and share-link dead ends say what to do and link back to Landfall.
- Email templates use the app's monochrome palette, every text pair at least 4.5:1, so the tokens
  test that failed since #2391 passes. SSO, SCIM and member-limit messages share one contact
  constant (`LANDFALL_CONTACT_EMAIL` in `@landfall/contracts`).
- Edge settings get the grouped navigation at the default window; the Edge rail follows the window.
- Docs: 30 app pictures retaken with example data; prose about removed screens rewritten.
- Found on the way and fixed: the provider detail carried typed values from one provider to the
  next; turning Live off removed the switch to turn it on again; a partial business-impact response
  crashed the room; em dashes in integration help text; the web e2e suite (70 failing, 144 passing
  now).

## Last open code items, closed the same day

- Email layout is flat like marketing: a 1 px hairline (`HAIRLINE`, the app's `--hair` over white), 12 px
  corners, no hard shadow cells, no 2 px ink borders; `templates.spec.ts` fails if one returns. Looked at
  `incident-resolved`, `integration-stale`, `incident-invite` and `welcome` rendered at 760 px, and
  `incident-invite` at 390.
- One `useConfirmedAction` (`features/shared`) serves the on-call panels, Connected assistants and API
  keys; the second brain's delete asks through the shared `ConfirmAction`.
- The room bar's search follows what the server's search can find (`roomHasSearchableContent`), so a
  pinned attachment before any message draws it. A room that has only been declared still draws none:
  15 controls at 984 px and 14 at 390.

- `landfall incidents --status open|closed|all` (`landfalls-ai/landfall-cli#52`); the room search
  also matches an attachment's label, so a pinned file is found by the name a person gave it.
- Email type follows the app: its fallback stack, sentence case for headings and buttons, no pixel
  font and no web-font import.
- The Edge panel was driven in a real window against a local Landfall, isolated from the installed
  app, and eleven defects fixed (`verification-edge-live.md`, screenshots in `screenshots/edge-live/`).
  The live-backend docs pictures were retaken: Edge's welcome, attach, Buzz and remove sheets, the
  Kubernetes and MySQL panels and room cards, and Grafana, Loki and Prometheus `test-connection-ok`
  and `*-configured`.

Still open:

- Coralogix's `test-connection-ok` and `saved-configured` pictures need a real Coralogix account: the
  adapter only calls `https://api.<domain>` in seven fixed regions, so there is no local stand-in.

## Deploy of #2403 (2026-10-18)

Web, docs and the four core-api processes deployed (`ba7578f2`, deploy run 39166374273). The staged rollout
stopped at sandbox-worker, which crash-looped on `Cannot find module 'libphonenumber-js/min'`: the contracts
lib gained that dependency in #2387 and only core-api declared it, so sandbox-worker's first rebuild since
then shipped without it (the deploy log shows only stderr; the reason was in the SSM command's stdout).
Fixed in the next PR: sandbox-worker declares `libphonenumber-js` and `wabt` (the dashboard engine's lazy
require, which core-api already declares), and its image now runs core-api's `verify-runtime-requires.mjs`,
so a missing package fails the build instead of the boot. Checked locally: the guard fails on the broken
build's production install and passes on the fixed one (39 requires).
