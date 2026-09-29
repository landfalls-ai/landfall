# Verification: Context tab as a Ledger

Branch `20260929-201526-context-ledger-timeline`, 2026-09-29. What was run, what it showed, and
what is still owed.

## Automated

| Check | Result |
|---|---|
| `jest` warroom-ui (whole library) | 128 suites, 1,232 tests, all pass |
| `nx test` vetting, scribe, org-ui, docs, web | all pass (vetting 396, scribe 160, org-ui 166, web 102) |
| `nx test` edge | 95 suites, 1,039 tests, all pass once the two submodules this worktree lacked were initialised (`external/landfall-cli`, `external/landfall-buzz-pack`); nothing in Edge's own suites changed |
| `jest` core-api `vetting.service.spec` | 12 tests pass (the refusal now says "shared context") |
| `nx typecheck` warroom-ui, org-ui, web, edge, docs, core-api, scribe, vetting | pass |
| `nx lint` warroom-ui, org-ui, web, edge, docs, scribe, vetting | pass |
| Playwright `apps/web/test/e2e/governance.e2e.ts` against the production build (`vite preview`, API stubbed with the shared fixtures) | 11 of 11 pass |

The e2e file was rewritten for the ledger (senior review finding 10). Two of its old assertions
had been stale before this feature: the chat composer's placeholder changed from "Ask Beacon" in
an earlier feature, and the file is not in CI, so nobody saw it. Both now match the live wording.

New coverage, by requirement: order and one-row-per-item (FR-001, SC-003) in `ledger.test.ts` and
`ContextView.test.tsx`; the collapsed row's who and when (FR-002, SC-001) in `itemView.test.ts` and
the e2e; the story, each vote once, restore reason, marked-invalid (FR-010, FR-011) in
`story.test.ts`; needs-you and open challenges (FR-017, FR-024) in `needs.test.ts`; every action
bar state (FR-013 to FR-020) in `actions.test.tsx`; the challenge's two calls and its half-failure
message (FR-016) in `useGovernance.test.ts`; keys (FR-027) in `keyboard.test.ts`; item links
(FR-019, FR-028) in `format.test.ts` and the e2e; narrow width without sideways scroll in the dark
theme (FR-030) in the e2e.

## Screenshots

- `screenshots/ledger-collapsed.png`: the fixture room at 1280×720, nothing clicked. Each row
  names its time, state, proposer, voters and outcome ("restored 10:50", "removed 10:42", "marked
  invalid 10:14", "not accepted"); the declaration opens the ledger; a 30-minute quiet gap is
  marked; the withdrawal is one line with no text.
- `screenshots/ledger-row-open.png`: one row open, its whole story in one list, and
  "Challenge…" open with its reason typed.
- `screenshots/ledger-narrow-dark.png`: 420px, dark theme, a row opened by an item link. The app's
  own phone navigation overlays the top of the shot; the tab itself does not scroll sideways.
- `screenshots/ledger-local-room.png`: this branch's web app against the operator's local core-api
  (read only), a real harness room: Beacon drawn with its own mark, an edge agent as its owner's
  agent, a hypothesis opened to its story with the rule as a sentence.

Two fixes came out of looking at these: "+ Propose" wrapped alone under the counts (the pill and
Propose are now grouped on the right), and the trailing "still needed" step printed the current
time as if it were an event (it now has no time). The sync pill showed a green dot with no agents
joined; it is neutral now.

## Not run, and why

- **Landfall Edge panel, visually.** The Edge panel renders the same `ContextView`; its typecheck
  and suites pass, but a live look needs a signed-in daemon over CDP
  (`edge-cdp-testing-recipe`). Owed after merge.
- **The deployed room.** app.landfalls.ai (Landfall 166) after the merge deploys. Owed.
- **core-api integration suites.** Three integration specs had only their expected strings
  renamed ("## Shared context", "never proposed to the shared context"); they run on the `dev`
  push, not locally here.
- **A live challenge and restore against a real server.** The unit and e2e tests cover the calls
  and their order; the server-side quorum is unchanged and covered by its own suites.

## Follow-ups recorded

- **CLI wording (FR-034): nothing to change.** Checked at the pinned commit (v0.8.15): the CLI's
  three mentions of "main context" (`internal/client/client.go:428`, `internal/client/types.go:83`,
  `internal/narrate/context_render.go:66`) are all code comments. No person or agent sees them, so
  no CLI pull request is needed.
- **Expired findings.** An expired finding carries no signal in the governance view and reads as
  Waiting until it disappears (senior review finding 4). A projection change, not done here.
- **The stored memory downgrade reason** "never entered the main context" is saved on existing rows
  (`apps/core-api/src/org-memory/org-memory-backfill.service.ts`); it and the docs sentence that
  quotes it keep their wording so the data stays consistent.
- **"Request verification"**, a permanently disabled placeholder button on waiting findings in the
  old tab ("needs a data descriptor"), was not carried over: it could never be pressed.
