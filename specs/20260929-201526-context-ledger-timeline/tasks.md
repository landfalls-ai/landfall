# Tasks: Context tab as a Ledger timeline

**Input**: `specs/20260929-201526-context-ledger-timeline/` (spec, plan, research incl. the senior
review revision, data-model, contracts/ui-contract.md, quickstart)
**Tests**: required (SC-005: every inventory behaviour covered by an automated check; constitution
VII). The repo has no jsdom: component tests are `react-dom/server` string renders, so interaction
logic lives in pure helpers that are unit-tested, and components expose initial-state seams.

Paths are repo-relative. `G/` = `libs/warroom-ui/src/governance/`.

## Phase 1: Setup

- [x] T001 Create the feature branch, spec, plan, research, data model, UI contract and quickstart in `specs/20260929-201526-context-ledger-timeline/`
- [x] T002 Run the senior design review and fold its 16 findings (research.md, "Revision after the senior design review")

## Phase 2: Foundational (blocks every story)

- [x] T003 Rewrite `G/governance.css` for the ledger (header, notices, needs strip, chips, rows, marks, actors, trail, story, actions, composer, settings, container-query narrow layout); keep `gov-settings*`, `gov-roster-row`, `gov-view`
- [x] T004 [P] `buildLedger`, `filterLedger`, `filterCounts`, `stageName` in `G/ledger.ts` with `G/ledger.test.ts`
- [x] T005 [P] `buildItemStory`, `ruleSentence`, `ruleEngineText`, `entrySentence`, `authorPerson`, `channelText`, `vettingActorDisplay` in `G/story.ts` with `G/story.test.ts`
- [x] T006 [P] Thread a restore/override `reason` through `QuarantineDecision` (`libs/vetting/src/types.ts`, `libs/vetting/src/vetting.ts`) into `removalsFor` (`libs/vetting/src/governance.ts`); assert it in `libs/vetting/test/governance.spec.ts` (review finding 5)
- [x] T007 Add optional `votes?` and `history?` to the client `ContextItemVetting` in `libs/warroom-ui/src/api/vetting.ts`, mirroring `libs/vetting/src/types.ts` (review finding 1)
- [x] T008 Make the fixtures realistic in `G/fixtures.ts`: Beacon as the server stamps it (`displayName: 'Diagnosis Agent'`, `agentLabel: 'Diagnosis Agent'`, no human), add an edge agent (`Vic Guest` / `Codex`), a demoted finding (state waiting, entry set, a `removed` transition with no matching removal), a withdrawn transition time, and a restore reason (review findings 3, 4, 12)
- [x] T009 `actorLabel`, `isBeacon`, `ownerName` in `G/format.ts` mirroring `isCentralAgentClaim` (`libs/warroom-ui/src/warroom/authorKey.ts`); unit tests in `G/format.test.ts` for Beacon, edge agent, connector agent (label equals name), missing label, person (review finding 3)
- [x] T010 Extend `G/story.ts`: accept `{ transitions, agentLabels, challenge }` options; "Marked invalid" step from an item's unmatched `removed` transition; removal votes windowed per removal and de-duplicated; restore reason; open-challenge flags only after the latest restore; synced step names each agent by label; tests in `G/story.test.ts` (review findings 1, 4, 6, 7)
- [x] T011 [P] `openChallenge(item, vettingItem, viewerId)` → `{ flags, toRemove, toKeep, mine }` and `needsYou(view, attention, viewerId)` in `G/needs.ts` with `G/needs.test.ts` (review findings 1, 8; research R3)
- [x] T012 [P] `itemView(item, ctx)` in `G/itemView.ts`: state word, trail proposer/voters/outcome ("accepted", "removed", "restored", "returned", "you", tool error), need text (review findings 14, 15), accessible summary; tests in `G/itemView.test.ts`
- [x] T013 [P] `ledgerKey(key, focusedKey, keys)` roving-focus reducer for J/K/E in `G/keyboard.ts` with `G/keyboard.test.ts` (research R9)
- [x] T014 Move `castVote`, `voteErrorText`, `isOwnClaim`, `viewerPosition`, `voteEffectText`, `OWN_CLAIM_TITLE`, `OWN_AGENT_CLAIM_TITLE`, `ItemActions`, `ItemSection` from `G/ItemList.tsx` into `G/actions.tsx`; repoint `G/status.ts` and every importer (review finding 10)
- [x] T015 Add `challenge(anchorSeq, kind, reason, { selfRetract })` to `G/useGovernance.ts`: flag, then (unless self-retracting a finding) concur with the same reason; a refused second call rejects with "Challenge recorded; your vote to remove was not: …" (research R2, review findings 2, 11)

## Phase 3: US1, read what happened without clicking (P1) — MVP

**Independent test**: render the tab over the fixtures with nothing clicked; each item row shows time, state shape and word, statement, proposer, voters and outcome, in oldest-first order, one row per item.

- [x] T016 [P] [US1] `ActorMark` (person round in `agentColor(humanActorId)`, Beacon square with `AgentMark avatar`, agent square ◆ tinted in the owner's hue) and `Actor` (mark + label) in `G/ActorMark.tsx`
- [x] T017 [P] [US1] `StateMark` (shape + word, `aria-hidden` shape) and `VoteTrail` (proposer › voters with for/against rings, up to four then "+N" › outcome, `data-testid="tally"` with the accessible summary) in `G/marks.tsx`
- [x] T018 [US1] `Ledger` in `G/Ledger.tsx`: `ol[data-testid="context-timeline"]`, `LedgerRow` (memo) with a header `button[aria-expanded]` and accessible name, dividers, pin and withdrawn thin lines, quiet gaps, empty state `data-testid="context-timeline-empty"`; open panel slot
- [x] T019 [US1] Tests in `G/Ledger.test.tsx`: order, one row per item, proposer and voters named, "accepted HH:MM"/"removed HH:MM"/"returned HH:MM"/"restored HH:MM", divider label, quiet marker, withdrawn has no text, gated pin shows no text

## Phase 4: US2, open one item and read its story (P1)

**Independent test**: open an accepted and a removed-then-restored item; the whole record is visible, each vote once, nothing expands further.

- [x] T020 [US2] `Story` in `G/Story.tsx` rendering `buildItemStory` steps (time, dot by stance/kind, actor, text, quote, "not counted" / "counts" tags, rule in `title`)
- [x] T021 [US2] `ItemPanel` in `G/ItemPanel.tsx`: statement, fact chips (kind, class, "stated", "level", tool error, subject), `Story`, action bar slot; `data-testid="row-detail"`
- [x] T022 [US2] Tests in `G/ItemPanel.test.tsx`: every vote once, evidence marked not counted, restore reason shown, marked-invalid step, no nested disclosure, tool-error chip

## Phase 5: US3, vote on what needs me (P1)

**Independent test**: with one needs-you finding and one other waiting item, the strip lists exactly the first and its buttons work; own claims are excluded and disabled with the reason.

- [x] T023 [US3] `WaitingActions` in `G/actions.tsx`: Relevant / Not relevant or Support / Oppose, pressed from recorded positions, "Add a reason" disclosure, inline refusal (`vote-error`), effect sentence (`vote-effect`), own-claim disabled with the existing titles, Withdraw (author, findings), "Admit now…" (`admin-admit`, admin + setting, reason required)
- [x] T024 [US3] `NeedsYouStrip` in `G/NeedsYouStrip.tsx`: rendered only with a viewer id and a non-empty set; statement, proposer, need text, inline `WaitingVoteButtons`, "Details" jumps to and opens the row
- [x] T025 [US3] Tests in `G/actions.test.tsx` and `G/NeedsYouStrip.test.tsx`: strip membership, own claim excluded and disabled, pressed state, refusal text, admin control only for admins with the setting on

## Phase 6: US4, challenge, remove, restore and admit (P2)

**Independent test**: each action appears only in its state, is disabled until its required reason is typed, and calls today's action.

- [x] T026 [US4] `InContextActions` in `G/actions.tsx`: "Challenge…" (reason, 500-char check, "Start a removal vote" / "Retract it" on own findings, "Mark invalid now" for findings), open-challenge block (who, when, why, "N to remove · M to keep", Keep, "Vote to remove…"), Copy link when `itemLink` is given
- [x] T027 [US4] `RemovedActions` in `G/actions.tsx`: removal reason (`removal-summary`), "Restore…" with required reason; rejected proposals show "Not accepted"
- [x] T028 [US4] Tests in `G/actions.test.tsx`: initial-mode renders for challenge/restore/admit, disabled until reason, own-finding "Retract it", own-proposal ordinary vote, `canVote=false` titles, `pending` disables

## Phase 7: US5, header, sync pill, propose (P2)

**Independent test**: the header shows counts, "N of M agents up to date" opening the roster, and "+ Propose" opening the composer; notices behave as before.

- [x] T029 [P] [US5] Reduce `G/PullRoster.tsx` to the roster list (keep `gov-roster-row` and the agent line) with the "shared context" note; `syncSummary(roster)` → `{ current, total }`
- [x] T030 [P] [US5] `G/ProposeForm.tsx` becomes the composer body: statement first, class and optional confidence after text is typed, "Propose to shared context"
- [x] T031 [US5] `ContextHeader` in `G/ContextHeader.tsx`: summary line (`governance-status`, "Times in UTC"), sync pill + roster disclosure, "+ Propose" + composer disclosure with the data-not-instruction note
- [x] T032 [US5] Rewrite `G/ContextView.tsx`: loading/error, header, gate notice (off/report-only only), autonomous banner, since-notice (`governance-notice`), needs strip, toolbar (filter chips, Expand all), ledger with open-set defaults, settings disclosure; wire `useVetting`, `useAttention`, `itemLink`, `initialFilter`; drop the legend and spotlight
- [x] T033 [US5] Rewrite `G/ContextView.test.tsx` around behaviour: counts, pill text, gate notice rules, since banner, strip gating on viewer, filters, admin controls, autonomous banner, pins gated, settings admin-only

## Phase 8: US6, "shared context" everywhere (P2)

- [x] T034 [US6] Rename human-visible literals in org-ui, chat, docs (new path + redirect) and the server refusal, with their tests (commit 6171a067)
- [x] T035 [US6] Rename the remaining literals: `G/seen.ts` (+ `G/seen.test.ts`), `G/status.ts`, `libs/scribe/src/{export,postmortem,types}.ts` (+ their tests), `apps/docs/src/pages/architecture/OrgMemory.tsx` quote in step with scribe (review finding 9)

## Phase 9: US7, keyboard and hand-off (P3)

- [x] T036 [US7] Keyboard in `G/Ledger.tsx` via `G/keyboard.ts`: J/K roving focus, Enter native, E toggles all, ignored in inputs or with modifiers
- [x] T037 [US7] `onReviewStaged(claimSeq)` in `libs/warroom-ui/src/warroom/{ChatStream,RoomPanel,messageRenderers}.tsx`; hosts set `selectedGovernanceRef` then navigate in `apps/web/src/pages/WarRoomPage.tsx` and `apps/edge/src/panel/ui/pages/IncidentPage.tsx`; update `ChatStream.test.tsx`
- [x] T038 [US7] Web `item` URL param read in a state initializer and `itemLink` builder in `apps/web/src/pages/WarRoomPage.tsx`; `ContextView` effect on `[selectedRef, view]` opens, clears a hiding filter, scrolls and focuses (review finding 13)

## Phase 10: Polish and verification

- [x] T039 Delete `G/ContextTimeline.tsx`, `G/ItemList.tsx`, `G/ItemHistory.tsx` and their tests; update `libs/warroom-ui/src/index.ts` exports and `G/pinned.ts`'s `TimelineEntry` import (now `PinLine`)
- [x] T040 [P] Rewrite `apps/web/test/e2e/governance.e2e.ts` for the ledger (review finding 10)
- [x] T041 Run `pnpm exec jest` for warroom-ui, org-ui, scribe, vetting, core-api vetting; lint and typecheck warroom-ui, org-ui, web, edge, docs, core-api, scribe, vetting
- [x] T042 Local room with every state (quickstart), Playwright screenshots light and dark at 1280×800 and 420px; record in `verification.md`
- [ ] T043 PR to `dev`, CI green, `review:passed`, squash-merge; after deploy, check the tab on app.landfalls.ai (room Landfall 166) and record it; note the CLI follow-up (FR-034)

## Dependencies

Phase 2 blocks everything. US1 → US2 (the panel mounts in the row) → US3/US4 (action bars in the
panel). US5 needs US1 to US4 to assemble `ContextView`. US6's remainder (T035) is independent. US7
needs US5. Polish last.

## Parallel examples

- T007, T008, T011, T012, T013 touch different files once T009 lands.
- T016 and T017 in parallel; T029 and T030 in parallel; T035 and T040 any time.

## Implementation strategy

MVP is US1 + US2 + US3 behind the rewritten `ContextView` (T032); US4 and US5 complete the parity the
inventory demands before merge, since the old component is deleted in the same PR (no feature flag:
the tab is replaced whole, and every inventory behaviour must be present at merge, SC-005).

**Note (implementation):** the component tests named in T019, T022 and T025 landed in
`ContextView.test.tsx` and `actions.test.tsx` rather than one file per component, because the
components are string-rendered inside the view; the requirements each listed are covered there
(see verification.md). `Ledger.tsx` and `Story.tsx` are `LedgerView.tsx` and `ItemStory.tsx`: on a
case-insensitive file system they collided with `ledger.ts` and `story.ts`.
