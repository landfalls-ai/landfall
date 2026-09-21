# Tasks: War-Room Chat and Context Upgrade

**Input**: Design documents from `/specs/20260921-101054-war-room-chat-context/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/

**Tests**: included. The constitution (Principle VII) requires test-backed delivery; every
projection, renderer and policy gets a unit spec, each phase gets one integration or harness
check.

**Organization**: four phases, one per user story, each one PR to `dev`. Phase 0 holds the
foundations every phase needs. Tasks are ordered so a phase can be implemented and merged on its
own.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1 readability, US2 composer, US3 scope, US4 memory and change

---

## Phase 0: Foundations (shared by every phase)

- [x] T001 [P] Add `libs/contracts/src/dto/room-events.ts` with the zod schemas from
      `contracts/events.md` (all twelve payloads, `ChatMessagePayload` additive fields,
      `AgentStepPayload`, `AgentRunStartedPayload` additions, `IncidentTriggeredLinks`), export it
      from `libs/contracts/src/index.ts`.
- [x] T002 [P] Widen `HUMAN_ONLY_EVENT_TYPES` in `libs/contracts/src/dto/incidents.ts` with the
      eight human-only types; update `libs/contracts/test/human-only-events.spec.ts` and
      `apps/core-api/src/incidents/incidents-human-only-events.spec.ts`.
- [x] T003 [P] Add `--hue-1..4` to all three theme blocks of `libs/warroom-ui/src/ds/tokens.css`
      (from `--viz-1`, `--viz-2`, `--viz-5`, `--viz-7`); rewrite
      `libs/warroom-ui/src/warroom/agentColor.ts` to return `var(--hue-N)` and drop
      `DIAGNOSIS_AGENT_COLOR`; update its test.
- [x] T004 [P] Add `libs/warroom-ui/src/lib/confidence.ts` (`confidenceLevel`, the five-value
      ladder, numeric and `low|medium|high` inputs) with `confidence.test.ts`.
- [x] T005 [P] Add `libs/warroom-ui/src/lib/projections/{runs,threads,reactions,unread}.ts`
      (pure folds over `IncidentEvent[]`) with tests.
- [x] T006 [P] Add `libs/context-frame/src/attachments.ts` (`projectAttachments`,
      `projectListening`, `latestSteer`) with tests; extend `ContextFrame` in
      `libs/context-frame/src/types.ts` with `attachments`, `instructions`, `listening`, `focus`;
      thread them through `AssembleFrameOptions`/`assembleFrame` in `brief.ts`.
- [x] T007 [P] Register every new event type in `libs/context-frame/src/delta.ts`
      (`SUBSTANTIVE_TYPES` and the routine set per `contracts/events.md`) with a test asserting no
      new type hits the fall-through.
- [x] T008 [P] Map the new types in `libs/product-analytics/src/map-timeline-event.ts`.
- [x] T009 Migration `libs/persistence/prisma/migrations/0068_war_room_context/migration.sql`
      and `schema.prisma`: `org_instruction_versions`, `related_incident_judgments`,
      `memory_proposal_decisions`, `org_memory_entries.expires_at`,
      `organizations.chat_question_grace_ms`; RLS `tenant_isolation` policy on each new table;
      `pnpm nx run persistence:db:generate`.
- [x] T010 [P] Widen `NarrationEvent` with `kind: 'step'` + `text` in
      `apps/core-api/src/diagnosis/agent-ports.ts` and `libs/diagnosis-agent/src/ports.d.mts`;
      map `step` → `agent.step` in `diagnosis.service.ts` and `chat-reaction.service.ts`
      narration ports.
- [x] T011 [P] Add `limit` and `beforeSeq` to `GET …/events` in
      `apps/core-api/src/incidents/incidents.controller.ts` (applied after `visibleTo`), zod query
      schema in `libs/contracts/src/dto/incidents.ts`, unit spec.
- [x] T012 Add `POST …/events` payload validation for the new types (lookup by `type` into the
      room-events schemas; unknown types unchanged) in `incidents.controller.ts`; spec.

**Checkpoint**: contracts compile, projections tested, migration applied locally.

---

## Phase 1: User Story 1 — Read the room at a glance (P1)

**Goal**: one row anatomy, roster with real presence, run progress row, header fix.
**Independent Test**: quickstart Phase 1 steps; harness checks `run-progress-row` and
`no-percentage-rendered`.

### Presence (FR-001, FR-002)

- [x] T013 [US1] `EdgeService.touchWebPresence(tenantId, incidentId, user, tabId)` and
      `markWebAway` in `apps/core-api/src/edge/edge.service.ts`; routes
      `POST presence/heartbeat` and `POST presence/leave` in `edge.controller.ts`; unit spec with
      the in-memory room state fake.
- [x] T014 [US1] Client: `heartbeatPresence`/`leavePresence` in
      `libs/warroom-ui/src/api/warroom.ts`; `useLiveRoom.ts` calls heartbeat every 30 s and
      `sendBeacon` leave on `pagehide`, through a `WarRoomHost` capability that the Edge host
      leaves undefined (`libs/warroom-ui/src/host.ts`).
- [x] T015 [US1] Integration spec `apps/core-api/test/integration/web-presence.integration-spec.ts`:
      heartbeat → `GET presence` shows the member as present; leave → away.

### Rows and anatomy (FR-004..FR-008, FR-010)

- [x] T016 [US1] `libs/warroom-ui/src/warroom/markdownNodes.tsx`: `marked.lexer` → restricted
      React nodes per research R2; `markdownNodes.test.tsx` covering html-token escaping,
      link scheme filtering, fenced code, fallbacks for table/image/def tokens.
- [x] T017 [US1] Rewrite `messageRenderers.tsx` row components: `HumanRow` (left-aligned, round
      initials in hue), `AgentRow` (square mark on `--ac`, headline, `ConfidenceChip`,
      `CitationChips`, collapsed `HowIGotHere` containing `renderQueryGroup`, `Fold` at 12 lines),
      `ExternalAgentRow` (square ◆ in owner hue, `via <host>`), `SystemLine` unchanged; delete
      `HumanBubble`/`AgentBubble`/`EdgeBubble`; percentages removed from hypothesis rendering.
- [x] T018 [US1] `CitationChips`: query chip hover (matching `agent.query` row via
      `coalesceQueries`) and click → canvas focus callback prop; code chip → permalink; memory
      chip → Grandbo entry link. Test string-rendered output.
- [x] T019 [US1] `RunProgressRow.tsx` from `projections/runs.ts`; `ChatStream.tsx` folds
      `agent.run.started`…`concluded|gaveup` + `agent.step` into it, removes the typing line
      (`.wr-typing`), collapses consecutive `AutoReplyLine` failures into one row with retry.
- [x] T020 [US1] `ChatStream.filterChatEvents` allow-list and `FLAGGABLE` for `agent.step`,
      `beacon.listening.changed`; `authorKey.ts` rows for the new agent types; update
      `ChatStream.filterChatEvents.test.ts`, `messageRenderers.test.tsx`, `authorKey.test.ts`.
- [x] T021 [US1] `warroom.css`: remove `.wr-msg--human { flex-direction: row-reverse }` and the
      human bubble fill; add `.wr-row`, `.wr-avatar--round/--square`, `.wr-chip*`, `.wr-fold`,
      `.wr-run*` classes; `.wr-header { flex: none }` (FR-011); assert the header rule in
      `WarRoomHeader.test.tsx`.

### Roster (FR-001, FR-003)

- [x] T022 [US1] `GET …/context/sources` in new
      `apps/core-api/src/incidents/room-context.controller.ts` + `room-context.service.ts`
      (attachments projection, memory-in-play count from citations, connected integrations,
      repo mappings for the incident entity, listening fold); register in the incidents module;
      spec.
- [x] T023 [US1] `RosterStrip.tsx` replacing `PresenceStrip` in `RoomPanel.tsx` and absorbing
      `CrewFilter`'s roster line: people with presence dots, Beacon state from `runs.ts`, external
      agents named after owner, Sources group, "Beacon is listening" toggle appending
      `beacon.listening.changed`; `useRoomSources.ts`; tests.
- [x] T024 [US1] Runner emits `step` narration before each tool call in
      `libs/diagnosis-agent/src/tools.mjs` (one line per tool, ≤ 200 chars).

### Verification

- [x] T025 [US1] Harness checks `libs/diagnosis-agent/local-harness/checks/run-progress.ts` and
      `no-percentage.ts`, wired in `local-harness/index.ts`.
- [x] T026 [US1] Run `pnpm nx run warroom-ui:test`, `context-frame:test`, `core-api:test`,
      typecheck; screenshot the room at 1100 px (header visible) and in both themes.

**Checkpoint**: PR 1 to `dev`.

---

## Phase 2: User Story 2 — Talk to each other in the room (P2)

**Goal**: composer affordances, replies, reactions, unread, search, pagination, addressing policy.
**Independent Test**: quickstart Phase 2; collab plays `reactions-visible-to-agents`,
`beacon-quiet-on-room-talk`.

### Composer (FR-012..FR-015, FR-018)

- [x] T027 [US2] `Composer.tsx`: `<textarea>` with Enter-sends / Shift+Enter newline, reply
      state (`inReplyToSeq`), paste handler → `POST …/artifacts` (base64) → `attachments[]` on
      the message; `MentionPicker.tsx` over people, Beacon, joined agents (US3 adds entities);
      tests.
- [x] T028 [US2] `useComposer.ts`: `expectedSeq` from the TanStack cache, optimistic echo row
      (`pending: true`) reconciled on the pushed event, retry only on 409 with `sinceSeq` refetch;
      spec.
- [x] T029 [US2] `useIncidentEvents.ts`: initial `limit=200`, "load older" with `beforeSeq` on
      scroll-top, merge by seq; spec.

### Replies, reactions, unread, search (FR-015..FR-017, FR-019)

- [x] T030 [US2] `ChatStream.tsx`: thread runs from `projections/threads.ts` (indented, fold
      after 5), reaction pills from `projections/reactions.ts` with hover actions appending
      `chat.reaction`, unread divider from `projections/unread.ts` + `localStorage` last-seen,
      day separators, jump-to-latest button; tests.
- [x] T031 [US2] `pin` reaction → Context-tab lifecycle entry: `ContextItemKind` in
      `libs/vetting/src/types.ts`, fold in `libs/warroom-ui/src/governance/ContextView.tsx`;
      test.
- [x] T032 [US2] Room search box in `RoomPanel.tsx` calling `GET …/edge/context/search?q=`
      (member session), results jump to seq; test.

### Addressing policy (FR-021)

- [x] T033 [US2] `libs/config`: `CHAT_REACTION_QUESTION_GRACE_MS` (default 20000),
      `CHAT_REACTION_ALWAYS_REPLY` default `'false'`; `AppConfigService.chatReaction.questionGraceMs`.
- [x] T034 [US2] `organizations`: `chatQuestionGraceMs` in `GovernanceSettingsView`,
      `GovernanceSettingsPatchSchema` (`libs/contracts/src/dto/governance.ts`), service get/set with
      audit; admin panel field in `libs/org-ui/src/admin`.
- [x] T035 [US2] `reaction-policy.ts`: `shouldReact` gains `listening`, `threadPaused`, and a
      `deferral` verdict for non-directed questions; `chat-reaction.service.ts` folds listening
      and thread state from the timeline, waits the grace, re-reads, claims, reacts; specs for all
      branches.
- [x] T036 [US2] Collab plays in `libs/diagnosis-agent/local-harness/collab/plays.ts`:
      `reactions-visible-to-agents`, `beacon-quiet-on-room-talk`; harness `chat-reply` check
      addresses Beacon explicitly.
- [x] T037 [US2] Run tests + typecheck; two-browser manual check per quickstart.

**Checkpoint**: PR 2 to `dev`.

---

## Phase 3: User Story 3 — Tell the investigation what it is about (P3)

**Goal**: attachments, component scope, instructions document, runbook links, steering.
**Independent Test**: quickstart Phase 3; integration spec `room-context`.

### Attachments (FR-022..FR-024)

- [x] T038 [US3] `POST …/context/attachments` in `room-context.controller.ts`: ref validation
      per data-model (repo allow-list via `ConfigStore`, element via
      `ArchitectureMapService.getMap`, integration via `IntegrationsService`, artifact via the
      incident's `artifact.shared` events, past incident via tenant lookup, window ordering),
      label enrichment, append through `IncidentsService.appendEvent`; spec.
- [x] T039 [US3] `ContextStrip.tsx` (chips at room top and above the composer, remove →
      `context.detached`), `+` menu and `@` picker entities (components, repos, sources, past
      incidents) in `MentionPicker.tsx`/`Composer.tsx`; API helpers; tests.
- [x] T040 [US3] `RunScope` in `diagnosis.service.ts` from `projectAttachments` + map lookup
      (element key parts, dependencies, repo mapping by service); pass `scope` to
      `runInvestigation`; `esm-loader.ts` types; `runner.mjs`/`system-prompt.mjs` render scope
      and dependencies as DATA; spec with the engine mock.
- [x] T041 [US3] Catalog scoping: `SignalsService.scopeFor(incidentId)` and the incident-scoped
      `GET /o/:slug/incidents/:id/plugins` filter by a `source` attachment; spec.
- [x] T042 [US3] `get_brief` in `apps/edge/src/mcp-serve/main.ts` returns `attachments`,
      `instructions`, `listening`, `focus`; note line; Edge unit test.

### Instructions document (FR-025)

- [x] T043 [US3] `apps/core-api/src/instructions/` module: `InstructionsService`
      (current, versions, `save` appending a version, audit `instructions.changed`, seed from
      `agentInstructions`), controller `GET/PUT /o/:slug/instructions`, `GET …/versions`; register
      in `app.module.ts`; specs.
- [x] T044 [US3] `AgentDefinitionService.get/put` read the current version and write a new
      one; `diagnosis.service.ts` composes body + pinned component sections into
      `orgInstructions`; `assembleFrame` receives `instructions` from `RoomStateService.readFrame`;
      specs.
- [x] T045 [US3] `libs/org-ui`: `InstructionsSettings.tsx` (body, per-component sections from
      the map, versions list), `api/instructions.ts`, `BeaconSettings.tsx` repointed, settings
      section wiring in `OrgDashboardPage.tsx` and `host.ts`; tests.

### Runbook links (FR-026)

- [x] T046 [US3] `links[]` on `IncidentTriggeredPayloadSchema`
      (`libs/contracts/src/trigger-events.ts`); populate in
      `apps/core-api/src/triggers/providers/alertmanager.provider.ts`,
      `grafana.provider.ts`, `libs/triggers/src/pagerduty.ts`; `triggers.service.ts` carries them
      to the append; provider specs with captured fixtures.
- [x] T047 [US3] `RunbookReaderService` (`resolveAndValidate` + `safeFetch`, text extraction,
      20 000 char cap, `agent.step` on success/failure); wired into `startRun`; `runbooks` option
      to the runner rendered as DATA; spec with a local HTTP fixture.

### Steering (FR-027)

- [x] T048 [US3] `POST …/diagnose` body `{focus?}` (DTO in `libs/contracts`), threaded through
      `DiagnosisLauncher.launch` → `startRun` → `runInvestigation({focus})`; `agent.run.started`
      carries `{focus, focusedBy}`; `RunProgressRow` header shows "focused by …"; specs.
- [x] T049 [US3] Composer parses `@Beacon focus on …` and appends `steer.recorded` alongside the
      message; `startRun` consumes the latest un-consumed steer; steering qualifier on the
      message row; "what do you suspect?" field on Start investigation in `WarRoomHeader.tsx`
      and `CanvasPanel.tsx`; tests.

### Verification

- [x] T050 [US3] Integration spec `room-context.integration-spec.ts` (6 cases, green ×3):
      attach window + past incident and read them back attributed on `context/sources`; detach
      once, refuse the second; refuse an unresolvable component/repo/window; version the
      instructions document twice and serve the current one; record the starter suspicion on
      `agent.run.started` with `focusedBy`; validate `chat.reaction` payloads at the append
      boundary. Setup works around a pre-existing OpenFGA readiness race (research R22).
- [x] T051 [US3] ~~OpenAPI YAML entries for the new routes~~ **DROPPED** — the document is dead
      scaffolding (19 paths, last touched by the July rebrand, no route from the last ~60 features,
      generated client imported by nothing). See research R21 for the evidence and the follow-up
      this leaves for whoever owns the API-contract surface. Edge build and typecheck still run.

**Checkpoint**: PR 3 to `dev` (ships an Edge build).

---

## Phase 4: User Story 4 — The room remembers and shows what changed (P4)

**Goal**: memory proposals, related cards, change cards, staged placeholder, docs.
**Independent Test**: quickstart Phase 4; harness `org-memory-cited` with the accept step.

- [x] T052 [US4] `org-memory-extraction.service.ts` emits `memory.proposed` (≤ 3 facts) instead
      of writing; `MemoryProposalService` reactor folds `memory.proposal.decided`, writes through
      `MemoryStore.createManual` (extended with `expiresAt`, `sourceIncidentIds`) guarded by
      `memory_proposal_decisions`; folds on read and on start; `postgres-memory-store.ts`
      excludes expired rows; specs.
- [x] T053 [US4] `MemoryProposalCard.tsx` (Accept / Edit / Reject, expiry picker) rendered from
      `memory.proposed` with decisions folded; Beacon `durable: true` findings also raise a
      proposal (finding port); tests.
- [x] T054 [US4] `RelatedIncidentsService` reactor: on `agent.run.started`, `findRelevant` →
      `related.suggested` under the OCC marker; `related.judged` → `related_incident_judgments`;
      retriever boost/penalty in the lexical retriever; `RelatedIncidentsCard.tsx`; specs.
- [x] T055 [US4] `ChangeCardService` reactor (`SignalsService.invoke` `listCommits` with window,
      `listPullRequests` filtered by `mergedAt`, ≤ 20 each) → `changes.observed`;
      `POST /o/:slug/integrations/github/repo-mappings/confirm` with audit and
      `repo.mapping.confirmed`; `ChangeCard.tsx` with "confirm mapping"; specs.
- [x] T056 [US4] `StagedPlaceholder` row for un-admitted `claim.staged` (member sessions) and
      "admitted by" tag on admission in `ChatStream.tsx`/`messageRenderers.tsx`; remediation
      `SuggestionLine` restyled onto the `AgentRow` anatomy; tests.
- [x] T057 [US4] Grandbo explorer shows `expiresAt`; `POST /o/:slug/memory` accepts it;
      `GET …/memory/entries` returns it.
- [x] T058 [US4] Harness `org-memory-cited` check posts an accept decision before expecting a
      citation; new check `related-card-present`.
- [x] T059 [P] [US4] Docs pages `apps/docs/src/pages/architecture/WarRoomChat.tsx` and
      `InvestigationContext.tsx`, `nav.ts` entries, `App.tsx` routes; screenshots per
      quickstart.
- [x] T060 [US4] Run tests, typecheck, quickstart Phase 4; open PR 4.

---

## Phase 5: Close-out

- [x] T062 [P] FR-034: every new control (listening toggle, reactions, reply, attach, proposal
      and card buttons, confirm mapping) renders only when the room host reports a writable
      member session (`canWrite` from `WarRoomHost`); rows and chips render regardless. Tests in
      `RosterStrip`, `ChatStream`, and the cards string-render both states.
- [x] T061 Update `spec.md` Status to Implemented (PR numbers), record deployed verification in
      `verification-deployed.md`, and note the two follow-ups (CLI brief fields + `set_context`
      in `landfalls-ai/landfall-cli`; pinned rows in `libs/scribe`).

---

## Dependencies

- Phase 0 → everything. T009 (migration) blocks T043, T052, T054 only; UI tasks do not need it.
- US1 → US2 (composer builds on the row anatomy) → US3 (picker entities, strip) → US4 (cards use
  `AgentRow`; proposals need instructions/scope only for component sections).
- Within US1: T016 before T017; T013 before T014/T015; T022 before T023.
- Within US2: T033 before T034/T035; T027 before T030.
- Within US3: T038 before T039/T040; T043 before T044/T045; T046 before T047; T048 before T049.
- Within US4: T052 before T053; T054 and T055 independent; T056 independent.

## Parallel opportunities

- All of Phase 0 except T012 (needs T001).
- US1: T013, T016, T021, T024 in parallel; T022 with T016.
- US3: T038, T043, T046, T048 in parallel.
- US4: T052, T054, T055, T056, T059 in parallel.
