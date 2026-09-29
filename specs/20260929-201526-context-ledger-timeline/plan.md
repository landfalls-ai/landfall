# Implementation Plan: Context tab as a Ledger timeline

**Branch**: `20260929-201526-context-ledger-timeline` | **Date**: 2026-09-29 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/20260929-201526-context-ledger-timeline/spec.md`
**Design reference**: the operator-approved review artifact
<https://claude.ai/artifact/Uy1UG7xHyJpTqvkCheHs4Z>, direction A.

## Summary

Rebuild the war room's Context tab from an event-centric card feed into an item-centric ledger:
one row per context item, oldest first, whose collapsed line already answers who proposed it, who
voted and when it was accepted or removed, and whose open panel holds the item's whole story as one
ordered list. Governance actions keep their requests but move behind state-appropriate disclosures
("Challenge…", "Restore…", "Add a reason", "Admit now…"). The roster and propose form shrink to a
sync pill and a composer above the ledger, a needs-your-vote strip keeps urgent items in the first
screen, and "main context" becomes "shared context" in every human-facing surface. Web-only in
`libs/warroom-ui` (so Edge gets it through the shared library), plus one server message, the org
settings copy and the docs pages. No API, event or migration change.

## Technical Context

**Language/Version**: TypeScript 5 (React 18 SPA libraries), NestJS for the one server string
**Primary Dependencies**: React, `@tanstack/react-query` (existing hooks `useGovernance`,
`useVetting`, `useAttention`, `useAdmission`, `useIncidentEvents`), zustand `warroomStore`
**Storage**: N/A (per-viewer seen marker in localStorage, unchanged)
**Testing**: Jest + Testing Library (`pnpm exec jest --config libs/warroom-ui/jest.config.ts`),
org-ui and core-api unit suites; Playwright screenshots for the record
**Target Platform**: `apps/web` (browser) and `apps/edge` panel (Electron webview), same component
**Project Type**: web UI library change inside the Nx monorepo
**Performance Goals**: opening a row in a 50-item room within one frame of perceived delay (SC-007)
**Constraints**: no server API change; no third disclosure level; state never by colour alone;
works at a 420px panel width with no horizontal scroll; no new design tokens
**Scale/Scope**: ~1,900 lines of `libs/warroom-ui/src/governance` rewritten or replaced, 5 test
files rewritten, ~15 files touched for the rename, 2 host call sites

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No infra. Reuses the existing projections and hooks (`useGovernance`, `useVetting`, `useAttention`, `pinnedEntries`, `seen.ts`), the chat's avatar anatomy (`messageRenderers.tsx`, `agentColor.ts`) and the design tokens (`ds/tokens.css`). New code is presentation only (research R5 to R7). |
| II. Security & tenant isolation | PASS | No new route, table or secret. Pins of un-admitted claims stay gated through `pinnedEntries(..., admission.admittedSeqs)` (research R7). Withdrawn items still show no content (FR-005). "Admit now…" stays behind `isAdminRole` + the org setting read from the admin-only route, as in `ContextView.tsx` today. |
| III. Stateless & N-up safe | PASS | No background path. Client state only. |
| IV. Event-sourced truth & provenance | PASS | No new event types; the challenge sends today's flag and vote events. The only projection change reads a reason `context.restored`/`context.override` already carry (`libs/vetting/src/vetting.ts` `reasonOf`), omitted when absent so old replays compare equal. The story is a fold over existing projections (`story.ts`, research R6); each step keeps its actor, time, channel and reason, and agent evidence stays marked as not counted. |
| V. Suggest only, one approval | PASS | No execute surface. Governance votes are unchanged in meaning; "Start a removal vote" is the existing flag + concur vote (research R2). |
| VI. Monorepo & NestJS | PASS | All code in `libs/warroom-ui`, `libs/org-ui`, `apps/web`, `apps/edge`, `apps/docs`, `apps/core-api`. The CLI wording is a separate PR in `landfalls-ai/landfall-cli` (FR-034), the established two-PR rhythm. |
| VII. Spec-driven, test-backed | PASS | UI contract in `contracts/ui-contract.md`. Pure folds (`ledger.ts`, `story.ts`, `actorLabel`) unit-tested against `governance/fixtures.ts`; component tests for every inventory behaviour (SC-005); server message covered by `vetting.service.spec.ts`. |

**Integration Definition of Done**: not applicable; no externally-facing integration is added or
changed.

**Post-design re-check (after Phase 1 and the senior review)**: still PASS on every row. Moved:
a flag is not a removal vote (R2); the chat hand-off carries no item today (R4); the review's five
must-fix corrections (research.md revision). Principle IV note: `QuarantineDecision` gains an
optional `reason` read from events that already carried it, so replays of old timelines compare
equal (the field is omitted when absent). The rename (US6) landed early, in commit 6171a067.
Constitution version checked: v2.2.1.

**Mandatory senior design review** (constitution v1.3.0): see the section at the end of this file.

## Design

### Component tree (after)

```text
ContextView                         governance/ContextView.tsx (rewritten)
├── ContextHeader                   summary line · SyncPill(+Roster) · ProposeButton(+Composer)
├── GateNotice / AutonomousModeBanner / SinceNotice      (existing behaviour)
├── NeedsYouStrip                   governance/NeedsYouStrip.tsx (new)
├── LedgerToolbar                   filter chips · Expand all
├── Ledger (ol)                     governance/Ledger.tsx (replaces ContextTimeline.tsx)
│   ├── LedgerDivider | LedgerThinLine (pin, withdrawn) | LedgerQuiet
│   └── LedgerRow (memo)            time · StateMark · statement · chip · VoteTrail
│       └── ItemPanel               governance/ItemPanel.tsx (new)
│           ├── statement · FactChips
│           ├── Story               governance/Story.tsx (renders buildItemStory)
│           └── ActionBar           WaitingActions | InContextActions(Challenge) | RemovedActions
└── GovernanceSettings              (existing, admin only)
```

Shared atoms in `governance/`: `ActorMark` + `actorLabel` (R5), `StateMark` (shape + word),
`VoteTrail`. Pure folds: `ledger.ts` (`buildLedger`), `story.ts` (`buildItemStory`),
`needs.ts` (`needsYouSet`). `ItemList.tsx`'s reusable logic (`castVote`, `voteErrorText`,
`isOwnClaim`, `viewerPosition`, `voteEffectText`, `OWN_*_TITLE`, `AdminAdmitControl`) moves to
`governance/actions.tsx`; `ItemList`, `ItemRow`, `ItemHistory`, `ContextTimeline` and
`PullRoster`'s card chrome are deleted after their callers move (index exports checked in
`libs/warroom-ui/src/index.ts`).

### Behaviour notes

- **Default open set**: needs-you items (R3) start open; the viewer's toggles are stored as
  deviations from the default, so an item that stops needing the viewer does not snap shut while
  open.
- **Challenge flow** (R1, R2): `InContextActions` shows "Challenge…" when no challenge is open;
  with one open it shows who/when/why, "N to remove · M to keep", and "Keep" / "Vote to remove…".
  The author's own item shows "Retract it…" instead of "Start a removal vote".
- **Vote trail** order: proposer, then voters in the order they first voted, then outcome. At most
  four voter marks, then "+N".
- **Clock**: `clockTime` already prints UTC with a trailing `Z`; the header says "Times in UTC"
  once and the rows drop the `Z`.
- **Keyboard** (R9) and **hand-off** (R4) as in the UI contract.

### Rename (FR-031 to FR-033)

Per research R8: literals only, file list there; docs path `/architecture/shared-context` with the
old path kept as an alias.

## Project Structure

### Documentation (this feature)

```text
specs/20260929-201526-context-ledger-timeline/
├── spec.md
├── plan.md                  # this file
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/ui-contract.md
├── checklists/requirements.md
└── tasks.md                 # /speckit-tasks
```

### Source Code (repository root)

```text
libs/warroom-ui/src/governance/
├── ContextView.tsx          rewritten
├── Ledger.tsx               new (replaces ContextTimeline.tsx)
├── ItemPanel.tsx            new
├── Story.tsx                new
├── NeedsYouStrip.tsx        new
├── ContextHeader.tsx        new (summary, sync pill + roster, propose + composer)
├── ActorMark.tsx            new
├── actions.tsx              new (vote/challenge/restore/admit controls + helpers moved from ItemList)
├── ledger.ts / story.ts / needs.ts   new pure folds (+ .test.ts each)
├── format.ts                + actorLabel
├── useGovernance.ts         + challenge
├── PullRoster.tsx           reduced to the roster list used inside the pill
├── ProposeForm.tsx          becomes the composer body
├── governance.css           rewritten
├── ContextTimeline.tsx, ItemList.tsx, ItemHistory.tsx   deleted (+ their tests)
libs/warroom-ui/src/warroom/{ChatStream,RoomPanel,messageRenderers}.tsx   onReviewStaged(seq)
libs/warroom-ui/src/index.ts                                           exports
apps/web/src/pages/WarRoomPage.tsx      hand-off, item URL param, itemLink
apps/edge/src/panel/ui/pages/IncidentPage.tsx   hand-off
apps/core-api/src/vetting/vetting.service.ts (+ .spec.ts)   one message
libs/org-ui/src/{admin/*,lib/plainLabels.ts,pages/*,features/grandbo/*}   copy
apps/docs/src/{App.tsx,nav.ts,pages/DocsIndex.tsx,pages/Concepts.tsx,pages/architecture/*}   copy + path
```

**Structure Decision**: all UI in the existing `libs/warroom-ui/src/governance` module, which both
hosts already mount through `ContextView`.

## Phasing (for tasks)

1. **Foundation**: `actorLabel`/`ActorMark`, `StateMark`, `buildLedger`, `buildItemStory`,
   `needsYouSet`, `challenge` action, with unit tests. (US1, US2 prerequisites)
2. **US1 ledger rows** (read without clicking) → **US2 open panel** → **US3 needs-you strip +
   waiting actions**: the MVP.
3. **US4 actions** (challenge, removal vote, restore, admit, withdraw) and **US5 header** (pill,
   composer, notices, filters).
4. **US6 rename** (UI, org settings, server message, docs).
5. **US7 keyboard + hand-off + item links**.
6. **Verify**: full governance test suite, lint/typecheck across touched projects, screenshots on a
   local room in both themes and at panel width, then the deployed room after merge.

## Complexity Tracking

None.

## Senior design review

Run 2026-09-29 by a more capable model (Fable 5.1) than this plan's author (Opus 5.5), against the
live source. 16 findings: 5 must-fix, 7 should-fix, 4 notes. **All fixed or folded into the design;
none deferred.** Details and the decision for each: research.md, "Revision after the senior design
review". The ones that changed the design: open-challenge detection windowed by the latest restore
(1), "Retract it" for findings only (2), `actorLabel` mirroring `isCentralAgentClaim` (3), the story
reading an item's own transitions so "marked invalid" is not lost (4), and the restore reason
threaded through the pure vetting projection (5), which is the one server-side code change besides
the refusal message.
