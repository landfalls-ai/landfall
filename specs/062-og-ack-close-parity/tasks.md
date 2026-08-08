# Tasks: Opsgenie ack/close parity (sunset-aware)

**Input**: Design documents from `/specs/062-og-ack-close-parity/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md

**Tests**: Included, matching this pipeline's established convention.

**Cross-story dependency**: Verified directly against `dev` before writing
this file — migration `0029` (`opsgenie_alert_links` table) is applied,
but **no code anywhere in the repo currently reads or writes that table**;
story #207's inbound webhook service (`OpsgenieWebhookService` or
equivalent) has not landed yet, only its trust boundary
(`opsgenie-webhook.guard.ts`) and normalizer test fixtures exist. This
splits the two user stories differently than `061-pd-writeback-notes`
split against #214:
- **User Story 1** (ack/close) needs only the **table structure**, not
  #207's write path — its propose-time lookup reads whatever rows exist,
  and its own integration tests insert rows directly (fixture-style, not
  through #207's inbound path). **Not blocked.**
- **User Story 2** (room-link note) needs an actual **insert event** to
  react to, which does not exist until #207 ships its linking write path.
  Tasks T009, T018–T023 are marked `[BLOCKED: #207]` below.

## Format: `[ID] [P?] [Story] Description`

## Phase 1: Setup

- [ ] T001 Create new file skeletons with header comments:
      `apps/core-api/src/remediation/opsgenie-write.adapter.ts`,
      `apps/core-api/src/triggers/opsgenie-note.service.ts`,
      `libs/integrations/src/opsgenie-note.ts`

## Phase 2: Foundational (blocking all user stories)

- [ ] T002 [P] Add the `opsgenie.note.linked` event type, its builder, and
      a type guard to `libs/integrations/src/opsgenie-note.ts` per
      data-model.md
- [ ] T003 [P] Add the `writeApiKey` config field definition to the
      existing Opsgenie provider config in
      `libs/integrations/src/opsgenie-adapter.ts` — additive only, no
      existing field touched (spec FR-005)
- [ ] T004 [P] Add the pure room-link note builder and the single-key
      (`ogAlertId`) idempotency-fold helper `alreadyLinked(events,
      ogAlertId)` to `libs/integrations/src/opsgenie-note.ts` per
      data-model.md
- [ ] T005 Export the new symbols from `libs/integrations/src/index.ts`
      (depends on T002–T004)
- [ ] T006 [P] Unit tests for the note builder, event guard, and
      `alreadyLinked` in `libs/integrations/test/opsgenie-note.spec.ts`
      (depends on T002–T004)
- [ ] T007 Implement `OpsgenieWriteAdapter` skeleton in
      `apps/core-api/src/remediation/opsgenie-write.adapter.ts`
      implementing the existing `WriteAdapter` interface, `supports()`
      returning true for `opsgenie.alert.acknowledge`/`.close` — no
      `execute()` body yet (depends on T003)
- [ ] T008 Register `OpsgenieWriteAdapter` in the existing
      `RemediationService`'s adapter list, alongside
      `AwsRemediationAdapter` (depends on T007)
- [ ] T009 [BLOCKED: #207] Implement `OpsgenieNoteService` skeleton in
      `apps/core-api/src/triggers/opsgenie-note.service.ts`: subscribe to
      whatever event or write path story #207 ends up emitting when it
      inserts an `opsgenie_alert_links` row (that path does not exist yet
      on `dev` — only the migration and the inbound webhook's trust
      boundary are shipped) — no draft logic yet (depends on T005)

**Checkpoint**: Foundational types, pure logic, and adapter/service wiring
exist; no user-visible behavior yet.

## Phase 3: User Story 1 - Acknowledge or close the linked Opsgenie alert (P1) 🎯 MVP

**Goal**: A room member can propose, and a human can approve, an
acknowledge or close action against a linked Opsgenie alert — sent exactly
once, fails closed without the write credential, refused at propose time
with no linked alert.

**Independent Test**: Propose "acknowledge" on a linked incident, approve,
confirm exactly one send. Propose on an unlinked incident, confirm refusal.

- [ ] T010 [US1] In `RemediationService`'s propose path, add the
      linked-alert lookup against `opsgenie_alert_links` for
      `opsgenie.alert.acknowledge`/`.close` proposals; refuse at propose
      time with an honest reason when no linked alert exists (spec FR-003)
- [ ] T011 [US1] Implement `OpsgenieWriteAdapter.execute()` for
      `acknowledge`/`close`: resolve `writeApiKey` (T003), call Opsgenie's
      alert-action API, return `AdapterResult` (success or honest failure)
      (spec FR-001, FR-002)
- [ ] T012 [US1] When `writeApiKey` is not configured, `execute()` returns
      an honest `AdapterResult{ok:false, reason:'not-configured'}` rather
      than attempting the call (spec FR-006)
- [ ] T013 [US1] Integration test in a new
      `apps/core-api/test/integration/opsgenie-write.integration-spec.ts`:
      propose→approve→send exactly once for `acknowledge` (spec SC-001)
- [ ] T014 [US1] Integration test: propose→approve→send exactly once for
      `close` (spec SC-001)
- [ ] T015 [US1] Integration test: propose on an incident with no linked
      Opsgenie alert → refused at propose time, no pending proposal
      created (spec SC-002)
- [ ] T016 [US1] Integration test: an approved-and-sent proposal, retried,
      is not sent a second time — reusing `libs/remediation`'s existing
      at-most-once guard (spec FR-004)
- [ ] T017 [US1] Integration test: `writeApiKey` not configured → honest
      `not-configured` outcome, zero Opsgenie API calls (spec SC-004)

**Checkpoint**: Story 1 fully functional and independently
testable/shippable — this alone delivers the epic's core "system of
engagement" value for Opsgenie.

## Phase 4: User Story 2 - Room link added as an Opsgenie alert note (P2)

**Goal**: A newly linked Opsgenie alert gets a one-time room-link note,
simulated by default and approval-gated when real egress is on.

**Independent Test**: Link an alert, confirm a note draft (simulated or
approval-gated per egress mode); re-link, confirm no second draft.

- [ ] T018 [BLOCKED: #207] [US2] In `OpsgenieNoteService`, on a new
      `opsgenie_alert_links` row, build the room-link note (T004) and
      check `alreadyLinked` before proceeding (spec FR-008)
- [ ] T019 [BLOCKED: #207] [US2] Wire the simulated-egress path: when
      `IntegrationsService.isRealEgress(slug)` is false, append
      `opsgenie.note.linked{outcome:{status:'simulated'}}`, no Opsgenie
      call (spec FR-007)
- [ ] T020 [BLOCKED: #207] [US2] Wire the real-egress path: draft through
      the same `libs/remediation` propose→approve→send mechanism as T011
      (following `061-pd-writeback-notes`'s precedent of gating every
      note, including a single link note, through the approval gate — not
      a lightweight direct-send shortcut) and record
      `approval-pending`/`sent`/`failed` accordingly (spec FR-007, FR-010)
- [ ] T021 [BLOCKED: #207] [P] [US2] Integration test: link event, real
      egress off → exactly one simulated `opsgenie.note.linked` event
      (spec SC-003)
- [ ] T022 [BLOCKED: #207] [US2] Integration test: repeated/duplicate link
      event → no second note event (spec SC-003, FR-008)
- [ ] T023 [BLOCKED: #207] [US2] Integration test: link event, real egress
      on + credential configured → approval-gated → approved → sent
      (spec SC-003)

**Checkpoint**: Both user-facing stories complete.

## Phase 5: User Story 3 - Isolated enough to delete cleanly at EOL (P1)

**Goal**: Verify, structurally, that every Opsgenie-write file this story
added is independently deletable.

**Independent Test**: Enumerate the file set; confirm none is referenced
from a PagerDuty-specific or shared (non-Opsgenie) file.

- [ ] T024 [US3] Add a structural test asserting `opsgenie-write.adapter.ts`,
      `opsgenie-note.service.ts`, and `opsgenie-note.ts` are imported only
      from their own registration points (`RemediationService`,
      `TriggersModule`) and never from any PagerDuty-specific file or from
      `061-pd-writeback-notes`'s `pd-note-mirror.ts`/`pd-note-mirror.service.ts`
      (spec FR-009, SC-005)
- [ ] T025 [US3] Document, in a short comment block at the top of
      `opsgenie-write.adapter.ts`, exactly which files/lines to remove at
      EOL (this file, `opsgenie-note.service.ts`, `opsgenie-note.ts`, the
      `writeApiKey` field in `opsgenie-adapter.ts`, and the two
      registration lines) — a removal checklist for whoever does the 2027
      deletion, not a runtime mechanism

**Checkpoint**: All three user stories complete; ack/close actions and the
room-link note are both two-gated and independently deletable.

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T026 [P] `apps/web`: add `opsgenie.alert.acknowledge`/`.close` to the
      existing remediation-proposal action-type picker (feature 007/027
      pattern) — UI-only, no new route
- [ ] T027 Run every scenario in `quickstart.md` locally end to end and
      confirm all pass, including the deletability check
- [ ] T028 [P] Structural test asserting `OpsgenieWriteAdapter` never reads
      any Opsgenie config key other than `writeApiKey` (in particular,
      never a pre-existing or future Opsgenie read-only credential field)
      — mirroring story #214's equivalent guard for `writeApiToken` (spec
      FR-005, Constitution Principle II). Surfaced as a coverage gap during
      this feature's own `/speckit.analyze` pass and closed here.

## Dependencies & Execution Order

- **Phase 1 → Phase 2**: strictly sequential, blocks every user story.
- **Phase 3 (US1)** is the MVP slice — independent of Phase 4/5, ships on
  its own once T010–T017 land.
- **Phase 4 (US2)** depends on Phase 2 (T002/T004) **and on story #207's
  alert-linking write path landing** (T009, T018–T023 all carry
  `[BLOCKED: #207]`) — it is not independent of Phase 3 in the way US1 is,
  since it has nothing to react to until #207 ships.
- **Phase 5 (US3)** is a verification pass over the output of Phases 2–4 —
  sequenced last because it needs the other files to exist to check
  against, but its own work (T024–T025) is mechanical, not feature logic.
- **Phase 6** depends on all prior phases.

## Parallel Execution Examples

Within Phase 2: T002, T003, T004 can proceed in parallel (different files/
regions); T006 (unit tests) starts once T002–T004 land.

Within Phase 3: T013, T014, T015 (independent integration test cases) can
run in parallel once T010–T012 land.

## Implementation Strategy

**MVP = User Story 1 only** (ack/close actions). Delivers the epic's core
bidirectional-control value for Opsgenie without the note (US2) or the
formal deletability verification (US3) — though US3's constraint (no
shared abstraction with PagerDuty's adapter) should be honored from T007
onward regardless of when T024 itself runs, since retrofitting isolation
after the fact is exactly the coupling User Story 3 exists to prevent.

**Incremental delivery**: Phase 3 (US1) → Phase 4 (US2) → Phase 5 (US3
verification) → Phase 6.
