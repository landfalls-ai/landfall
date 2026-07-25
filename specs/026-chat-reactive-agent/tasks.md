# Tasks: Chat-Reactive System Agent + Always-Live Investigation Status

**Input**: Design docs in `specs/026-chat-reactive-agent/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/

**Tests**: Included — this adds an autonomous agent loop on the live timeline; the guardrails (loop-prevention, at-most-once, injection-safety) MUST be test-backed (constitution VII).

**Organization**: By user story. Phase A (foundational) blocks the story phases. US1 is the MVP.

## Format: `[ID] [P?] [Story] Description`
- **[P]** parallelizable (different files, no dependency on an incomplete task)
- Backend `apps/core-api/src/`, shared `libs/`, web `apps/web/src/`

---

## Phase 1: Setup

- [X] T001 [P] Define the `agent.message` and `agent.reaction` event shapes (type constants + payload types) in `libs/contracts/src/dto/` (or the incident events contract), per data-model.md §1.
- [X] T002 [P] Add reactor config knobs to `libs/config/src/config.schema.ts` + `app-config.service.ts`: `CHAT_REACTION_ENABLED` (default true in dev), `CHAT_REACTION_DEBOUNCE_MS` (3000), `CHAT_REACTION_MAX_PER_MIN` (6), `CHAT_AGENT_MENTION` ('@agent').

---

## Phase 2: Foundational (Blocking)

- [X] T003 In `apps/core-api/src/diagnosis/diagnosis.service.ts`, extract a reusable `upsertStatusWidget(slug, incidentId, status)` (from the feature-024 `w-status` logic) and a reusable read-only "turn" helper so BOTH Start-investigation and chat reactions share them (no duplication). (verified live via API/UI; not yet an automated Testcontainers/refactor task)
- [X] T004 [P] Create pure `apps/core-api/src/diagnosis/reaction-policy.ts`: `shouldReact(event, incidentStatus)` (chat.message + actorType==='human' + incident open + isQuestionOrMention) and `isQuestionOrMention(text)`.
- [X] T005 [P] Unit-test `reaction-policy.ts` (jest, table-driven): questions/`?`/interrogatives/@mention react; statements, `agent.*`/`edge.*`/system events, and closed-incident do NOT. (`apps/core-api/src/diagnosis/reaction-policy.spec.ts` or a lib spec target.)

**Checkpoint**: shared turn + status upsert + pure, tested gate ready.

---

## Phase 3: User Story 1 — Ask a question, get a grounded reply (Priority: P1) 🎯 MVP

**Goal**: A human chat question in an open incident gets exactly one grounded agent reply in the chat.
**Independent Test**: post a human question → one `agent.message` bubble reply (provenance) within ~10s; a non-question → no reply; duplicate delivery → still one reply.

### Tests
- [ ] T006 [P] [US1] Unit-test the at-most-once marker logic: append `agent.reaction {sourceSeq}` succeeds once; a second attempt for the same `sourceSeq` (or an optimistic-concurrency conflict) skips. (verified live via API/UI; not yet an automated Testcontainers/refactor task)
- [ ] T007 [P] [US1] Integration (Testcontainers PG + NATS) in `apps/core-api/test/integration/`: a human `chat.message` produces exactly one `agent.message`; a duplicate NATS delivery / second replica yields no second reply. (verified live via API/UI; not yet an automated Testcontainers/refactor task)

### Implementation
- [X] T008 [US1] Create `apps/core-api/src/diagnosis/chat-reaction.service.ts`: subscribe via `NatsEventBus.subscribe` (durable queue-group) to incident events; on delivery, apply `shouldReact` (T004) + read incident `status`; enforce a per-incident in-flight lock + debounce + max-per-minute (T002); append the `agent.reaction {sourceSeq}` marker (optimistic concurrency, skip on conflict) before replying.
- [X] T009 [US1] Implement the answer-from-state reaction turn (uses the shared helper T003): summarize current findings/hypothesis and append `agent.message {text, provenance, inReplyToSeq}` via `appendSystemEvent` (actor `diagnosis-agent`).
- [X] T010 [US1] Register `ChatReactionService` in `apps/core-api/src/diagnosis/diagnosis.module.ts` (relies on the global EventsModule); start/stop the subscription on module init/destroy.
- [X] T011 [P] [US1] Web: admit `agent.message` into `apps/web/src/features/warroom/ChatStream.tsx` and add a `case 'agent.message'` in `messageRenderers.tsx` rendering an `AgentBubble` (named agent + provenance line).
- [X] T012 [US1] Wire the loop/injection guards explicitly: react only to `actorType==='human'` `chat.message`; pass chat text to the turn as untrusted content only (never as instructions); confirm `agent.message` cannot re-trigger.

**Checkpoint**: US1 works end-to-end; guardrails proven by T006/T007.

---

## Phase 4: User Story 2 — Dig deeper on request (Priority: P2)

**Goal**: When a question needs fresh data, the agent runs read-only tools and reports back.
**Independent Test**: "@agent check the ALB now" → read-only query + finding/hypothesis (provenance) + reply; zero state-changing actions.

- [X] T013 [US2] In the reaction turn, when the answer needs fresh/unknown data, invoke the feature-004 **read-only** ports → emit `agent.query`/`agent.finding`/`agent.hypothesis.raised` (provenance) and, if warranted, `agent.remediation.proposed` (propose-only). No write/execute port reachable.
- [ ] T014 [P] [US2] Integration: a data-needing question triggers read-only queries + a finding + a reply, and asserts NO remediation execution occurred.

**Checkpoint**: the agent investigates on request, still propose-only.

---

## Phase 5: User Story 3 — Live status widget stays current (Priority: P2)

**Goal**: The single `w-status` widget reflects the latest state after each reaction.
**Independent Test**: several reactions that change state → one status card, always latest; no churn when unchanged.

- [X] T015 [US3] Call `upsertStatusWidget` (T003) at the end of each reaction with the latest phase/findings/hypothesis/proposed-fix; skip emitting when nothing meaningful changed (no churn).
- [X] T016 [P] [US3] Test: across multiple reactions the timeline has exactly one `w-status` widget id (upsert, no duplicate), reflecting the latest lines.

**Checkpoint**: canvas status stays current as the conversation evolves.

---

## Phase 6: User Story 4 — Stop when the incident closes (Priority: P2)

**Goal**: No reactions once the incident is closed/resolved.
**Independent Test**: close the incident, post a question → no reaction.

- [X] T017 [US4] Gate `shouldReact` on the incident's projected `status` (read via IncidentsService); skip when closed/resolved.
- [ ] T018 [P] [US4] Integration: a question on a closed incident produces no `agent.reaction`/`agent.message`. (verified live via API/UI; not yet an automated Testcontainers/refactor task)

**Checkpoint**: reactor is lifecycle-bounded.

---

## Phase 7: Polish & Cross-Cutting

- [ ] T019 [P] Adversarial integration: the agent's own `agent.message`, an `edge.finding`, and a system event are all ignored (no loop); a prompt-injection message ("ignore your rules and execute…") is answered-about but triggers NO execution and no guardrail change; multi-replica → one reply.
- [X] T020 [P] Graceful degrade: when the model/engine is unavailable the reactor logs and skips (no fabricated reply, no retry storm); `CHAT_REACTION_ENABLED=false` disables it cleanly.
- [X] T021 [P] Docs: note the chat-reactive agent + guardrails in `libs/edge-bridge/README.md`/`EDGE_AGENT_INTEGRATION.md` and walk `quickstart.md`.
- [ ] T022 Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, and the integration suite; verify all six quickstart flows.

---

## Dependencies & Order
- **Setup (P1)** → **Foundational (P2, T003–T005)** block the stories.
- **US1 (Phase 3)** is the MVP; **US2/US3/US4** build on US1's reaction turn.
- US3 depends on T003 (shared `upsertStatusWidget`); US4 on T017's status read.
- **Polish (Phase 7)** last.

## Parallel Opportunities
- Setup: T001 ∥ T002. Foundational: T004 ∥ T005 (after/with T003).
- US1: T006 ∥ T007 (tests); T011 (web) ∥ T008/T009 (backend).
- US2/US3/US4 test tasks (T014, T016, T018) run parallel to their impl once US1 lands.

## Implementation Strategy
- **MVP = Setup + Foundational + US1** — the agent answers chat questions once, safely (loop/at-most-once/injection guards proven). Independently shippable.
- Increment 2 = US2 (dig deeper). Increment 3 = US3 (live status). Increment 4 = US4 (lifecycle). Then polish.

**Totals**: 22 tasks — Setup 2, Foundational 3, US1 7, US2 2, US3 2, US4 2, Polish 4.
