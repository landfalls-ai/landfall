# Verification: a wall two responders can both point at (2026-09-27)

Branch `20260927-shared-canvas-wall`, worktree `.claude/worktrees/widget-review`, on `dev`
`3b50fbd1` (all six widget-review phases + the Edge daemon deadline fix merged).

## Unit and typecheck

| Suite | Result |
|---|---|
| `libs/widget-catalog` | 65 green (new: `CARD_MIN_HEIGHT`/`CARD_MAX_HEIGHT`/`MAX_SHARED_LAYOUT_ITEMS` exports). |
| `libs/contracts` | 268 green. New: `canvas-layout-event.spec.ts` (9 cases). `human-only-events.spec.ts` and `room-events.spec.ts` (the OTHER feature's own exhaustive count) both still green — confirms `canvas.layout.saved` joined the human-only list without touching the chat-context feature's own closed registry. |
| `apps/core-api` | 2865 green. `incidents-human-only-events.spec.ts` — the SECOND exhaustive test the senior design review caught — green with its new `validPayload` case. |
| `libs/warroom-ui` | 1024 green. New: `state/sharedLayout.test.ts` (7), `state/layoutAdoption.test.ts` (16), `canvasLayout.test.ts` +2 cases, `useAppendRoomEvent.test.ts` +2 cases, `CanvasPanel.test.tsx` +2 cases (the Share/`canWrite` gate). |
| `apps/web` | 83 green. |
| `apps/edge` | 1037 of 1038. The one failure is `us7-persona-embed`, the uninitialised `landfall-buzz-pack` submodule in this worktree — passes in CI, unrelated. `proxy-allowlist.spec.ts` green: this feature adds no `libs/warroom-ui/src/api` function (reuses the existing, already-allow-listed `appendIncidentEvent`), so no new row. |
| `tsc --noEmit` | clean for widget-catalog, contracts, core-api, warroom-ui, web, edge. |

**Every decision is a pure function beside its own test**: `latestSharedLayout` (the fold),
`decideAdoption`/`adoptShared`/`keepMine`/`markDiverged`/`justShared` (the adoption machine) —
the same success criterion this whole widget-review program has held to, because this library
runs in node with no jsdom and Playwright runs on no branch in CI.

## What the senior design review changed

Five blocking findings, all fixed before implementation began — not one carried into code and
caught later. Full detail in `research.md` R1a, R5, R10-R14 and `plan.md`'s own record; the short
version:

| Finding | What was wrong | What it does now |
|---|---|---|
| A second exhaustive test | `incidents-human-only-events.spec.ts`'s OWN `validPayload` switch has no `default` that satisfies a schema-validated type; the plan named only the sibling test in `libs/contracts` | Added its `case`; confirmed green before touching anything else |
| The sharer offered their own share | `decideAdoption` has no author input, and none exists anywhere in `warroom-ui`'s host | `share()` uses the SEQ the append response itself returns to set `following` locally — `useAppendRoomEvent` had to stop discarding the appended event to make this possible |
| The size bound reused the wrong precedent | `MAX_BATCH_WIDGETS` (40) bounds a request array the caller controls, not how many items a wall can hold — the wall already anticipates more (`MAX_LIVE_WIDGETS`, a narrower, separate cap) | A dedicated `MAX_SHARED_LAYOUT_ITEMS` (150) in `libs/widget-catalog`, plus a client-side pre-check and a surfaced error instead of a swallowed 400 |
| No case for "nothing shared yet" | `CanvasPanel`'s `events` is a paginated window, not the whole timeline, and the draft had no explicit no-op for a null/stale read | One guard (`sharedSeq !== null && sharedSeq > adoption.seq`) collapses every state to a safe no-op otherwise; the pagination gap is a STATED limit, not solved with a new server route |
| No `canWrite` consultation | `CanvasPanel` owned no write control before this feature and consulted `canWrite` nowhere | The Share control is the first, gated the same way `RoomBar`/`RoomPanel` already are |

Also corrected, none changing the design: the shared constants' right home is `libs/widget-catalog`
(the actual common manifest dependency), not `libs/contracts` as first drafted; several factual
errors in the draft research (wrong `HUMAN_ONLY_EVENT_TYPES` sibling counts, an "unreachable
storage" claim contradicted by this package's own `MemoryStorage` jest setup, a wrong "never
reaches an agent" claim — it does, and the tightened 100-char id bound accounts for that — and a
wrong `size ⊆ order` invariant).

## Defects avoided, and the reasoning that avoided them

1. **Offering the sharer their own share back.** Comparing seqs alone, with no author check,
   would have done exactly this. Fixed by transitioning from the append's own response, not by
   re-reading the fold.
2. **A share silently truncated past the wrong bound.** `MAX_BATCH_WIDGETS` would have made
   Share fail — invisibly, since the append hook's other callers fire-and-forget — on any room
   with more than forty widgets and artifacts combined.
3. **A stale or absent fold "un-following" a viewer.** The single comparison guard is deliberately
   the same in `following` as in `own`: a momentarily stale read must never look like new news.
4. **A doomed write control.** `canWrite` gating means a guest never sees a button the server was
   always going to 403 — the server check is the real boundary either way, but a swallowed error
   used to be the only feedback such a click would have gotten.
5. **A CSS regression measured, not assumed** (`useSharedLayout.ts`'s replace of `useCanvasLayout`
   inside `CanvasPanel`): confirmed both the widget-menu/read-only property and every existing
   `CanvasPanel`/`CanvasWall` test still pass unchanged, rather than trusting the type-checker alone.

## Interactions verified end to end (Playwright, not a CI gate)

`apps/web/test/e2e/canvas-share.e2e.ts`, 7 cases, both themes plus a narrow-viewport check:

- A fresh viewer (`unset`) adopts an existing share silently — no dialog, DOM order confirms the
  shared arrangement, not geometry (two same-size tiles can share a flex row).
- A viewer with their own arrangement (`own`) is offered the share by name, can dismiss it
  ("Keep mine"), and the dismissal survives a reload without the SAME share reappearing.
- Clicking Share posts `canvas.layout.saved` with the wall's real order, scoped `'shared'`, and
  the sharer sees no offer and no error afterward — the self-share fix, proven against a real
  click and a real (stubbed) server round trip, not only against the pure function.
- The offer and its two actions fit at 400px.

**Deliberately not re-tested here**, because it already has thorough, cheaper cover: the full
adoption transition table (16 cases in `layoutAdoption.test.ts`), the fold's latest-wins-by-seq
rule (`sharedLayout.test.ts`), the client-side size refusal (`canvas-layout-event.spec.ts`), and
`canWrite` gating (`CanvasPanel.test.tsx`'s own render test — neither `apps/web` nor `apps/edge`
can reach `canWrite === false` today, a pre-existing gap this feature did not introduce).

## Regression checked, not assumed

Before writing this record, every changed file was stashed and the same failing/passing set was
re-run against the unmodified branch tip to confirm what was pre-existing:

- Three e2e failures (`governance.e2e.ts` ×2, `widget-menu.e2e.ts`'s clipboard case) reproduce
  identically with none of this feature's code present — pre-existing, unrelated.
- A fourth, `canvas-polish.e2e.ts`'s "a window WIDER than the incident window is never offered a
  widen," also reproduces unmodified. Root cause: that test's incident-open fixture is a hardcoded
  2026-09-21 timestamp compared against the REAL browser clock (`incidentWindow`'s `now =
  Date.now()`, not mockable client-side), so as real time passes the fixture's incident keeps
  aging and its own "window" grows past the test's 24h comparison. A date-drift flake in an
  already-merged phase's test, unrelated to this feature and not fixed here (out of scope; the fix
  belongs with that file, likely a `page.clock` freeze).
- With every change restored, the full suite returns to the exact counts above.

## Not run here (owed)

- Nothing new. The two operator items already owed from earlier phases (a live MCP host check, a
  real GuardDuty/Security Hub/CloudTrail capture) are unrelated to this feature and unchanged.

## Known limits, recorded rather than hidden

- **A fresh viewer may not see a share that predates their session**, on a long-running incident
  where 200+ events separate the last share from this viewer's first open (`CanvasPanel`'s
  `events` is a paginated window). Every share from then on reaches them reliably.
- **No per-scope write authorization**: any member may publish a shared arrangement for any
  scope, including another member's sub-investigation — an existing property of the append route,
  stated rather than newly restricted, consistent with the operator's own API-key decision.
- **The Edge-proxied append gap** named in the original blocked spec (item 2) remains open and
  unrelated to either decision — a body-validation question on an allow-listed route, not an
  identity question.
