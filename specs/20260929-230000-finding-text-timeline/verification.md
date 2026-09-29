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
