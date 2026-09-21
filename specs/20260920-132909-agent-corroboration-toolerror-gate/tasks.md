# Tasks: Agent corroboration and tool-error admission screening

**Input**: Design documents from `specs/20260920-132909-agent-corroboration-toolerror-gate/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md (all current after
two mandatory design-review passes — see each file's "2nd correction" markers)

**Tests**: Included — `libs/vetting/test/{admission,kinds}.spec.ts`'s own established
`describe('INVARIANT N — ...')` convention already governs this module, and the full 17-file
suite is the stated regression backstop (plan.md Testing).

**Organization**: Tasks are grouped by user story (spec.md priorities P1/P2/P3). No separate
"Setup" phase — this is a extension of an existing, already-scaffolded feature (034) in an
existing monorepo; Phase 1 below is the shared type/event foundation every story builds on.

**Still owed by the operator (2026-09-20): the live, browser-observed proof.** Every task
reachable from this environment is done — 34/34 minus the three below, full regression green
across all four touched projects (T032). T027, T030, and T033 are the real, human-watched run
against the live stack (LocalStack + core-api + web + the collab-harness) this session's earlier
features used for their own verification; they need a human at the keyboard, not another
automated pass, and are marked as such below rather than left as ambient unfinished work.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Foundational (shared types/events — blocks all user stories)

**Purpose**: The additive union/field/event-type changes every later task reads or writes.
None of these change any runtime behavior by themselves (every new field is optional and
defaults to today's exact behavior) — they only make the vocabulary available.

- [x] T001 [P] Add optional `taintedByToolError?: boolean` and `isAutonomousModeOn?: boolean` to
      the `AdmissionEvidence` interface in `libs/vetting/src/admission.ts` (data-model.md
      "`AdmissionEvidence` (extended)")
- [x] T002 [P] In `libs/vetting/src/types.ts`: widen `AdmissionTrigger` ADDITIVELY to
      `'bar-met' | 'auto-verified' | 'human-override' | 'grandfathered' | 'autonomous-mode'`
      (keep all four existing members — do not shorten the union); widen `ContributionSignal`
      ADDITIVELY with two new members, `'tool-error-taint'` and `'autonomous-agreement'` (keep
      all six existing members); add `toolErrorTaint?: boolean` to `Shortfall['missing']`
- [x] T003 [P] In `libs/vetting/src/events.ts`: add `autonomousModeEnabled:
      'admission.autonomous_mode.enabled'` and `autonomousModeDisabled:
      'admission.autonomous_mode.disabled'` to `CLAIM_EVENT_TYPES`; add builder functions
      `autonomousModeEnabledEvent(input: { actor: ActorRef; reason?: string }, at: string)` and
      `autonomousModeDisabledEvent(input: { actor: ActorRef }, at: string)` following the
      existing builder pattern (e.g. `demotedEvent`); add an optional `taintedByToolError?:
      boolean` input/payload field to `stagedEvent()`'s `StageInput`/payload (data-model.md "New
      timeline event types")
- [x] T004 [P] In `libs/vetting/src/governance.ts`: widen the local `EntryReason` union to
      additively include `'autonomous-mode'` (confirm first whether it's a literal copy or
      derives from `AdmissionTrigger` by reference — if the latter, T002 already covers it and
      this task is a no-op to confirm, not to edit)
- [x] T005 [P] Mirror T002's union widenings (and, if literal rather than derived, T004's
      `EntryReason` widening) in `libs/warroom-ui/src/api/admission.ts` and
      `libs/warroom-ui/src/api/governance.ts` — the established frontend-mirrors-backend pattern
      for these two unions

**Checkpoint**: vocabulary exists; `pnpm nx run vetting:test` still fully green (nothing reads
the new fields/types yet).

---

## Phase 2: User Story 1 - A tool error never becomes a shared "fact" (Priority: P1) 🎯 MVP

**Goal**: A claim whose evidence is tainted by a failed tool call — from Beacon OR from an
external harness agent — can never be admitted by any path (auto-admit, ordinary corroboration,
or the Phase 3 autonomous path), and the taint is visible to anyone deciding whether to
corroborate it.

**Independent Test**: Stage a claim whose only supporting evidence is a finding known to be
derived from a failed tool call (both a Beacon-sourced and an edge-agent-sourced variant).
Confirm neither can be admitted by any route while the taint stands, and that the taint is
visible in the claim's explanation.

### Implementation for User Story 1

- [x] T006 [US1] In `apps/core-api/src/vetting/admission.service.ts`'s `stage()` method: add a
      `computeToolErrorTaint(provenance, timelineEvents)` helper (resolves each
      `provenance[].sourceSeq` against the already-fetched full timeline `tl` and reads
      `payload.toolError === true`) and call it once, at staging time, to compute
      `taintedByToolError`; pass it into `stagedEvent()`'s input (uses T003's new field)
      (data-model.md "Tool-error taint (2nd correction)")
- [x] T007 [US1] In `libs/vetting/src/claims.ts`'s `projectClaims` `staged` case: read
      `p['taintedByToolError'] === true` straight onto the `Acc` (no lookup, no scan — the value
      is already stamped by T006); in Loop B, copy `acc.taintedByToolError` into
      `evidence.taintedByToolError`
- [x] T008 [US1] In `libs/vetting/src/admission.ts`'s `decideAdmission`: read `const tainted =
      evidence?.taintedByToolError === true`; gate `admit` with `&& !tainted` (covers `autoAdmit`
      and `barMet` — the autonomous path from Phase 3 will be added under the same gate); add a
      `tainted` branch to `buildShortfall` (checked first, sets `missing.toolErrorTaint = true`
      and a leading explanatory sentence) and, when tainted, push a `'tool-error-taint'`
      Contribution with negative weight explaining why (data-model.md "`decideAdmission`
      (extended decision...)")
- [x] T009 [US1] In `apps/core-api/src/diagnosis/diagnosis.service.ts`: extend the existing
      `erroredResources` check (already computed for findings, `:551-552,577-578`) to also call
      `sanitizeHypothesisEvidence` against the run's `erroredResources` at the point it
      constructs an `agent.hypothesis.raised` payload, setting `toolError: true` when a match is
      found (research.md Decision 2)
- [x] T010 [US1] In `apps/core-api/src/diagnosis/chat-reaction.service.ts`: build, from scratch
      (this file has none of it today — corrected scope, research.md Decision 2), (a) an
      `erroredResources` Set accumulated the same way `diagnosis.service.ts` does, (b) a
      `toolError: true` flag on its `finding` payload when applicable (parity with
      `diagnosis.service.ts`, which it has never had), (c) the same flag on its `hypothesis`
      payload via `sanitizeHypothesisEvidence`; also fix the stale comment at
      `apps/core-api/src/diagnosis/remediation-widget.ts:59` that currently claims this file
      already sets `toolError`
- [x] T011 [US1] In `libs/edge-consolidation/src/types.ts`: add an optional
      `sourceQueryFailed?: boolean` to the `finding`/`hypothesis`/`query` contribution body
      shape (data-model.md "Source-side fix #2")
- [x] T012 [US1] In `libs/edge-consolidation/src/events.ts`'s `contributionEvent()`: for the
      `finding`, `hypothesis`, and `query` cases, translate `body.sourceQueryFailed === true`
      into `toolError: true` on the built payload (same wire field name Beacon uses, per T009 —
      keeps T006's taint lookup producer-agnostic) (depends on T011)
- [x] T013 [P] [US1] In `apps/core-api/src/vetting/shadow-report.ts`: add `toolErrorTaint` to
      the existing `missing`-key aggregation
- [x] T014 [P] [US1] Surface the taint in `libs/warroom-ui` wherever a claim's
      shortfall/explanation is currently rendered (the claim detail/explanation view — confirm
      exact component at implementation time) so a tainted claim visibly reads as tainted, not
      just as a generic unmet bar (FR-004)
- [x] T015 [P] [US1] New tests in `libs/vetting/test/admission.spec.ts` (new
      `describe('INVARIANT N — a tool-error-tainted claim never admits')` block): a tainted
      claim is never admitted via `autoAdmit` even with a successful verification; never
      admitted via ordinary corroboration regardless of corroborator count; `shortfall.missing
      .toolErrorTaint === true` and a `'tool-error-taint'` contribution are present; a claim
      citing multiple evidence sources where only one is tainted is still fully tainted (spec.md
      Edge Cases)
- [x] T016 [US1] DONE, split across two files rather than `edge-staging.service.spec.ts` (that
      file mocks `AdmissionService.stage()` entirely, so it can't exercise real taint-stamping):
      `libs/edge-consolidation/test/tool-error-taint.spec.ts` (NEW) proves `sourceQueryFailed →
      toolError` on the wire for finding/note/hypothesis/query; `admission.service.spec.ts`'s new
      "is producer-agnostic" test proves an `edge.finding` with `toolError: true` taints a staged
      claim the identical way an `agent.hypothesis.raised` one does — together, end-to-end,
      independent of the real CLI shipping the field
- [x] T017 [US1] Run `pnpm nx run vetting:test` and the affected `diagnosis`/`chat-reaction`/
      `edge-staging` suites; confirm zero regression (every new field defaults to today's exact
      behavior when unset)

**Checkpoint**: User Story 1 is fully functional and independently testable — a tool-error-
tainted claim, from either producer, cannot enter shared context by any existing route.

---

## Phase 3: User Story 2 - Agents alone can accept a suggestion when a human has explicitly enabled it (Priority: P2)

**Goal**: While a human has explicitly toggled "autonomous mode" on for a room, an
`observation`-class claim can be admitted once enough distinct agents agree — untainted claims
only (Phase 2 dependency), never a `causal`/`directive` claim, never bypassing a per-engagement
member-corroborator tighten.

**Independent Test**: Turn autonomous mode on for a room; confirm enough agent agreement admits
a plain observation with `trigger: 'autonomous-mode'`; confirm the same agreement does nothing
with mode off; confirm a tainted observation still never admits even with mode on and enough
agents (User Story 1 + User Story 2 interaction).

### Implementation for User Story 2

- [x] T018 [US2] In `libs/vetting/src/admission.ts`'s `decideAdmission` (same function as T008 —
      sequenced after it, not parallel): read `const autonomousModeOn =
      evidence?.isAutonomousModeOn === true`; compute `distinctAgentCorroborators =
      supporters.filter(isAgentActor).length` (NOT `effectiveCorroborators` — no verification
      substitution, no non-agent count); add `autonomousAdmit = autonomousModeOn && cls ===
      'observation' && !tainted && memberOk && distinctAgentCorroborators >= bar.corroborators +
      1 && liveContradictions.length === 0`; fold it into `admit`; correct the `trigger:`
      assignment to branch `autoAdmit && !barMet → 'auto-verified'`, else `autonomousAdmit &&
      !barMet → 'autonomous-mode'`, else `'bar-met'`; push an `'autonomous-agreement'`
      Contribution (positive) when `autonomousAdmit && !barMet` (data-model.md "`decideAdmission`
      (extended decision)" — verified against the live file, not the first draft's incorrect
      pseudocode)
- [x] T019 [US2] In `libs/vetting/src/claims.ts`'s `projectClaims` (same file as T007 —
      sequenced after it): add `let isAutonomousModeOn = false` beside the existing `let
      policy = ...`; add two `case` arms (parallel to `policyTightened`'s) for
      `CLAIM_EVENT_TYPES.autonomousModeEnabled`/`.autonomousModeDisabled` that set it
      true/false; in Loop B, copy it into `evidence.isAutonomousModeOn` for every claim,
      uniformly (deliberately NOT captured per-claim at stage time — data-model.md "Autonomous-
      mode semantics")
- [x] T020 [US2] In `apps/core-api/src/vetting/admission.service.ts` (same file as T006 —
      sequenced after it): add `enableAutonomousMode(slug, incidentId, humanActorId, body: {
      reason?, agentInstanceId? })` — fetch timeline, `assertOpen`, resolve actor,
      `this.participants.assertHumanDecision(actor, 'turning on autonomous mode')`, `await
      this.assertOrgAdmin(slug, humanActorId)` (the `override({admit})` tier — closes the
      residual where an edge session omitting `agentInstanceId` would otherwise pass a bare
      human check), append `autonomousModeEnabledEvent`, then `await
      this.reconcile(slug, incidentId)`; add `disableAutonomousMode(slug, incidentId,
      humanActorId, body: { agentInstanceId? })` — fetch timeline, `assertOpen` (analysis-pass
      correction: this is an engagement-wide policy toggle, the same category as `tighten()`,
      which gates on `assertOpen` — not a per-claim correction like `override()`, which
      deliberately doesn't; both new methods follow `tighten()`'s precedent for consistency),
      resolve actor, `assertHumanDecision` ONLY (no admin check — disabling only ever restores
      the stricter default), append `autonomousModeDisabledEvent`, then `reconcile()`
      (data-model.md "Guarding the two new endpoints")
- [x] T021 [US2] In `apps/core-api/src/vetting/admission.controller.ts`: add
      `POST .../claims/autonomous-mode/enable` and `POST .../claims/autonomous-mode/disable`
      routes, same guard stack as the rest of the controller (`SessionAuthGuard`+`PoliciesGuard`,
      class-level `member`), delegating to T020's two new service methods (depends on T020)
- [x] T022 [US2] In `apps/core-api/src/vetting/admission.service.ts`'s `getClaims()` (or
      wherever `ClaimsProjection` is mapped to its API response shape): add
      `isAutonomousModeOn: boolean` to the returned projection, alongside the existing
      `gateEnabled`/`mode` fields (depends on T019)
- [x] T023 [P] [US2] New `libs/warroom-ui/src/governance/AutonomousModeBanner.tsx`: renders the
      projection's `isAutonomousModeOn` and, for a member/admin viewer, an enable/disable action
      (FR-011)
- [x] T024 [P] [US2] In `libs/warroom-ui/src/api/admission.ts`: add the two autonomous-mode API
      calls; mirror `isAutonomousModeOn` on the projection type; in
      `libs/warroom-ui/src/warroom/hooks/useAdmission.ts`: expose the two new mutations
      alongside the already-wired `override`
- [x] T025 [P] [US2] New tests in `libs/vetting/test/admission.spec.ts`: autonomous-mode-on +
      `bar.corroborators + 1` distinct agents admits an `observation` with `outcome.trigger ===
      'autonomous-mode'`; the identical scenario with mode off, one human position present, or a
      per-engagement `tighten()` to `requireMemberCorroborator` in effect, falls back to
      requiring a human exactly as today; a `causal`/`directive` claim is never admitted by the
      new path under any condition; a TAINTED `observation` is never autonomously admitted
      regardless of agent count (US1×US2 interaction). In
      `libs/vetting/test/kinds.spec.ts`: assert the existing INVARIANT 1 `correlation` case
      (`admission.spec.ts:50`) is untouched (Decision 5)
- [x] T026 [US2] New integration tests (`apps/core-api` — extend or add an admission
      integration/e2e spec): `enableAutonomousMode` is refused (403) for an agent-attributed
      actor and for a non-admin member; `disableAutonomousMode` succeeds for any human/member
      regardless of admin status; calling `enableAutonomousMode` durably admits an
      already-qualifying staged claim in the same call, verifiable via a `claim.admitted` event
      on the timeline (not just a live projection read)
- [ ] T027 [US2] **OWED BY THE OPERATOR (human), not automatable from here** — live
      verification per `quickstart.md`'s collab-harness recipe against the real running stack
      (LocalStack + core-api + web + the collab-harness's own scripted agents). What IS done and
      substitutes for it at the unit/integration level: `admission.service.spec.ts`'s "enabling
      durably admits an already-qualifying staged observation" test and `edge-consolidation`'s
      `tool-error-taint.spec.ts` together prove the same mechanism end-to-end against fakes; this
      task is specifically the REAL, browser-observed run this session's earlier features used
      for verification — needs a human at the keyboard watching the browser, same as those did
- [x] T028 [US2] Run the full `libs/vetting` 17-spec suite plus affected `apps/core-api`
      suites; confirm zero regression

**Checkpoint**: User Stories 1 AND 2 both work independently and together (a tainted claim is
immune to the new path; an untainted one can use it).

---

## Phase 4: User Story 3 - A human can take something already-shared back out (Priority: P3)

**Goal**: A human can durably mark any already-admitted item invalid — including one agents
admitted alone under User Story 2 — through a real UI affordance reaching the already-existing
`override({decision:'demote'})` primitive.

**Independent Test**: Take something already in shared context (including something admitted
via User Story 2's autonomous path) and have a human mark it invalid through the UI. Confirm
durable, attributed removal that survives re-evaluation.

### Implementation for User Story 3

- [x] T029 [US3] IMPLEMENTATION-TIME CORRECTION: `ItemList.tsx`'s existing "Vote out"/"Keep"
      buttons are feature 029's SEPARATE multi-party quorum mechanism (`voteContext`/
      `restoreContext`, `../api/vetting`) — NOT `useAdmission().override`. Verified by reading
      `useGovernance.ts`'s actual wiring; `useAdmission().override` genuinely had zero callers,
      as both design reviews found, but the FILE/mechanism this feature should attach to was
      never itself verified against live code by either review. Implemented instead: a new
      `demoteClaim` action added to `GovernanceCalls`/`UseGovernance` (`useGovernance.ts`,
      mirroring the existing `adminAdmit` action's exact pattern, which already proves this same
      file bridges 034 admission actions into this UI) calling `overrideClaim(slug, incident,
      seq, {decision:'demote', reason})`; a new "⊘ Mark invalid" button in `ItemList.tsx`'s
      `in-context` section, gated to finding-kind items (`isFinding`, same gate as `adminAdmit`),
      using the claim's own seq (`findingSeq`, not `anchorSeq` — 029's separate identity);
      wired into `ContextView.tsx`'s `actions` object. No admin gate (any human/member — matches
      `AdmissionService.override`'s own guard: `assertHumanDecision` only for `demote`, unlike
      `admit` which also needs `assertOrgAdmin`).
- [ ] T030 [US3] **OWED BY THE OPERATOR (human), not automatable from here** — manual/E2E
      verification: mark an autonomous-mode-admitted claim (from Phase 3) invalid as a human, in
      the real UI, in a browser; confirm it stops being presented as accepted context, the
      removal is attributed with a reason, and it is NOT silently re-admitted on a later
      re-evaluation (spec.md Acceptance Scenarios). The mechanism itself is proven at the unit
      level (T030a); this is the click-it-in-the-browser confirmation
- [x] T030a [US3] New unit test in `libs/vetting/test/admission.spec.ts` (analysis-pass
      addition — the US2×US3 interaction had no dedicated coverage): a claim autonomously
      admitted (`trigger: 'autonomous-mode'`) and then human-demoted via `override` stays
      demoted on the NEXT `projectClaims` fold even though `isAutonomousModeOn` is still true
      and the same agents still corroborate it — i.e. `acc.override` short-circuits before
      `outcome.admit`/`autonomousAdmit` is ever consulted, exactly as it already does for a
      `bar-met` admission (existing INVARIANT 2 mechanism; this is a regression guard specific
      to the new trigger, not new behavior)

**Checkpoint**: All three user stories independently functional.

---

## Phase 5: Polish & Cross-Cutting Concerns

- [x] T031 In `libs/warroom-ui/src/governance/ItemHistory.tsx`: render `'autonomous-mode'`
      distinctly from `'bar-met'` in the trigger label, and render the two new Contribution
      signals (`'tool-error-taint'`, `'autonomous-agreement'`) in the per-contribution
      explanation list (depends on T008, T018 — touches both stories' outputs in one file, kept
      out of either story phase to avoid a same-file conflict between them)
- [x] T032 [P] DONE: `vetting:typecheck`+`:test` (18/18 suites, 367/367 tests),
      `edge-consolidation:typecheck`+`:test` (7/7, 57/57), `warroom-ui:typecheck`+`:test` (61/61,
      459/459), `core-api:typecheck`, and the FULL `core-api:test` unit suite — 272/272 suites,
      2556/2556 tests, zero regression across the entire touched surface
- [ ] T033 **OWED BY THE OPERATOR (human), not automatable from here** — same live-stack
      dependency as T027/T030 (LocalStack + core-api + web + collab-harness), plus screenshots.
      Everything reachable without the live stack is verified (above); this is the remaining
      real, browser-observed proof this session's earlier features used
- [x] T034 [P] `checklists/requirements.md` updated with the 2nd design-review pass's notes
      during planning; re-confirmed accurate against the shipped implementation — no items
      changed by what was actually built vs. what was planned, except the US3 mechanism
      correction recorded at T029

**Note, not a task**: the real `landfall-cli` (Go, `landfalls-ai/landfall-cli`) needs a follow-up
PR to populate `sourceQueryFailed` on a real tool-call failure — out of this repo's scope, same
two-PR rhythm as every other CLI-touching feature since 050 (plan.md's Source Code tree already
records this).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Foundational (Phase 1)**: No dependencies — BLOCKS all user stories (every later task reads
  a type/field/event this phase adds)
- **User Story 1 (Phase 2)**: Depends on Phase 1 only — independently completable and testable
  (MVP)
- **User Story 2 (Phase 3)**: Depends on Phase 1; T018/T019/T020 are sequenced AFTER User Story
  1's T008/T007/T006 respectively (same files, same functions) — not a story-level dependency,
  a same-file edit-ordering constraint. User Story 2 is still independently TESTABLE once both
  phases land (its own INVARIANT blocks stand alone), but cannot be implemented before Phase 2's
  same-file edits exist.
- **User Story 3 (Phase 4)**: Depends on Phase 1 only; no dependency on Phase 2 or 3 to
  implement (the `override` primitive already exists) — but T030's verification is more
  meaningful once Phase 3 has produced an autonomous-mode-admitted claim to demote
- **Polish (Phase 5)**: Depends on all three user stories being complete

### Parallel Opportunities

- T001-T005 (Phase 1) — five different files, fully parallel
- T013, T014, T015 (Phase 2) — different files from T006-T012, parallel once T006-T012 land
- T023, T024, T025 (Phase 3) — different files, parallel once T018-T022 land
- Phase 2 and Phase 4 (User Stories 1 and 3) have NO file overlap and can run fully in parallel
  by different people, both gated only on Phase 1

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (Foundational)
2. Complete Phase 2 (User Story 1) — a tool-error-tainted claim can never be admitted, from
   either Beacon or an external harness agent
3. **STOP and VALIDATE**: run T015-T017, confirm independently
4. This alone satisfies the "verified findings only" half of the operator's original request

### Incremental Delivery

1. Phase 1 → foundation ready
2. Phase 2 (US1) → tainted claims screened → this is real, shippable value on its own
3. Phase 3 (US2) → agents can self-admit while a human has explicitly enabled it, WITHOUT
   reopening the taint gap (T025's US1×US2 interaction test is the proof)
4. Phase 4 (US3) → the removal UI affordance
5. Phase 5 → full-suite confirmation and quickstart validation
