# Tasks: Suggest-Only Remediation and a Quiet Widget Indicator

**Input**: Design documents from `specs/20260903-223324-suggest-only-remediation-quiet-widgets/`
**Prerequisites**: plan.md, spec.md, research.md (R1–R9, verified inventory), data-model.md, contracts/chat-feed.md, contracts/remediation-api.md, quickstart.md

**Tests**: included (constitution Principle VII, test-backed delivery). Every FR maps to a unit,
structural, or integration test; the harness walkthrough covers SC-001/SC-004.

**Organization**: governing text and pure libraries first (Phase 1–2), then the two P1 stories
(US2 first because it is smaller and independently shippable), then US3 wording, then polish.
All paths are repository-relative inside the feature worktree
`~/WorkSpace/landfall-worktrees/20260903-223324-suggest-only-remediation-quiet-widgets`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: parallelizable (different files, no dependency on an unfinished task)
- **[Story]**: US1 (suggest-only), US2 (quiet widget indicator), US3 (record and docs say "suggest")

---

## Phase 1: Setup (governing text, research R7)

**Purpose**: amend the rule first so every later task is checked against the amended text.

- [x] T001 Amend `.specify/memory/constitution.md` Principle V to "Agents suggest; humans apply outside Landfall" (Landfall records suggestions and applied-externally statements, never approves or runs a change; the comms approval gate for stakeholder drafts is retained explicitly), bump to **v2.0.0**, prepend a Sync Impact Report (Version change 1.5.0 → 2.0.0, bump rationale: principle redefinition, templates reviewed: none quote Principle V, docs updated: T002), update the footer version/date line
- [x] T002 [P] Reword the approval-gate sentences in `docs/strategy/PRODUCT_PLAN.md` (lines 59, 151, 197, 245, 249, 352, 364, 380), `docs/strategy/PROJECT_GOALS.md:64`, and `CLAUDE.md` (lines 210, 224, 241; NOT the SPECKIT block) to suggest-only wording; leave `docs/strategy/COMPETITIVE_LANDSCAPE.md` as written

---

## Phase 2: Foundational (pure libraries and server write paths, research R2/R3/R6)

**Purpose**: remove the approve/execute lane and make `applied-externally` a first-class status before any UI reads it.

- [x] T003 In `libs/remediation/src/types.ts` add `'applied-externally'` to `RemediationStatus`; in `state-machine.ts` add the `remediation.applied-externally` case (payload `remediationId` → `status: 'applied-externally'`; keep historical approved/executing/executed/failed cases); in `events.ts` delete `approvedEvent`, `executingEvent`, `executedEvent`, `failedEvent` (keep `versionOf`, `proposedEvent`)
- [x] T004 Delete `libs/remediation/src/guard.ts`, `adapter.ts`, `simulation-adapter.ts`, `aws-plan.ts`, `endpoint-guard.ts`; update `libs/remediation/src/index.ts` exports; rewrite `libs/remediation/test/remediation.spec.ts` as reducer tests (proposed → applied-externally; re-proposal resets to proposed; historical approved/executed/failed still fold; applied-externally naming another id is ignored)
- [x] T005 [P] In `libs/dual-track/src/types.ts` add `'applied-externally'` to the lane status union; in `libs/dual-track/test/tracks.spec.ts` replace the `approvedEvent` import (lines 5, 95) with an inline historical `remediation.approved` event object and add a case "applied-externally on the fast lane leaves the mitigation proposed"
- [x] T006 [P] Remove `REMEDIATION_ALLOW_PROD` from `libs/config/src/config.schema.ts:269` and the `remediationAllowProd` getter in `libs/config/src/app-config.service.ts:180`
- [x] T007 In `apps/core-api/src/remediation/remediation.service.ts` delete `approve()`, `execute()`, the adapters array and `AwsRemediationAdapter`/`SimulationWriteAdapter`/`canExecute`/`selectAdapter` imports, the corroboration gate and its `@landfall/vetting` import (line 28), the `agent_action.approved` capture, and the `config`/`analytics` constructor params; keep `propose`, `proposeAsSystem`, `list`, `tracks`; delete `apps/core-api/src/remediation/aws-remediation-adapter.ts`; update the header comment in `remediation.module.ts:1-4`
- [x] T008 In `apps/core-api/src/remediation/remediation.controller.ts` make `POST proposals/:id/approve` and `POST proposals/:id/execute` throw `GoneException({ error: 'remediation_not_executable', message: 'Landfall suggests remediations but does not approve or run them. Apply the change outside Landfall and record it on the Remediation widget.' })` before touching anything; delete `ApproveBody.override` and the api-key issuer check; keep class-level guards and the 201 propose / list / tracks routes (contracts/remediation-api.md)
- [x] T009 [P] Update `apps/core-api/src/remediation/remediation-propose-as-system.spec.ts:29-31` to the new `RemediationService` constructor signature
- [x] T010 [P] Update `apps/core-api/src/edge/proposals.structural.spec.ts` T117: replace the "override remains a REST-and-CLI-only field" case (line 169) with "the remediation controller exposes no approve/execute handler body and no override field" (assert the two route methods contain `GoneException` and the file contains neither `override_requires_human_session` nor `this.remediation.approve(`); keep the MCP tool-name case (line 178)
- [x] T011 [P] In `libs/product-analytics/src/server-events.ts` (lines 52, 112, 144), `funnels.ts:28`, `issue.ts:39`, `ownership.ts:54` replace `agent_action.approved` with `remediation.applied_externally` (props `track?`, `origin`); update `libs/product-analytics/test/ownership.spec.ts:56` and `test/redact.spec.ts:72`; capture the new event in `apps/core-api/src/incidents/incidents.service.ts` where `remediation.applied-externally` is stamped with `displayName` (around line 279)
- [x] T012 [P] In `apps/core-api/src/demo/demo-auto-archive.service.ts:42` react to `remediation.applied-externally` instead of `remediation.executed` (log line and header comment too); add `apps/core-api/src/demo/demo-auto-archive.service.spec.ts` covering: archives a synthetic demo incident on applied-externally, ignores non-demo incidents, ignores `remediation.executed`, is idempotent when already archived
- [x] T013 [P] In `libs/scribe/src/types.ts` add `'applied-externally'` to `RemediationLedgerEntry.status` plus `appliedBy` / `appliedByActorId`; in `libs/scribe/src/postmortem.ts` add the `remediation.applied-externally` case (fold by `remediationId`, resolve display name per the T186 pattern, push a `remediation-applied-externally` timeline kind); add a case to `libs/scribe/test/postmortem.spec.ts` ("a suggestion marked applied externally shows applied-externally with the member's display name; historical executed entries unchanged")
- [x] T014 Rewrite `apps/core-api/test/integration/remediation.integration-spec.ts` (propose → approve answers 410 with `remediation_not_executable` and the timeline gained nothing → execute answers 410 → applied-externally naming the id flips `GET proposals` to `applied-externally`), update `dual-track.integration-spec.ts:134` (applied-externally on the fast fix leaves the mitigation `proposed`), and `incident-lifecycle.integration-spec.ts:238-241` (approve answers 410; drop the corroboration-gate expectations)

**Checkpoint**: `pnpm nx run-many -t test -p remediation dual-track scribe product-analytics core-api` green; `typecheck` green across the workspace.

---

## Phase 3: User Story 2 — Widget creation is one quiet indicator (Priority: P1)

**Goal**: no per-widget chat rows; one derived line with counts that flashes the newest card.

**Independent Test**: run the harness (`quickstart.md`), read the chat: exactly one widget line at any time; counts match the canvas; "show" highlights the newest card; a room recorded before the branch shows one line and no chips.

- [x] T015 [P] [US2] Create `libs/warroom-ui/src/warroom/widgetBuild.ts` exporting `deriveWidgetBuild(events, subTab)` per data-model §3 (latest state per widget id over `agent.widget.*`; on a non-`all` sub-tab only `edge.widget` events whose `payload.humanActorId` matches; `newest` = id whose first `executed` seq is largest) and `libs/warroom-ui/src/warroom/widgetBuild.test.ts` (fixtures: fresh build, refreshed `w-status` three times does not become newest or "building", failed widget counted once, sub-tab scoping, empty → zeros)
- [x] T016 [P] [US2] Create `libs/warroom-ui/src/warroom/WidgetBuildIndicator.tsx` rendering the wording in contracts/chat-feed.md (singular/plural, `· N failed`, `null` when all zero) with a `show` button that calls `useWarroomStore` `setView('canvas')` when `view === 'context'` then `flashWidget(newest)`; add `libs/warroom-ui/src/warroom/WidgetBuildIndicator.test.tsx`
- [x] T017 [US2] In `libs/warroom-ui/src/warroom/ChatStream.tsx` remove `agent.widget.requested`, `agent.widget.executed` and `edge.widget` from `filterChatEvents`'s allowlist, mount `<WidgetBuildIndicator>` after the rows and before the `wr-typing` line, and treat a non-null indicator as content for the empty-feed condition; in `messageRenderers.tsx` delete the `agent.widget.requested` (line 463), `agent.widget.executed` (line 478) and `edge.widget` (line 821) cases; update `libs/warroom-ui/src/warroom/ChatStream.filterChatEvents.test.ts` (widget rows absent on every tab)
- [x] T018 [P] [US2] In `libs/warroom-ui/src/warroom/warroom.css` remove `.wr-widget-chip`, `.wr-widget-building`, `.wr-building-spinner`; add `.wr-build-indicator` (muted single line, inline button) matching the existing system-line tokens

**Checkpoint**: `pnpm nx test warroom-ui` green; harness walkthrough step 1 in quickstart.md passes.

---

## Phase 4: User Story 1 — Remediation is a suggestion, never an action (Priority: P1)

**Goal**: one suggestion line per suggestion in chat, no approve/run anywhere, the Remediation widget carries the applied-externally control.

**Independent Test**: open a room with two track proposals: chat shows two "Beacon suggests" lines and no buttons; the widget footer lists both with "Mark applied externally"; marking one adds the system line, updates the footer and the Postmortem ledger; the released CLI's approve command prints the 410 message.

- [x] T019 [P] [US1] Create `libs/warroom-ui/src/warroom/suggestions.ts` exporting `deriveSuggestions(events, appliedExternally, remediationStatus)` per research R4 (latest `remediation.proposed` per `track` with seq/remediationId/version/description/insufficientEvidence/origin; every `edge.action.proposed` with seq/description/member; state `open | applied-externally | executed | failed | no-action`) and `libs/warroom-ui/src/warroom/suggestions.test.ts`
- [x] T020 [P] [US1] In `libs/warroom-ui/src/widgets/WidgetCard.tsx` add a `footer?: React.ReactNode` prop rendered after `.wg-body`; add `.wg-footer` and `.wg-suggestion-row` to `libs/warroom-ui/src/widgets/widgets.css`
- [x] T021 [US1] Create `libs/warroom-ui/src/warroom/RemediationFooter.tsx` (rows per contracts/chat-feed.md "Remediation widget footer"; the `Mark applied externally` button calls `onMarkApplied(sourceSeq, remediationId?)` only while the incident is open; reuse `.wr-mark-applied` / `.wr-applied-externally` styles) and `RemediationFooter.test.tsx`; in `libs/warroom-ui/src/warroom/CanvasPanel.tsx` pass `footer={<RemediationFooter …/>}` from `widgetItem` when `w.id === 'w-remediation'` (both call sites, lines 284 and 412) and reword the trail line at line 157 to `◇ suggested — …`
- [x] T022 [US1] In `libs/warroom-ui/src/warroom/messageRenderers.tsx` replace the `agent.remediation.proposed` (line 491), `remediation.proposed` (line 521) and `edge.action.proposed` (line 829) bubbles with the single `SuggestionLine` system line per contracts/chat-feed.md (no-action variant included; click flashes `w-remediation`); delete the `remediation.approved`/`executed`/`failed` cases (lines 707–727) and `AppliedExternallyMark`; change the applied-externally line at line 620 to "suggestion #<seq>"; remove `onApprove`, `onExecute`, `approvePendingId`, `remediationStatus` from `RenderContext`; update `messageRenderers.test.tsx` (suggestion line renders for each of the three sources, no Approve/Run/dry-run text, no-action variant)
- [x] T023 [US1] In `libs/warroom-ui/src/warroom/ChatStream.tsx` drop `agent.remediation.proposed`, `remediation.approved`, `remediation.executing`, `remediation.executed`, `remediation.failed` from the allowlist (keep `remediation.proposed`, `remediation.applied-externally`, `edge.action.proposed`); remove the `onApprove`/`onExecute`/`approvePendingId` props and the `deriveRemediationStatus` render-context use; update `ChatStream.filterChatEvents.test.ts` (line 67 case and new cases: approval rows absent, suggestion rows present, sub-tab filtering of `remediation.proposed`/`edge.action.proposed` unchanged)
- [x] T024 [US1] In `libs/warroom-ui/src/warroom/RoomPanel.tsx` remove the three approve props; delete `libs/warroom-ui/src/warroom/hooks/useRemediation.ts` and its export in `libs/warroom-ui/src/index.ts:136`; delete `approveRemediation`/`executeRemediation` from `libs/warroom-ui/src/api/warroom.ts`; extend `markAppliedExternally` in `libs/warroom-ui/src/api/incidents.ts:175` with an optional `remediationId` in the payload; in `libs/warroom-ui/src/warroom/remediationStatus.ts` keep both derivations, retitle the stage doc comment (applied-externally is the only live stage), and reframe `remediationStatus.test.ts` cases 1–6 as "historical stages still fold"
- [x] T025 [US1] In `apps/web/src/pages/WarRoomPage.tsx` remove `useRemediation` (line 104) and the `onApprove`/`onExecute`/`approvePendingId` props (lines 393–395); thread the existing `onMarkApplied` handler to `CanvasPanel` (with `remediationId`) as well as `RoomPanel`; in `libs/warroom-ui/src/warroom/warroom.css` remove `.wr-dryrun`, `.wr-proposal-label`, `.wr-approval-note` and add `.wr-suggestion-line`
- [x] T026 [P] [US1] In `apps/web/src/pages/PostmortemPage.tsx:179-193` map ledger statuses to labels (`proposed` → "suggested", `applied-externally` → "applied externally", tone success; historical labels unchanged) and show `appliedBy` beside `approvedBy`/`executor`
- [x] T027 [P] [US1] Server wording (research R6): `apps/core-api/src/diagnosis/status-widget.ts:26` "Suggested fix: …"; `chat-reaction.service.ts:316` "suggested fix (apply outside Landfall)" and `:456` phase `'fix suggested'` (+ its spec); `workflow-step-runner.service.ts:224-235` comment and text "Suggested: run <actionType> against <integrationId> outside Landfall"; `oncall/oncall-presence.ts:42`; `libs/oncall/src/channel-mirror.ts:49`; `libs/diagnosis-agent/src/model.mjs:30,36` comments; `libs/diagnosis-agent/src/eval/assertions.mjs:15`; `libs/edge-consolidation/src/events.ts:102` comment documenting `needsApproval` as "a human decides whether to apply it"
- [x] T028 [P] [US1] Connector views (research R6): `libs/mcp-gateway/src/types.ts` `ProposedFixView.status`/`PendingDecisionView.state` → `'suggested'`, `actionableIn` → `'outside-landfall'`; `apps/core-api/src/mcp-gateway/incident-reader.ts` lines 289 (`pendingApproval` → `openSuggestion`), 309, 370, 447–448 (`appliedExternallyCount`), 739, 851; `libs/mcp-gateway/src/brief.ts:474,571-572`; connector instructions in `libs/mcp-gateway/src/tools.ts:217,354`; update `apps/core-api/test/integration/mcp-connector.integration-spec.ts` expectations
- [x] T029 [P] [US1] Add `apps/web/test/e2e/suggest-only.e2e.ts` (gated like `governance.e2e.ts`): opens a seeded room, asserts no `Approve` / `Run now` / `dry-run` text, one suggestion line per track, footer button present, marking applied externally adds the system line

**Checkpoint**: `pnpm nx run-many -t test -p warroom-ui web core-api mcp-gateway oncall` green; quickstart steps 2–4 and 6 pass locally.

---

## Phase 5: User Story 3 — The record and the documentation say "suggest" (Priority: P2)

**Goal**: no reader encounters approve / dry-run / run-now as things Landfall does.

**Independent Test**: `grep -rniE "approv|dry-run|run now" apps/docs/src/pages libs/diagnosis-agent/src/system-prompt.mjs libs/diagnosis-agent/src/tools.mjs .specify/memory/constitution.md` returns only comms-approval, connection-approval, and historical-record hits.

- [x] T030 [P] [US3] Reword `libs/diagnosis-agent/src/system-prompt.mjs:47-57` (step 6 and the "propose only" line: suggest a fix; a human applies it outside Landfall; nothing is approved or run here) and `tools.mjs:334-340,395` (`propose_remediation` description and return string "suggested — a human applies it outside Landfall; nothing was run"); Settings → Beacon updates automatically via `agent-definition.service.ts:29`
- [x] T031 [P] [US3] Reword docs pages: `apps/docs/src/pages/GettingStarted.tsx:178-179`, `ClaudeCode.tsx:157-165,186-188`, `DocsIndex.tsx:79-80`, `integrations/ManagerConnector.tsx` (pending decisions → suggestions to apply outside Landfall), `integrations/Aws.tsx:230`; leave the Slack/PagerDuty/GitHub comms-approval and connection-approval sentences alone
- [x] T032 [P] [US3] Reword `apps/web/src/features/workflows/WorkflowSettings.tsx:137` ("Suggests an action for a human to apply outside Landfall — never runs anything") and its `WorkflowSettings.test.tsx` expectation
- [x] T033 [P] [US3] Add a one-line header note to `libs/incident-sim/src/assertions/a1-corroboration-gate.ts` and `a3-second-opinion.ts` stating approvals are no longer produced and the assertion guards historical runs

---

## Phase 6: Polish and verification

- [x] T034 Run `pnpm nx run-many -t lint,typecheck,test` for the affected projects and `pnpm nx run core-api:test:integration --testPathPattern 'remediation|dual-track|mcp-connector|incident-lifecycle'`; fix anything red
- [x] T035 Run the quickstart local walkthrough and record the result in `specs/20260903-223324-suggest-only-remediation-quiet-widgets/quickstart.md` under a "Verified" heading with date (done as the stubbed Playwright walkthrough against the real bundle; the Ollama harness pass is folded into T037's dev verification)
- [ ] T036 Open the PR to `dev` (identity `jhonny-landfalls`), title "feat(remediation): suggest-only remediation; one widget indicator in chat"; body lists the constitution bump to v2.0.0, the 410 routes, and the CLI follow-up (research R8)
- [ ] T037 After merge and deploy, run quickstart's "On dev after merge" steps on `https://app.landfalls.ai`, then file the follow-up issue in `landfalls-ai/landfall-cli` (remove `landfall remediation approve`; reword `propose_action` narration and instructions) and update CLAUDE.md's Active-plan pointer

---

## Dependencies

- Phase 1 → Phase 2 → (Phase 3 ∥ Phase 4) → Phase 5 → Phase 6.
- Phase 3 (US2) and Phase 4 (US1) both edit `ChatStream.tsx`, `messageRenderers.tsx` and `warroom.css`; run them sequentially in one worktree (US2 first, it is smaller), or accept a merge on those three files.
- T021 depends on T019 and T020; T022 depends on T019; T024 depends on T022/T023; T025 depends on T021/T024.
- T014 depends on T007/T008; T011 depends on T003 only for the status name.

## Parallel execution examples

- Phase 2: T005, T006, T009, T010, T011, T012, T013 in parallel after T003/T004; T007 → T008 → T014.
- Phase 3: T015, T016, T018 in parallel; then T017.
- Phase 4: T019, T020, T026, T027, T028, T029 in parallel; then T021 → T022 → T023 → T024 → T025.
- Phase 5: all four in parallel.

## Implementation strategy

MVP = Phase 1 + Phase 2 + Phase 3 (the indicator ships on its own and removes most of the chat
noise). Phase 4 completes the product change; Phase 5 is wording; Phase 6 is verification and
the CLI follow-up. 37 tasks: 2 setup, 12 foundational, 4 US2, 11 US1, 4 US3, 4 polish.
