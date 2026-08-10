---

description: "Task list for feature 055: Page Acknowledgement"
---

# Tasks: Page Acknowledgement

**Input**: Design documents from `/specs/055-page-acknowledgement/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/page-acknowledgement.md, quickstart.md

**Tests**: Included — this feature's testability is a named acceptance criterion (idempotency,
actor-verification), not optional polish.

**Organization**: Tasks are grouped by user story (P1, P2, P3 from spec.md).

## No blocking dependency

Verified 2026-08-07: `libs/oncall/src/` (events.ts, join-state.ts, paging.ts, types.ts) and
`apps/core-api/src/oncall/` (`oncall.controller.ts` — base route
`o/:slug/incidents/:incidentId/oncall`, session-guarded, with existing `join-states` GET and
`page` POST endpoints; `oncall.service.ts`) all already exist and are unmodified by any other
in-flight story. Unlike #054, none of this story's tasks are blocked — sibling stories #210
(escalation timer) and #211 (standing pre-approval) depend on *this* story's
`oncall.page.acknowledged` event, not the other way around.

## Format: `[ID] [P?] [Story] Description`

## Path Conventions

Single project (NestJS monorepo) — `libs/oncall/src/`, `apps/core-api/src/oncall/`,
`apps/core-api/src/edge/` (pattern reference only), `apps/core-api/test/integration/`.

---

## Phase 1: Setup

- [ ] T001 Read `apps/core-api/src/edge/edge-join.controller.ts` and
      `apps/core-api/src/edge/edge-share.service.ts` in full as the concrete pattern reference
      for T007-T009 (unauthenticated single-use ticket controller + mint/verify service) —
      no code change, this is a grounding task before writing the new controller/service.

**Checkpoint**: Ready to implement.

---

## Phase 2: Foundational

**Purpose**: The event type + pure ack-decision logic every user story's endpoints depend on.

- [ ] T002 In `libs/oncall/src/events.ts`: add `pageAcknowledged: 'oncall.page.acknowledged'` to
      `ONCALL_EVENT_TYPES`, add it to the `OnCallEventType` union (automatic via
      `keyof typeof`), update `isOnCallEvent()`'s equality chain, and add an
      `acknowledgedEvent(responderId, resolutionSeq, channel, at)` builder returning
      `{type, payload: {responderId, resolutionSeq, channel, at}}` per data-model.md.
- [ ] T003 [P] In `libs/oncall/src/types.ts`: widen `JoinStatus` to
      `'not-joined' | 'acknowledged' | 'joined-present' | 'joined-left'` (data-model.md).
- [ ] T004 Create `libs/oncall/src/ack.ts`: a pure function
      `resolveAckState(existingAckEvents: {responderId,resolutionSeq}[], responderId: string, currentResolutionSeq: number): boolean`
      implementing the round-scoped "already acknowledged for the current round" check
      (research.md R2/R4) — no I/O, takes events as data.
- [ ] T005 In `libs/oncall/src/join-state.ts`: change `joinStates(roster, presence)` to
      `joinStates(roster, presence, ackedResponderIds: Set<string>)`; in `statusFor`, when
      `entries.length === 0` (today's `'not-joined'` branch) check `ackedResponderIds.has(responderId)`
      and return `'acknowledged'` instead of `'not-joined'` when true — presence-derived states
      (`'joined-present'`/`'joined-left'`) are otherwise untouched, preserving precedence
      (research.md R3).
- [ ] T006 [P] Unit tests for T002/T004/T005 in `libs/oncall/src/*.spec.ts` (or the existing
      test file pattern for this lib): event builder round-trips through `isOnCallEvent`;
      `resolveAckState` correctly excludes a stale round's ack (data-model.md's round-scoping);
      `joinStates` reports `'acknowledged'` only when un-joined AND acked for the current round,
      and reports `'joined-present'`/`'joined-left'` unchanged when both join and ack data exist
      (precedence rule).

**Checkpoint**: Foundational logic complete and unit-tested; both endpoint-facing user stories
can now be built on top of it.

---

## Phase 3: User Story 1 - Acknowledge from the Slack DM (Priority: P1) 🎯 MVP

**Goal**: A paged responder can click a link in their Slack DM and have it recorded, once, as an
`oncall.page.acknowledged` event (spec.md US1, FR-001/FR-002/FR-004/FR-005/FR-006).

**Independent Test**: Mint a ticket, redeem it via the new endpoint, assert exactly one event;
redeem again, assert still exactly one; redeem a ticket for the wrong responder, assert zero
events and a rejection.

- [ ] T007 [US1] Create `apps/core-api/src/oncall/ack-ticket.service.ts`: mint a signed,
      short-lived (24h, per research.md R1) JWT via `jose` with a dedicated audience (e.g.
      `landfall-oncall-ack-ticket`, mirroring `EDGE_TICKET_AUDIENCE`'s naming in
      `apps/core-api/src/edge/edge-share.service.ts`) carrying `{incidentId, responderId,
      resolutionSeq}`; a `verifyAckTicket(token)` counterpart that checks signature, audience,
      and expiry and returns the claims or throws.
- [ ] T008 [US1] Extend `libs/oncall/src/paging.ts`'s `buildPagingNotification` (or add a sibling
      helper) to accept a minted ack link URL and include it in the Slack DM body alongside the
      existing dashboard link and onboarding snippet — reuse `escapeUntrusted` for any
      interpolated text, per the file's existing safety pattern.
- [ ] T009 [US1] Create `apps/core-api/src/oncall/ack-redeem.controller.ts`
      (`@Controller('o/:slug/incidents/:incidentId/oncall/ack')`, **no** `SessionAuthGuard` —
      mirrors `edge-join.controller.ts`'s unauthenticated-by-design redemption route, since the
      whole point is a responder who has no session yet): `GET :ticket` — verify via T007,
      confirm `responderId` matches the currently-paged responder for that `resolutionSeq`
      (reject otherwise, FR-006), check via T004 whether already acknowledged (if so, return the
      same success response with zero new event — FR-004), else append the event via T002's
      builder and return success.
- [ ] T010 [US1] Wire `AckTicketService` and `AckRedeemController` into
      `apps/core-api/src/oncall/oncall.module.ts`.
- [ ] T011 [US1] Testcontainers integration tests in
      `apps/core-api/test/integration/oncall-acknowledgement.integration-spec.ts`: valid
      redemption → exactly one event; repeat redemption → still exactly one (no duplicate,
      success response both times); wrong-responder ticket → rejected, zero events; expired
      ticket → rejected, zero events.

**Checkpoint**: US1 independently delivers the primary, lowest-friction ack path and is fully
demonstrable/testable on its own.

---

## Phase 4: User Story 2 - Acknowledge from the room (Priority: P1)

**Goal**: A responder already present in the room can acknowledge without touching Slack
(spec.md US2, FR-001/FR-003/FR-004/FR-009/FR-010).

**Independent Test**: With a session-authenticated, actually-paged responder, call the new room
endpoint and assert the same event/idempotency behavior as US1, with zero Slack involvement;
separately assert Slack-then-room and room-then-Slack each still yield exactly one event.

- [ ] T012 [US2] Add `ack(slug, incidentId, req)` to `apps/core-api/src/oncall/oncall.service.ts`:
      resolve the authenticated identity (session `sub`/`email`) to a paged responder using the
      same correlation approach `join-state.ts`'s `matches()` already uses (Slack handle, email,
      display name); reject if the authenticated identity is not the currently-paged responder
      for the current round (FR-006); otherwise run the same already-acknowledged check (T004)
      and append-if-needed (T002) as the Slack path.
- [ ] T013 [US2] Add `@Post('ack')` to `apps/core-api/src/oncall/oncall.controller.ts` (inside
      the existing session-guarded controller, alongside `page`/`join-states`), calling
      `oncall.ack(slug, incidentId, req)` from T012 — no request body needed, responder comes
      from the session (prevents acking on someone else's behalf, per contracts.md).
- [ ] T014 [US2] Extend `oncall-acknowledgement.integration-spec.ts` (T011's file): authenticated,
      actually-paged responder hitting `POST .../oncall/ack` appends exactly one event; a
      session-authenticated but NOT-paged user is rejected with zero events; a responder who
      acks via the Slack endpoint (T009) and then calls the room endpoint (or vice versa) for the
      same round still produces exactly one total event and no error on the second call
      (FR-009/FR-010).

**Checkpoint**: US2 independently delivers the room ack surface; combined with US1, both
required ack paths (per the story's acceptance criteria) exist.

---

## Phase 5: User Story 3 - Acknowledgement visible in join-states, resets per round (Priority: P2)

**Goal**: `join-states` reflects acknowledgement as a distinct, correctly-precedenced,
round-scoped state (spec.md US3, FR-007/FR-008; data-model.md's `joinStates()` extension).

**Independent Test**: Fixture a roster with one acked-only, one acked-then-joined, and one
untouched responder; assert three distinct reported states; re-resolve to a new round and assert
the previously-acked (but not rejoined) responder reverts to `'not-joined'`.

- [ ] T015 [US3] Update `OnCallService.getJoinStates(slug, incidentId)`
      (`apps/core-api/src/oncall/oncall.service.ts`) to read `oncall.page.acknowledged` events
      for the incident's *current* `resolutionSeq` (per T004/research.md R4), build the
      `ackedResponderIds` set, and pass it into `joinStates()` (T005's new third parameter).
- [ ] T016 [US3] Grep every existing consumer of `JoinStatus`/`getJoinStates`/`joinStates()`
      outside `libs/oncall` (web UI components, the manager-brief projection from feature 042 if
      it reads join-state, any MCP tool surface) and update each to handle `'acknowledged'`
      explicitly rather than falling through a default/unhandled case (contracts.md's Join-state
      contract) — file list and specific edits determined by the grep result at task time.
- [ ] T017 [US3] Extend `oncall-acknowledgement.integration-spec.ts`: `GET .../oncall/join-states`
      reflects `'acknowledged'` for an acked-not-joined responder, `'joined-present'` for an
      acked-and-joined responder (precedence), and — after resolving a new on-call round via
      the existing `resolve` endpoint — the prior round's acknowledgement no longer appears as
      `'acknowledged'` for that responder (SC-004).

**Checkpoint**: US3 independently delivers the visible payoff; all three user stories together
satisfy the full story.

---

## Phase 6: Polish & Cross-Cutting

- [ ] T018 [P] Run the full existing `libs/oncall` unit suite and any existing
      `apps/core-api/test/integration/oncall*.integration-spec.ts` and confirm both pass
      unmodified (no regression to feature 028's paging/resolve/channel behavior).
- [ ] T019 Manually walk `quickstart.md` §3 (Slack DM link) against a local `dev:up` environment
      and record the result in the implementation PR description.

---

## Dependencies & Execution Order

- **Phase 1 (Setup)**: No dependencies.
- **Phase 2 (Foundational)**: Depends on Phase 1's grounding read (T001); T002-T006 have no
  external blockers and can start immediately after.
- **US1 (P1)**: Depends on Phase 2 (T002/T004 specifically). T007-T011 are otherwise
  self-contained.
- **US2 (P1)**: Depends on Phase 2 (T002/T004); independent of US1's controller/service code,
  though T014's cross-path test depends on both US1 and US2 being implemented.
- **US3 (P2)**: Depends on Phase 2 (T005) and benefits from US1/US2 existing (to have real ack
  events to project), but T015-T016's core logic could technically be built and unit-tested
  against T006's fixtures alone if sequencing required it.
- **Polish**: After all user stories.

## Parallel Execution Examples

Within Phase 2, once T001 completes: T002, T003 can run in parallel (different files); T004
depends on nothing but is logically sequenced after T002 for narrative clarity; T005 depends on
T003 (needs the widened `JoinStatus`).

Once Phase 2 completes: US1 (T007-T011) and US2 (T012-T014, once US1's T002/T004 exist) can
largely proceed in parallel — T012/T013 do not touch any file T007-T010 touch.

## Implementation Strategy

**MVP = US1 alone** (the Slack-DM ack path) — independently valuable and independently
demonstrable per the story's own framing. US2 (room ack) ships next since both are P1 and named
together in the story's acceptance criteria; ship together if convenient, US1-first if not. US3
(join-state visibility) is the P2 finishing touch that makes US1/US2's work observable outside
the raw timeline.
