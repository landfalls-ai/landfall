# Verification: Findings as a brief with a linked timeline

**Date**: 2026-09-29. GitHub Actions has no minutes left on the account, so no workflow runs on
the PR or on the merge; everything below was run on the operator's machine, and the deploy was
done from it too (see the end).

## Unit, typecheck, lint

`pnpm nx run-many -t typecheck lint test` over every project `nx show projects --affected
--base=origin/dev` names: warroom-ui, org-ui, web, edge, core-api, vetting, scribe, org-memory,
architecture-map. All green: warroom-ui 1,336 tests (104 of them the finding-text module, its
35-statement corpus and the chat fold), vetting 402, core-api 3,122, edge 1,038, web 102.

## Integration (Testcontainers), one suite at a time

The suites that stage, vote, admit, remove, deliver and write the postmortem: admission,
edge-staging, edge-contribute-idempotency, admin-admit, governance-view, governance-history,
governance-vote-flow, governance-removal, edge-vetting-quorum, edge-context-frame,
edge-context-frame-inmemory, context-pull, retraction-delivery, postmortem-headline,
postmortem-redaction, scribe, attention, mcp-connector.

Every assertion that touches a statement passes. Six tests in five suites fail, and fail
identically on `origin/dev` (c6328949) run the same way, so they predate this branch:

| Suite | Failing test | Why (same on dev) |
|---|---|---|
| edge-staging | the guest's own corroboration of their agent's hypothesis does not count | 409: posting already counts as the author's vote (#2279) |
| edge-vetting-quorum | an agent's corroboration of its OWN staged claim counts for nothing | 409, same cause |
| governance-vote-flow | an agent-staged finding has no positions; a second member's corroboration trail | the view now carries the author's "posted it" vote |
| governance-removal | the joined agent has its row | agent delta assertion; fails on dev too |
| scribe | T072/FR-026 mainContext entry equals the governance view's item | the record now names the author's "posted it" vote |

Several suites also report `NatsError: CONNECTION_DRAINING` at teardown, which turns a green run's
exit code to 1; it is the event bus closing twice and appears on dev as well. The stale
expectations belong to the room-trust change and are left for a follow-up rather than rewritten
here.

## End to end (production bundle, `vite preview`)

`apps/web/test/e2e/governance.e2e.ts`: 13 of 13 pass, including two new ones.

- A long statement opens as a brief: six numbered lines, two log blocks, a `502 Bad Gateway`
  status chip, and a timeline reading "09:12 to 09:32".
- Clicking lane 5 marks line 5, draws the cursor and scrolls the line to the reading position
  while the timeline stays flush with the top of the Context panel. The first run of this test
  found two real defects, both fixed:
  - Sticky stops at the panel's 20px padding, so text showed through the band above the strip.
    The host now passes its padding back as a negative offset (`--ft-sticky-top`).
  - The reading band was measured against the browser window while lanes scrolled the panel.
    Both are now measured against the item's own scrolling area.
- Scrolling back marks an earlier line. "Show original text" gives the stored words back and
  hides the timeline.
- At 400px in the dark theme the tab does not scroll sideways.

Screenshots: `apps/web/test/e2e/__screenshots__/16-finding-brief.png`, `17-finding-reading.png`,
`18-finding-narrow-dark.png`.

## Not run

- **The Edge panel, live** (senior review note 10). Edge renders the same war-room shell and
  stylesheet, and the component finds whichever ancestor actually scrolls, but nobody has opened a
  long finding in the desktop app. Recipe: the Edge CDP memory (`--remote-debugging-port`).
- **The chat fold and the postmortem in a browser.** Both are covered by string-render tests only
  (`messageRenderers.findingText.test.tsx`, the postmortem page suite); the live check below looks
  at the Context tab.

## Deploy (from this machine)

`deploy-aws-dev.yml` started for d59d3cc9, but no job ran ("recent account payments have failed or
your spending limit needs to be increased"). Its steps were run by hand:

1. `deploy/aws/scripts/build-push-image.sh core-api …` on this arm64 machine pushed
   `landfall-dev-core-api:latest` and `:d59d3cc94f9602248cfc8d233d52533d7ac2a7b2`
   (`sha256:6e5924e4…`). sandbox-worker, docs and marketing are unaffected by this change and were
   not rebuilt.
2. `pnpm nx build web` with the repo's `VITE_*` variables, then the workflow's three S3 passes to
   `landfall-dev-web` and a CloudFront invalidation of `E34VQ4L0RRENVQ`.
3. The workflow's `redeploy` job's SSM command list, sent by `deploy/aws/scripts/redeploy-compose.sh`
   with `STRICT=true`: pull, then `staged-service-rollout.sh` one service at a time (core-api,
   trigger-ingest, realtime-gateway, background-worker, sandbox-worker). Status Success; every
   core-api-image container reports healthy on the new digest; `api-dev.landfalls.ai/health/live`
   is ok.

Live check on app.landfalls.ai, Landfall 166, Context tab: the first finding (stored before
`statementText` existed, so flattened) opens as a six-line brief with its timeline, and scrolling
pins the timeline and lights the line being read (line 5 at 09:24:40).

## Revision 2026-09-30: the timeline strip

Operator report: "The times do not reach the round circles and it looks bad." A 2x capture of the
strip confirmed it and showed more: gridlines were short dashes ending above the axis times, circles
carried no time, a bar's duration sat in the lane above it, moments were drawn on top of bars, and the
cursor's time covered the header. Only 3 of the 35 regression statements have a timeline at all, and
no test looked at the drawn strip, which is how this shipped.

What checks it now (SC-007):

- `stripLayout.test.ts`: every rule (FR-014a to FR-014f) on 15 timelines (the new 12-statement
  `timeline.fixture.json` gallery plus the regression set's 3) at 240, 320, 480 and 720px, with no
  line and then each line in turn being read. 156 tests.
- Each check was broken on purpose and caught:

  | Deliberate breakage | Tests failing |
  |---|---|
  | labels ignore collisions | 9 |
  | circles drawn 2px off their time | 14 |
  | axis moved 6px below the gridlines' end | 15 |
  | short spans drawn as ovals | 2 |
  | close moments stacked on separate rows | 9 |

- `governance.e2e.ts`, "The finding timeline": the same rules measured in the real page with real
  fonts, for all 12 gallery timelines at 1440, 1100 and 400px in light and 1100px in dark, with each
  line in turn being read (circle and bar positions against the gridlines, gridlines ending on the
  axis, axis times under their ticks, text bounding boxes never touching or leaving the strip). It
  writes a screenshot of each to `__screenshots__/timeline/` for a person to look at. 24 tests.
- The first gallery review turned up five things the first version of these checks allowed, each now
  a rule with its own test: bursts stacked on meaningless rows, short spans as ovals, lane names
  ending "from .", "+2 more" wrapping, and the last moment losing its time at the right edge.

All 37 governance e2e tests pass on the production bundle; warroom-ui 1,493 unit tests; typecheck and
lint clean for warroom-ui, web, edge and org-ui.

The whole web e2e suite (115 tests) was run too: 112 pass. Three fail identically on `origin/dev`
built the same way, so they predate this change and are not about findings: suggest-only "recording
a suggestion as applied…", canvas-polish "a window WIDER than the incident window…", and widget-menu
"Ask Beacon prefills the composer…".

Deployed 2026-09-30 from this machine (#2305, 50cbfba7). Only the web app was affected (web,
warroom-ui, org-ui, edge; no server change), so only `deploy-web` was run: the production build, the
bundle checked for the live API and the new strip, the three S3 passes, and a CloudFront
invalidation, after which app.landfalls.ai served the new bundle. Live on Landfall 166's Context
tab: every circle and bar carries its time, gridlines meet the axis times, lane names show at this
width, and scrolling lights line 5 with 09:24:40 on the axis under a solid pinned strip. The Edge
desktop app picks the change up in its next build; it was not rebuilt here.
## Revision 2026-09-30, second pass: like the plan

The operator rejected the rebuild ("still not good enough ... so it will be like the plan") and
suggested a more capable model. Fable 5.1 reviewed the plan, the prototype that drew it, and both
builds, measured the plan in pixels, and wrote the visual spec this pass implements (plan.md,
"second pass"). It then validated the result independently.

Fable's validation, measured on the plan-vs-ours pairs at 2x (`plan/compare.py`):

- reading line 3: matches. Lane pitch 44/44/44 in both. Every mark is within 2px at 1x of the
  plan's x.
  - Chip: 52x15 in the header row (plan 53x16).
  - Faded grey bar (193) vs (202); faded red bar (233,179,176) identical.
  - Active ring (191,38,29) vs (192,39,30).
  - Gridlines 100% visible (the plan's 75%).
- reading line 2: matches (active bar 82 vs 90; cursor within 3px).
- hover over a range: matches (band 1281..1447 vs 1282..1451).
- phone, dark: matches once the width difference is accounted for.
- the one lane: matches the plan's construction.
- the gallery: in the plan's language at every width and theme.

It found two things to fix before shipping, both fixed with tests:
- lane names kept a preposition in the middle ("Rollout paused at by …", "Rollback ran from 5x…");
- while its line is read, the cursor ran through the one lane's words.

Also fixed:
- a kv label leaked into the one lane's words;
- "2 h 0 min" now reads "2 h";
- three test gaps from its checklist: names and range visible at the Context tab's widths, the chip
  never over the header's title or range, and the plan's lane pitch and chip row asserted in the
  browser.

Checks now:
- `stripLayout.test.ts`, with the plan's measurements pinned as numbers.
- Browser geometry for 12 gallery timelines × 3 widths × 2 themes, with each line in turn being read,
  names and range visible, and the chip never over the header.
- The plan's five states, drawn at 2x.
- A 1x pixel test: every gridline is at least 95% visible pixels from the first lane to the last,
  and the active ring, the active centre, the faded bars and the chip are the plan's colours.

Deliberate breakages, each caught:

| Breakage | Failing tests |
|---|---|
| circles 2px off their time | 14 |
| axis times below the lanes | 15 |
| durations on marks | 10 |
| overlapping spans on one row | 1 |
| 26px lanes | 1 |
| gridlines as faint and dashed as the first build | pixel test |
| hollow active circle | pixel test |

Deployed 2026-09-30 from this machine (#2307, a1d1e1e1). Only the web app changed, so this was the
web app alone:
- the production build, checked for the live API and the new strip;
- the three S3 passes;
- a CloudFront invalidation, after which app.landfalls.ai served the new bundle.

The operator's own check (the view that failed twice): Landfall 166's Context tab at laptop width.
- **At rest:** the plan's strip. The lane names and the range show, the bars are 6px with "9 min"
  and "8 min" over them, the 09:28 and 09:29 rings punch through the 8-minute bar, and the gridlines
  run unbroken into the axis times.
- **Reading line 4:** its 09:23:37 chip sits in the header row, its line runs through the lanes, and
  the other lanes and labels are faded.

The Edge desktop app picks this up in its next build.
