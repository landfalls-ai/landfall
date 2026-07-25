# Tasks: Confidence & Context Vetting (Wrong-Context Flagging + Quarantine + Path Confidence)

**Feature**: `029-confidence-context-vetting` | **Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

## Format: `[ID] [P?] [Story] Description`
- **[P]** = parallelizable (different files, no dependency on an incomplete task)
- **[Story]** = US1 (flag & vote) / US2 (quarantine protects feed + agents) / US3 (path confidence) / US4 (end summary)
- Tests requested (Principle VII): pure-lib gate tests + a Testcontainers integration test, incl. the SC-001 agent-context-exclusion gate.

## Path Conventions
- Pure lib: `libs/vetting/src/*`, tests `libs/vetting/test/*`
- Backend wiring: `apps/core-api/src/vetting/*`, enforcement in `apps/core-api/src/diagnosis/*`
- Scribe extension: `libs/scribe/src/*`
- Web: `apps/web/src/*`
- Integration test: `apps/core-api/test/integration/*`

---

## Phase 1: Setup (Shared Infrastructure)

- [ ] T001 Scaffold the `libs/vetting` Nx library (`package.json` `@landfall/vetting`, `project.json` lint/typecheck/test targets, `tsconfig.json`/`tsconfig.lib.json`/`tsconfig.spec.json`, `jest.config.ts`, `src/index.ts`) mirroring `libs/dual-track`.
- [ ] T002 [P] Register `"@landfall/vetting": ["libs/vetting/src/index.ts"]` in the workspace `tsconfig.base.json` `paths` (alphabetical) so core-api can import it.

## Phase 2: Foundational (Blocking Prerequisites)

- [ ] T003 Define `libs/vetting/src/types.ts`: `VettingState`, `VoteStance`, `OverrideDecision`, `ContextItemKind`, `ProvenanceRef` (reuse dual-track shape), `Flag`, `Vote`, `ConfidenceTally`, `QuarantineDecision`, `ContextItemVetting`, `VettingProjection`, `PathConfidence`, `WrongContextSummaryEntry`, `WrongContextSection`, and `VettingEvent`/`BuiltEvent` shapes. Attribution via `ActorRef` from `@landfall/edge-consolidation`.
- [ ] T004 Define `libs/vetting/src/events.ts`: `VETTING_EVENT_TYPES` (`context.flagged`/`context.voted`/`context.quarantined`/`context.restored`/`context.override`/`path.confidence.voted`), the payload builders (`flaggedEvent`/`votedEvent`/`quarantinedEvent`/`restoredEvent`/`overrideEvent`/`pathConfidenceEvent`), and `isVettingEvent()`.
- [ ] T005 Define `libs/vetting/src/policy.ts`: `QuarantinePolicy`, `DEFAULT_POLICY = { threshold: 2, minVoters: 2 }`, and the pure `decideQuarantine(tally, flags)` helper (net≥threshold AND distinctVoters≥minVoters, not agent-only; self-retraction; honors none). No I/O.
- [ ] T006 Export the public surface in `libs/vetting/src/index.ts` per contracts/vetting.md.

## Phase 3: User Story 1 - Flag & vote wrong context (Priority: P1) 🎯 MVP

**Goal**: Any participant flags a context item; humans + agents vote; an attributed, event-sourced tally accrues and crosses the corroborated threshold — one active vote per voter.

### Tests for User Story 1 ⚠️ (write first, must fail)
- [ ] T007 [P] [US1] `libs/vetting/test/vetting.spec.ts` (tally): `projectVetting([])` empty/total; a flag alone → `flagged` not `quarantined` (inv 2); net≥threshold AND ≥2 distinct voters (not agent-only) → `quarantined` (inv 3); one actor flooding votes → single active vote, no quarantine (inv 4); self-retraction → quarantined with no corroboration (inv 5).
- [ ] T008 [P] [US1] `libs/vetting/test/policy.spec.ts`: `decideQuarantine` threshold/corroboration boundaries incl. agent-only rejection (SC-005) and `DEFAULT_POLICY`.

### Implementation for User Story 1
- [ ] T009 [US1] Implement `libs/vetting/src/vetting.ts` `projectVetting()` — fold flags/votes into per-item `ContextItemVetting` + `ConfidenceTally`; one-active-vote-per-voter (latest replaces); derive state via `policy.decideQuarantine`; pure & total, never throws on unknown events.
- [ ] T010 [US1] Scaffold `apps/core-api/src/vetting/` (`vetting.module.ts`, `vetting.service.ts`, `vetting.controller.ts`); register in the core-api app module.
- [ ] T011 [US1] Implement `vetting.service.ts` `flag()` + `vote()` — validate target, enforce one-active-vote-per-voter + `@nestjs/throttler` rate limit (FR-013), resolve `ActorRef` (server-stamped `displayName`/`kind`, never client id), `appendEvent`/`appendSystemEvent` the `context.flagged`/`context.voted` event; after append recompute `projectVetting(timeline)` and, if the policy now crosses, append `context.quarantined` (so quarantine is itself an event).
- [ ] T012 [US1] Implement `vetting.controller.ts` `POST …/vetting/flag` + `POST …/vetting/vote` + `GET …/vetting` (incident-scoped, tenant-isolated, authorization-checked, default-deny).

**Checkpoint**: A flagged item accrues an attributed tally; a corroborated down-vote quarantines it (event-sourced); no lone actor can.

## Phase 4: User Story 2 - Quarantine protects the feed + the agents (Priority: P1)

**Goal**: Quarantined context leaves the main feed AND is excluded from the diagnosis/edge agent context window (the core safety property), reversibly.

### Tests for User Story 2 ⚠️
- [ ] T013 [P] [US2] `libs/vetting/test/vetting.spec.ts` (state/exclusion): quarantined `targetSeq ∈ quarantinedSeqs`; `context.restored`/`context.override{restore}` → `restored`, seq removed (inv 6, SC-007); `context.override{quarantine}` with weak tally → quarantined (inv 7, FR-009); latest-decision-wins (inv 8); attribution present, no raw id (inv 11, SC-006).
- [ ] T014 [US2] `apps/core-api/test/integration/vetting.integration-spec.ts` (Testcontainers) — **SC-001 gate**: post context → flag + corroborated vote-down → assert (a) the item is absent from the main-feed projection within the realtime window (SC-002) and (b) a **subsequent agent turn's assembled context excludes the quarantined seq** (inspect the `diagnosis.service.ts` `ports.room.updates` compact list AND the `chat-reaction.service.ts` `react()` gathered context); then restore → re-admitted to the next turn (SC-007).
- [ ] T015 [P] [US2] `apps/core-api/test/.../diagnosis-context-filter.spec.ts` (unit gate): the context-assembly filter drops every `quarantinedSeqs` member and keeps everything else (proves the exclusion is applied at the enforcement point, injection-safety unchanged — FR-007/SC-004).

### Implementation for User Story 2
- [ ] T016 [US2] Implement `vetting.service.ts` `restore()` + `override()` (human-only; append `context.restored`/`context.override`; latest-decision-wins) and `vetting.controller.ts` `POST …/vetting/restore` + `POST …/vetting/override`.
- [ ] T017 [US2] **Enforcement point (diagnosis):** in `apps/core-api/src/diagnosis/diagnosis.service.ts` `ports.room.updates(_c, sinceSeq)`, compute `quarantinedSeqs` via `projectVetting(timeline)` and drop rows whose `seq ∈ quarantinedSeqs` before mapping to the compact agent context (evaluated per turn → next-turn exclusion). Items that pass remain untrusted data (no trust change).
- [ ] T018 [US2] **Enforcement point (chat-reactor):** in `apps/core-api/src/diagnosis/chat-reaction.service.ts` `react()`, exclude any gathered finding/hypothesis/message whose `seq ∈ quarantinedSeqs` from the assembled context.
- [ ] T019 [P] [US2] Web: on `context.quarantined` re-project the `incident.event` stream to move the item out of the main feed into a labeled "quarantined / under review" area (hide-not-delete); on `context.restored` re-admit it; render flag/vote controls + attributed tally on feed items. `apps/web/src/…`

**Checkpoint**: Quarantined context is gone from the feed and from the next agent turn; a human can restore it; injection-safety preserved.

## Phase 5: User Story 3 - Confidence voting on paths / hypotheses (Priority: P2)

**Goal**: Humans + agents vote confidence on candidate paths; the room sees the favored direction, live.

### Tests for User Story 3 ⚠️
- [ ] T020 [P] [US3] `libs/vetting/test/confidence.spec.ts`: `projectPathConfidence` builds an attributed per-path tally + favored flag; a `path.confidence.voted` event NEVER changes any item's `state`/`quarantinedSeqs` (inv 9, FR-012); confidence is `[0,1]`, attributed to a named voter (SC-006).

### Implementation for User Story 3
- [ ] T021 [US3] Implement `libs/vetting/src/confidence.ts` `projectPathConfidence()` (pure; keyed by `pathId`; equal-weight aggregate + favored).
- [ ] T022 [US3] Add `vetting.service.ts` `pathVote()` + `vetting.controller.ts` `POST …/vetting/path` + `GET …/vetting/paths` (attributed, does not touch quarantine).
- [ ] T023 [P] [US3] Web: a favored-path/confidence panel that ranks paths and updates within ~5s on new votes (SC-008); reuse the `incident.event` realtime channel. `apps/web/src/…`

**Checkpoint**: The room sees the collectively-favored direction; agent confidence is one input, never binding.

## Phase 6: User Story 4 - End-of-incident wrong-context summary (Priority: P2)

**Goal**: On incident close, the postmortem lists every flagged/down-voted item with poster, outcome, and rejection reason.

### Tests for User Story 4 ⚠️
- [ ] T024 [P] [US4] `libs/vetting/test/summary.spec.ts`: `buildWrongContextSummary` lists 100% of flagged/down-voted items with poster/outcome/reason (inv 10, SC-003); a restored item shows `outcome: 'restored'` + `contested: true`; empty → explicit "No context was flagged." note (FR-016).
- [ ] T025 [P] [US4] `libs/scribe/test/postmortem.spec.ts` (extend): `buildPostmortem` includes `wrongContext?` when vetting events exist and omits/notes-empty otherwise (mirrors the `voice?` section test).

### Implementation for User Story 4
- [ ] T026 [US4] Implement `libs/vetting/src/summary.ts` `buildWrongContextSummary(projection)`.
- [ ] T027 [US4] Extend `libs/scribe/src/types.ts`: add `WrongContextSection` + optional `wrongContext?` on `PostmortemDraft` (mirror `voice?`).
- [ ] T028 [US4] Extend `libs/scribe/src/postmortem.ts`: fold the vetting event types inside the existing `switch`, add `buildWrongContextSection(...)` (mirror `buildVoiceSection`), spread `...(wrongContext ? { wrongContext } : {})` into the return. No signature change.
- [ ] T029 [P] [US4] Web: render the wrong-context section in the Postmortem panel (`apps/web/src/…`).

## Phase 7: Polish & Cross-Cutting

- [ ] T030 [P] Config: expose `VETTING_QUARANTINE_THRESHOLD` / `VETTING_MIN_VOTERS` via `@nestjs/config` (default 2/2), threaded into `projectVetting` policy.
- [ ] T031 [P] Docs: note the vetting layer + quarantine enforcement points + `vetting/*` endpoints in `EDGE_AGENT_INTEGRATION.md`/README as appropriate.
- [ ] T032 Run `pnpm nx test vetting` + `pnpm nx test scribe` + the integration spec + `pnpm lint`/`typecheck`; mark tasks complete.

---

## Dependencies & order
- Setup (T001–T002) → Foundational (T003–T006) → US1 (T007–T012) → US2 (T013–T019) → US3 (T020–T023) → US4 (T024–T029) → Polish (T030–T032).
- US1 is the MVP and independently testable (flag + vote + tally + corroborated quarantine event). US2 depends on the `projectVetting` `quarantinedSeqs` from US1 to enforce exclusion. US3 and US4 depend on the US1 event/attribution scaffolding but are otherwise independent of each other.
- The two enforcement-point edits (T017 diagnosis, T018 chat-reactor) touch different files and are `[P]`-eligible relative to each other, but both depend on `projectVetting` (T009).

## Parallel opportunities
- T002 ∥ (after T001). Test files T007/T008, T013/T015, T020, T024/T025 are `[P]` among themselves. Web tasks T019/T023/T029 ∥ their backend siblings. T030/T031 ∥ in polish.

## MVP scope
US1 (through T012) delivers flag + vote + corroborated, event-sourced quarantine decisions. US2 makes quarantine actually protect the feed AND the agents (the core safety property, SC-001) with reversibility. US3 adds path confidence; US4 adds the end-of-incident summary in the postmortem.
