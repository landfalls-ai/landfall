# Tasks: Writeback — Landfall room link + status into PD incident notes

**Input**: Design documents from `/specs/061-pd-writeback-notes/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md

**Tests**: Included — plan.md's Testing section calls for unit coverage of
the pure builders/filters plus a Testcontainers integration spec, matching
this repo's established convention for every feature in this pipeline.

**Cross-story dependency**: Tasks marked `[BLOCKED: #214]` require story
#214's `writeApiToken` PagerDuty provider-config field
(`specs/060-pd-write-actions/`, branch `060-pd-write-actions`, not yet
merged to `dev` as of this writing). They can be implemented against a
fake/stubbed credential in unit tests but need #214 landed for the real
integration path. Every other task has no such dependency and can proceed
immediately.

## Format: `[ID] [P?] [Story] Description`

## Phase 1: Setup

- [ ] T001 Create new file skeletons: `libs/oncall/src/pd-note-mirror.ts` and
      `apps/core-api/src/triggers/pd-note-mirror.service.ts` (empty modules
      with file-header comments per this repo's convention, no logic yet)

## Phase 2: Foundational (blocking all user stories)

- [ ] T002 [P] Add the `pagerduty.note.mirrored` event type, its builder
      function, and a type guard to `libs/oncall/src/events.ts`, mirroring
      the existing `channelMirroredEvent` shape (per data-model.md)
- [ ] T003 [P] Add the `PD_NOTE_MATERIAL_TYPES` allow-list constant to
      `libs/oncall/src/pd-note-mirror.ts` per research.md R4
      (`status.changed`, `incident.resolved`, `incident.closed` —
      deliberately excludes `oncall.resolved`, which is an on-call roster
      lookup outcome, not an incident-status change)
- [ ] T004 [P] Add pure note-content builders `buildRoomLinkNote(roomUrl,
      marker)` and `buildStatusMirrorNote(event, marker)` to
      `libs/oncall/src/pd-note-mirror.ts`, each embedding the loop-safety
      marker from research.md R3
- [ ] T005 [P] Add the pure idempotency-fold helper `alreadyDrafted(events,
      pdIncidentId, kind, sourceEventType?, sourceEventSeq?)` to
      `libs/oncall/src/pd-note-mirror.ts` per data-model.md's idempotency
      key definition
- [ ] T006 Export `PD_NOTE_MATERIAL_TYPES`, `buildRoomLinkNote`,
      `buildStatusMirrorNote`, `alreadyDrafted`, and the new event
      type/builder from `libs/oncall/src/index.ts` (depends on T002–T005)
- [ ] T007 [P] Unit tests for `buildRoomLinkNote`, `buildStatusMirrorNote`,
      `PD_NOTE_MATERIAL_TYPES` filtering, and `alreadyDrafted` in
      `libs/oncall/test/pd-note-mirror.spec.ts` (depends on T002–T005)
- [ ] T008 Implement `PdNoteMirrorService` skeleton in
      `apps/core-api/src/triggers/pd-note-mirror.service.ts`: subscribe to
      the same incident-event `NatsEventBus` subject
      (`landfall.events.*.incident.*`) `ChannelMirrorService` already uses,
      inject `PrismaService`, `IncidentsService`, `IntegrationsService`,
      `CommsService` — no draft logic yet, just wiring (depends on T006)
- [ ] T009 Register `PdNoteMirrorService` as a provider in the existing
      `TriggersModule` (`apps/core-api/src/triggers/triggers.module.ts`)
      (depends on T008)

**Checkpoint**: Foundational types, pure logic, and service wiring exist;
no user-visible behavior yet — each story phase below adds one slice.

## Phase 3: User Story 1 - Anyone landing in PagerDuty finds the room (P1) 🎯 MVP

**Goal**: A newly linked PagerDuty incident gets a room-link note draft,
simulated by default and approval-gated when real PD-write egress is on.

**Independent Test**: Link a PD incident (inbound or via #214's create
action). With real egress off, confirm a simulated
`pagerduty.note.mirrored` event. With real egress on and approved, confirm
the note is sent exactly once.

- [ ] T010 [US1] In `PdNoteMirrorService`, on a `pagerduty.incident.linked`
      event, build the room-link note via `buildRoomLinkNote` and check
      `alreadyDrafted` (kind `'room-link'`) before proceeding — no-op if
      already drafted (spec FR-001, FR-002)
- [ ] T011 [US1] Wire the simulated-egress path: when
      `IntegrationsService.isRealEgress(slug)` is false, append
      `pagerduty.note.mirrored { kind: 'room-link', egressMode:
      'simulated', outcome: { status: 'simulated' } }` and make no
      PagerDuty API call (spec FR-004, mirrors
      `channel-mirror.service.ts`'s simulated branch)
- [ ] T012 [US1] [BLOCKED: #214] Wire the real-egress path: when real
      egress is true, draft the note through the existing feature-009
      `CommsService` propose pipeline (reusing story #214's
      `writeApiToken`-backed PagerDuty write credential resolution) and
      append `pagerduty.note.mirrored { kind: 'room-link', egressMode:
      'real', outcome: { status: 'approval-pending', proposalId } }`
      (spec FR-004, FR-005)
- [ ] T013 [US1] [BLOCKED: #214] On the existing `CommsService` proposal
      reaching `sent`, append `outcome: { status: 'sent', sentAt }`; on
      `rejected`, append `outcome: { status: 'rejected', proposalId }`;
      wire via the existing proposal-outcome subscription pattern
      `channel-mirror.service.ts` or story #214's adapter already uses
      (spec FR-008, FR-010)
- [ ] T014 [US1] [BLOCKED: #214] When real egress is on but no
      `writeApiToken` is configured, append `outcome: { status: 'failed',
      reason: 'not-configured' }` instead of attempting the call (spec
      FR-006)
- [ ] T015 [US1] Integration test in
      `apps/core-api/test/integration/pd-note-mirror.integration-spec.ts`:
      link event with real egress off → exactly one simulated
      `pagerduty.note.mirrored` event, zero PagerDuty calls (spec SC-001,
      SC-002); also assert the underlying `pagerduty.incident.linked` write
      itself succeeds even when the note-mirror build path is forced to
      throw (spec FR-008 — the mirror is best-effort and never blocks the
      Landfall-side action that triggered it)
- [ ] T016 [US1] [BLOCKED: #214] Integration test: link event with real
      egress on + credential configured → approval-pending draft → approve
      → sent exactly once (spec SC-001); also assert a forced PagerDuty
      API error on send is recorded as an honest `failed` outcome without
      affecting the Landfall incident's own state (spec FR-008)
- [ ] T017 [US1] Integration test: redelivered/retried link event → no
      second draft (idempotency, spec SC-002)
- [ ] T018 [US1] [BLOCKED: #214] Integration test: real egress on + no
      credential → honest `not-configured` outcome, zero PagerDuty calls
      (spec SC-005)

**Checkpoint**: Story 1 fully functional and independently testable/shippable.

## Phase 4: User Story 2 - PD stays current with Landfall's own status updates (P1)

**Goal**: Material, allow-listed status-affecting timeline events on a
PD-linked incident produce their own note draft, through the same two-gate
posture as Story 1.

**Independent Test**: Cause an allow-listed status change on a linked
incident; confirm a note draft (simulated or approval-gated per egress
mode). Cause a non-allow-listed event; confirm no draft.

- [ ] T019 [US2] In `PdNoteMirrorService`, on an event whose type is in
      `PD_NOTE_MATERIAL_TYPES`, look up whether the incident has a linked
      PD incident (via the existing `pagerduty.incident.linked` fold) —
      no-op if unlinked (spec FR-009)
- [ ] T020 [US2] Build the status-mirror note via `buildStatusMirrorNote`
      and check `alreadyDrafted` (kind `'status-mirror'`, keyed by
      `sourceEventType`+`sourceEventSeq`) before proceeding (spec FR-003)
- [ ] T021 [US2] Reuse T011–T014's simulated/real-egress/fail-closed
      branches for the status-mirror draft (`kind: 'status-mirror'`,
      `sourceEventType` populated) — no new egress logic, same shared path
      (spec FR-004)
- [ ] T022 [P] [US2] Unit tests: `PD_NOTE_MATERIAL_TYPES` correctly
      includes/excludes the concrete event types named in research.md R4
      (already covered by T007's file, extend here with US2-specific
      cases)
- [ ] T023 [US2] Integration test: allow-listed material event on a linked
      incident → exactly one status-mirror draft (simulated variant; spec
      SC-003)
- [ ] T024 [US2] [BLOCKED: #214] Integration test: same, with real egress
      on → approval-gated → approved → sent (spec SC-003)
- [ ] T025 [US2] Integration test: non-allow-listed event type on a linked
      incident → zero drafts produced (spec SC-003, Story 2 Scenario 4)
- [ ] T026 [US2] Integration test: allow-listed event on an incident with
      NO PD link → zero drafts produced (spec FR-009, Story 2 Scenario 5)

**Checkpoint**: Stories 1 and 2 both functional; PD notes now cover both
linking and ongoing status.

## Phase 5: User Story 3 - Our own writeback notes never cause a feedback loop (P1)

**Goal**: An inbound PagerDuty webhook delivery caused by our own note is
recognized and ignored — never a new timeline event, never a duplicate
draft.

**Independent Test**: Post a note (either path), synthesize the resulting
inbound webhook delivery, confirm story #206's ingest path recognizes and
ignores it.

- [ ] T027 [US3] Confirm `buildRoomLinkNote`/`buildStatusMirrorNote` (T004)
      embed the stable loop-safety marker from research.md R3 in the note
      content — add if not already present
- [ ] T028 [US3] Extend `PagerDutyWebhookService.decide()` (or the
      equivalent authenticity/dedup entry point) in
      `apps/core-api/src/triggers/pagerduty.service.ts` to recognize an
      inbound delivery whose note content/metadata contains the
      loop-safety marker, and treat it as `ignored` — append
      `pagerduty.event.ignored { reason: 'own_writeback' }` and return 200,
      producing no other timeline event (spec FR-007)
- [ ] T029 [P] [US3] Unit test: marker-recognition function correctly
      identifies our own note content vs. an external note in
      `apps/core-api/src/triggers/pagerduty.service.spec.ts` or
      `libs/oncall/test/pd-note-mirror.spec.ts`
- [ ] T030 [US3] Integration test: post a note (simulated or sent),
      synthesize the matching inbound webhook delivery, confirm zero new
      timeline events and zero duplicate drafts (spec SC-004)
- [ ] T031 [US3] Integration test (sustained-run style): repeated
      link/status-change/writeback cycles over multiple iterations never
      produce a growing chain of notes or events (spec SC-004)

**Checkpoint**: All three user stories complete; PD writeback notes are
idempotent, two-gated, and loop-safe end to end.

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T032 [P] Structural test asserting `PdNoteMirrorService` never reads
      the existing read-only PagerDuty `apiToken` field — only the
      `writeApiToken` field — mirroring story #214's own structural
      credential-isolation guard (spec FR-005, Constitution Principle II)
- [ ] T033 Run every scenario in `quickstart.md` locally end to end
      (simulated path, real-egress path, loop-safety check, fail-closed
      check) and confirm all pass
- [ ] T034 [P] Add a one-line cross-reference comment in
      `apps/core-api/src/oncall/channel-mirror.service.ts`'s file header
      noting that `pd-note-mirror.service.ts` is a sibling mirror for
      PagerDuty notes, for future readers landing on either file first

## Dependencies & Execution Order

- **Phase 1 (Setup)** → **Phase 2 (Foundational)**: strictly sequential,
  blocks every user story.
- **Phase 3 (US1)** has no dependency on Phase 4/5 and is the MVP slice —
  ships independently once T010–T018 are done (T012–T014, T016, T018
  gated on #214 for the real-egress sub-path only; T011, T015, T017 need
  nothing beyond Phase 2).
- **Phase 4 (US2)** depends on Phase 2 and reuses Phase 3's egress
  branching (T021 reuses T011–T014) but is otherwise independent — could
  be implemented in parallel with Phase 3 by a second engineer once T002–
  T009 land, at the cost of a small merge coordination on the shared
  branching logic.
- **Phase 5 (US3)** depends on Phase 2 (T004's marker) and on at least one
  of Phase 3/4 existing to have something to test against, but its own
  code (T028) is independent of both and could land first if desired —
  sequenced last here only because it is a safety net for the other two.
- **Phase 6 (Polish)** depends on all prior phases.

## Parallel Execution Examples

Within Phase 2 (after T001): T002, T003, T004, T005 touch the same new
file (`pd-note-mirror.ts`) plus `events.ts` — T002 is independent
(different file); T003, T004, T005 should be done sequentially in one file
by one engineer, or split by function if two engineers coordinate on the
file. T007 (unit tests) can start as soon as T002–T005 land.

Within Phase 3: T015 and T017 (integration tests not gated on #214) can run
in parallel with each other once T010–T011 land.

Within Phase 4: T022, T025, T026 (non-#214-gated) can run in parallel once
T019–T021 land.

## Implementation Strategy

**MVP = User Story 1 only** (room-link note, both egress modes). This alone
closes the epic's headline complaint ("PagerDuty stays a dead end") and is
independently demonstrable via `quickstart.md`'s first two sections without
Stories 2 or 3.

**Incremental delivery**: Phase 3 (US1) → Phase 4 (US2) → Phase 5 (US3) →
Phase 6. Each phase's checkpoint is a shippable increment; #214-gated tasks
within Phase 3/4 can land behind the rest of their phase once
`060-pd-write-actions` merges, without blocking the simulated-mode paths
that make up most of each phase's value today.
