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

## Follow-ups, not done here

From the reviews' Disposition sections, collected:

- War room: an empty room shows 20 controls against a target of 15 (voice auto-joins, so the muted
  microphone is always on the bar); the classification chip is absent between 828 and 999 px (a
  spec 639 FR-009 deviation); on a phone the canvas row holds only its menu.
- Incidents: `ListIncidentsQuerySchema` is shared with `GET /o/:slug/postmortems`, which now accepts
  and ignores `status` and `q`; the view tabs have no `aria-controls`; `landfall-cli` could send
  `status=open` for its incident list.
- Settings: return focus to the row menu after a successful revoke; a SCIM or domains load failure
  should say it failed; a `description` prop on the ds `Modal`; the org-less `/widget-data` route is
  not in the routine suffixes.
- Knowledge and sign-in: two signed-out dead ends need a copy and destination decision (consent with
  an invalid request, a share link without a ticket); the Architecture toolbar has no roving
  tabindex; the postmortem follow-up "Add" still uses the old submit pill.
- Not driven live in any phase: the Edge desktop panel itself (its build and its string tests are
  green), the Architecture Sources drawer, the Business view, the Improvements table and a real
  Obsidian download.
- Outside this feature, seen on the way: `email-templates/test/tokens.spec.ts` has failed on `dev`
  since #2391; some docs-site pages still show the old layouts; an entitlements guard message
  hard-codes an operator email address; the email templates' branding needs the operator's decision.
