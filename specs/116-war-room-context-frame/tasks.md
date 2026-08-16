# Tasks: War-Room Context Frame

**Input**: Design documents from `/specs/116-war-room-context-frame/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/edge-context-api.md, quickstart.md

**Tests**: Included throughout — this codebase's own convention (every existing feature ships
unit + integration coverage; Constitution Principle VII requires testable/measurable delivery) and
this feature's SC-005 specifically requires regression proof, not just a hope.

**Organization**: Tasks are grouped by user story from spec.md (US1/US2 both P1, US3 P2) so each
is independently implementable, testable, and demonstrable.

**Cross-repo scope**: All tasks below are in this monorepo only. `external/landfall-cli` is not
touched (research.md D12) — the final task records the CLI-side follow-up as a named PR, not a
silent gap.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

**Purpose**: Scaffold the new pure library; no logic yet.

- [x] T001 Scaffold `libs/context-frame/` as an exact structural copy of `libs/edge-consolidation/`
      (`project.json` with `name: "context-frame"` and the same three `nx:run-commands` targets
      —`lint`/`typecheck`/`test`; `package.json` as `@landfall/context-frame`; `tsconfig.json`/
      `tsconfig.lib.json`/`tsconfig.spec.json`; `jest.config.ts` with the same
      `testMatch: ['<rootDir>/test/**/*.spec.ts']` and `forceExit: true`), plus an empty
      `libs/context-frame/src/index.ts` barrel (`export * from './types'; export * from './brief';
      export * from './delta';`).
- [x] T002 [P] Add `"@landfall/context-frame": ["libs/context-frame/src/index.ts"]` to the path map
      in `tsconfig.base.json`.
- [x] T003 [P] Create `libs/context-frame/src/types.ts` with `FrameParticipant`,
      `FrameIncidentSummary`, `FrameBriefItem`, `FrameBrief`, `ContextFrame`, `DeltaClass`,
      `DeltaItem`, `FrameDelta`, `FrameSearchHit` exactly per data-model.md.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The one shared port every user story reads or writes through (FR-011). No user story
work should begin until this phase is complete.

**⚠️ CRITICAL**: This is the entire mechanism FR-011 requires — do not let any later task touch
Redis or re-derive the frame composition outside this file.

- [x] T004 Implement `RoomStatePort` interface + `RoomStateService` class in
      `apps/core-api/src/edge/room-state.port.ts`: lazy `private get redis(): Redis` (copy
      `apps/core-api/src/slo/slo-burn-rate.cache.ts`'s constructor pattern exactly — `lazyConnect:
      true, maxRetriesPerRequest: 2`), the `presence:{tenantId}:{incidentId}` hash keyed by
      `{humanActorId}::{agentInstanceId}` (research.md D3), `setPresence()`/`listPresence()` with
      the fail-as-miss posture (research.md D2 — a Redis error is caught, logged, and resolves to
      "unknown," never thrown), and `OnModuleDestroy` to close the client (mirroring
      `SloBurnRateCache`'s own cleanup). Leave `readFrame`/`readDelta`/`search` as stubs throwing
      "not yet implemented" — they're built in US1/US2 below.
- [x] T005 [P] Unit tests in `apps/core-api/src/edge/room-state.port.spec.ts`: a Redis error on
      `listPresence` resolves to `[]` rather than throwing; `setPresence` overwrites the correct
      compound-key field; a participant older than `DEFAULT_STALE_MS` is filtered out on read.
- [x] T006 Provide `RoomStatePort`/`RoomStateService` in `apps/core-api/src/edge/edge.module.ts`
      (provider only — do NOT add it to `exports`, keeping it the single touchpoint).
- [x] T007 [P] Structural test `apps/core-api/src/edge/room-state-exclusivity.structural.spec.ts`
      (same genre as this codebase's existing `no-bare-slug-org-reads.spec.ts`/
      `module-exports.spec.ts`): assert no file under `apps/core-api/src` other than
      `room-state.port.ts` constructs a `Redis` client for a `presence:` key, and that
      `EdgeModule`'s providers list contains exactly one `RoomStatePort`-shaped provider.
- [x] T008 Fix `EdgeService.append()`'s `expectedSeq` derivation in
      `apps/core-api/src/edge/edge.service.ts` (currently `getTimeline(...)` +
      `Math.max(...tl.map(...))`) to use the `_max: { seq: true }` Prisma aggregate idiom already
      used in `apps/core-api/src/selfmon/selfmon.service.ts:511-520` — same `tx.timelineEvent
      .aggregate({ where: { incidentId }, _max: { seq: true } })` shape. Keep the existing
      6-attempt `ConflictException`-retry loop unchanged (research.md D5 — this is a read-cost fix,
      not a concurrency-model change; no advisory lock).
- [x] T009 [P] Fix `EdgeService.grant()`'s full-timeline `.find()` in `edge.service.ts` to a
      targeted `findFirst({ where: { incidentId, type: 'edge.participant.joined',
      payload: { path: ['humanActorId'], equals: humanActorId }, ... } })`-shaped query (adapt to
      this codebase's actual JSON-payload query idiom — check an existing example of filtering
      Prisma JSON payload fields before writing this one) instead of loading and scanning the
      whole timeline.
- [x] T010 [P] Unit tests for T008/T009 in `apps/core-api/src/edge/edge.service.spec.ts` (or add to
      the existing `EdgeService` spec file if one exists): `append()` still retries correctly on a
      genuine seq conflict; `grant()` still refuses an unknown/foreign `agentInstanceId` exactly as
      before — both fixes must be behavior-identical, only cheaper.

**Checkpoint**: `RoomStatePort` exists, is wired, is the only presence/Redis touchpoint, and the
durable-write hot path no longer reads the full timeline. User story work can now begin.

---

## Phase 3: User Story 1 - A usable brief in one call (Priority: P1) 🎯 MVP

**Goal**: `GET .../edge/context/frame` returns title/severity/status, an established-vs-open
brief, and participants — in one call, no follow-up raw-timeline read required. `GET
.../edge/context/search` returns real hits, not a count.

**Independent Test**: Seed an incident with an alert-derived title/severity and at least one
finding and one open remediation proposal; `GET context/frame` alone must let a reader state the
title/severity and name an established fact and an open item; `GET context/search` for a known
term returns the matching item(s).

### Implementation for User Story 1

- [x] T011 [US1] Implement `assembleFrame(events, presence, gate, nowMs): ContextFrame` in
      `libs/context-frame/src/brief.ts`, composing in this exact order (research.md D7):
      `projectState` (`apps/core-api/src/incidents/incident-events.ts:286`, recorded facts) →
      `excludeQuarantined` then `admittedOnly` (`apps/core-api/src/vetting/context-filter.ts`,
      never reordered) → `classifyClaims` (`libs/mcp-gateway/src/confidence.ts:143`, with a real
      `ConfidenceInputs` built from `gateEnabled`/`admittedSeqs`/`quarantinedSeqs`/`verifiedSeqs`)
      for established-vs-open → `projectTracks` (`libs/dual-track/src/tracks.ts:112`) for open
      remediation, filtering out `kind: 'none'` entries. Pure function — `nowMs` is a parameter,
      never `Date.now()` inside.
- [x] T012 [P] [US1] Unit tests in `libs/context-frame/test/brief.spec.ts`: title/severity/status
      populated from `projectState`; an established finding and an open remediation both appear in
      the right `FrameBrief` bucket; **the gate-off trap** — with the admission gate off (the
      shipped default), a staged-but-unverified claim MUST NOT appear as `established` (must
      surface as `open`/`workingTheory` with `basis: 'gate-disabled'`, per `classifyClaims`'s own
      documented behavior); a zero-finding incident produces an honestly-empty `brief`, not a
      fabricated one; a manually-declared incident with no alert produces `title: null`/
      `severity: null` rather than a guessed value.
- [x] T013 [US1] Implement `RoomStateService.readFrame()` in `room-state.port.ts`: read the timeline
      via the existing `IncidentsService.getTimeline`, read the effective gate via
      `AdmissionGateService.effectiveGate`, read presence via `listPresence()`, call
      `assembleFrame()`, and compute `version` (increments only on a durable event — never on a
      presence-only change) / `asOfSeq` / `freshnessMs` (now minus the last folded event's
      `occurredAt`).
- [x] T014 [US1] Add `@Get('context/frame')` to `apps/core-api/src/edge/edge.controller.ts`, a
      one-line delegation to `RoomStateService.readFrame()`, mirroring
      `apps/core-api/src/vetting/vetting.controller.ts:133-141`'s `divergence` route shape exactly
      (controller does zero logic; doc comment names FR-003/FR-004).
- [x] T015 [P] [US1] Implement `RoomStateService.search()` in `room-state.port.ts`: structured
      keyword match over the already-loaded timeline + visible claims (event type, actor display
      name, payload text fields), returning `FrameSearchHit[]` ranked by recency; `400` on an
      empty/missing query (research.md D10 — no embeddings, no new index).
- [x] T016 [US1] Add `@Get('context/search')` to `edge.controller.ts`, delegating to
      `RoomStateService.search()`.
- [x] T017 [P] [US1] Integration test `apps/core-api/test/integration/edge-context-frame.integration-spec.ts`
      (new file): seed a real incident with a Datadog-shaped `incident.triggered` payload, a
      finding, and an open remediation proposal; `GET context/frame` returns non-null
      title/severity and a non-empty `brief.established` or `brief.open` in one call (SC-002);
      `GET context/search?q=<known term>` returns the matching hit(s), not a count (SC-006); a
      zero-finding incident and a no-alert incident both degrade honestly (spec Edge Cases).
- [x] T018 [US1] Regression-verify SC-005: run `admission.integration-spec.ts`,
      `attention.integration-spec.ts`, `edge-vetting-quorum.integration-spec.ts`,
      `edge-context-enforcement.integration-spec.ts` individually and confirm all pass unmodified.

**Checkpoint**: `GET context/frame` and `GET context/search` are fully functional and
independently testable, with zero dependency on US2 or US3.

---

## Phase 4: User Story 2 - A directed question never gets buried (Priority: P1)

**Goal**: `GET .../edge/context/delta?sinceVersion=N` classifies what changed into
addressed-to-you (always shown in full) / substantive-from-others (shown) / routine
(counted-only, never spelled out) — replacing "newest 5, rest counted."

**Independent Test**: Publish a burst of routine plumbing events followed by one `chat.message`
naming a specific participant; that participant's delta response must show the addressed message
in full, never folded into `routineCount`, regardless of burst size.

### Implementation for User Story 2

- [x] T019 [US2] Implement `classifyDelta(event, viewer, attention): DeltaClass` in
      `libs/context-frame/src/delta.ts` (research.md D8): `addressed` when `projectAttention`
      (`libs/vetting/src/attention.ts`) flags this event as touching a vote this viewer owes or
      quarantine of content this viewer authored/cited, OR the event is a `chat.message` naming
      the viewer, OR the event is an incident status/severity change; `substantive` for an admitted
      finding/claim/hypothesis/artifact authored by someone other than the viewer; `routine`
      otherwise, INCLUDING every event authored by the viewer's own `humanActorId`/
      `agentInstanceId` (FR-009 — checked before anything else, unconditionally).
- [x] T020 [P] [US2] Unit tests in `libs/context-frame/test/delta.spec.ts`: the burst-plus-one-
      addressed-message scenario from spec.md's own acceptance scenario 1 (the addressed message
      is `addressed`, never downgraded regardless of how much routine activity surrounds it); the
      viewer's own prior finding/note is always `routine`, never `substantive`, even though the
      same event type from another investigator is `substantive` (FR-009); a `chat.message` NOT
      naming the viewer and not otherwise attention-worthy is `routine`.
- [x] T021 [US2] Implement `RoomStateService.readDelta()` in `room-state.port.ts`: read timeline
      events with `seq` newer than the version corresponding to `sinceVersion`, resolve the
      viewer's `ActorRef` via the existing agentInstanceId-verified-against-join-grant discipline
      (`ParticipantActorService.actorFor`, the same verification `getDivergence` already uses —
      never trust a client-supplied identity), call `classifyDelta()` per event, and assemble
      `FrameDelta` — `items` holds only `addressed`/`substantive` entries (FR-007 invariant,
      enforced here, not left to the caller), `routineCount` is the rest.
- [x] T022 [US2] Add `@Get('context/delta')` (query param `sinceVersion`) to `edge.controller.ts`,
      delegating to `RoomStateService.readDelta()`; an unparseable/missing `sinceVersion` is
      treated as `0`.
- [x] T023 [P] [US2] Integration test, extending `edge-context-frame.integration-spec.ts`: a burst
      of `agent.widget.*`/`edge.query`-shaped events followed by one `chat.message` addressed to a
      specific edge participant — that participant's `context/delta` response contains the
      addressed message in full and `routineCount` never absorbs it, at any burst size tested
      (SC-003); a finding from a second investigator is `substantive` and distinguishable from the
      viewer's own prior activity, which never appears as if from someone else (FR-009); a staged
      claim contradicting the admitted record, awaiting this viewer's position, is classified
      `addressed`.
- [x] T024 [US2] Regression-verify: re-run the same SC-005 suite list as T018 and confirm still
      green (the delta path introduces a second read composition — this task exists specifically
      to catch a second, competing quarantine judgment if one were accidentally introduced).

**Checkpoint**: US1 and US2 both independently functional; neither depends on US3.

---

## Phase 5: User Story 3 - Who's here shows up live (Priority: P2)

**Goal**: Presence leaves the durable timeline entirely; a newly joined investigator appears
active in the war room without a page reload.

**Independent Test**: A human already viewing the war room sees a newly joined investigator
appear as active within the presence-refresh window, with no manual reload.

### Implementation for User Story 3

- [x] T025 [US3] Add `RealtimePublisher.publishPresenceUpdated(tenantId, incidentId,
      participants: FrameParticipant[])` to `apps/core-api/src/realtime/realtime.publisher.ts`, a
      structural copy of `publishVoicePartial` (same `incidentRoom()` key, same `if (!this.server)
      return`, same swallowed-error `logger.warn`), emitting `'presence.updated'`.
- [x] T026 [US3] Change `EdgeService.heartbeat()` in `edge.service.ts` to call
      `RoomStatePort.setPresence()` + `RealtimePublisher.publishPresenceUpdated()` instead of
      appending an `edge.participant.heartbeat` durable event via `append()`. Leave `join()`/
      `leave()`'s durable `edge.participant.joined`/`edge.participant.left` events completely
      unchanged (FR-002).
- [x] T027 [P] [US3] Update `EdgeService.getPresence()`/`getSummary()` (or their read paths) to
      read live state from `RoomStatePort.listPresence()`, falling back to identity folded from
      `edge.participant.joined`/`left` when presence is unknown (FR-002/Edge Case: presence store
      unreachable) — rather than folding `projectPresence`/`projectActivitySummary` over the whole
      timeline for liveness (that fold's `heartbeat`-derived staleness signal is no longer
      meaningful once heartbeats stop being appended).
- [x] T028 [US3] Add a `socket.on('presence.updated', ...)` handler in
      `apps/web/src/features/warroom/hooks/useLiveRoom.ts`, writing directly into the
      `['edge-presence', slug, incident]` React Query cache via `queryClient.setQueryData` —
      mirroring the existing `voice.partial` handler in the same file exactly. Leave
      `usePresence.ts`'s 5-second poll unchanged as the degraded fallback for a dropped realtime
      connection.
- [x] T029 [P] [US3] Unit test in `apps/core-api/src/edge/edge.service.spec.ts`: `heartbeat()` no
      longer calls `append()`/produces no new durable timeline event; `join()`/`leave()` are
      unaffected.
- [x] T030 [US3] Integration test (new or extending `edge-context-frame.integration-spec.ts`): join
      as a new edge agent, send a heartbeat, assert (a) no new `edge.participant.heartbeat` row
      exists on the durable timeline, (b) a `presence.updated` realtime event was published, (c)
      `GET context/frame`'s `participants` reflects the new investigator as `active: true`
      (SC-001, SC-004).
- [ ] T031 [US3] Manually run quickstart.md step 3 (two browser tabs / a real `landfall serve`
      session against local `core-api`) and confirm presence appears live with no reload; record
      the result in this task's checkbox comment or a follow-up note.

**Checkpoint**: All three user stories independently functional and demonstrable.

---

## Final Phase: Polish & Cross-Cutting Concerns

- [x] T032 [P] Run quickstart.md's full automated verification block end to end: `pnpm nx test
      context-frame`, `pnpm nx typecheck context-frame`, `pnpm nx test core-api`, `pnpm nx test
      web`, the seven integration specs individually (not as one combined run — prior specs 112/114
      recorded a real V8/Testcontainers resource ceiling doing that), then root `pnpm typecheck`
      and `pnpm lint`.
- [x] T033 [P] Write `specs/116-war-room-context-frame/cross-repo-followup.md`, naming exactly what
      the paired `landfalls-ai/landfall-cli` PR must do (research.md D12): rewrite
      `join_war_room`/`get_brief`'s handlers in `external/landfall-cli/src/tools.mjs` to call `GET
      context/frame` instead of returning `summarize(events)`; rewrite `get_updates`/`flushPending`
      to call `GET context/delta` and use its `class` field instead of the current "newest 5, rest
      counted" rule; rewrite `search_context` to call `GET context/search` and return the actual
      hits. Mirror the shape of this repo's own prior `cross-repo-followup.md` precedent
      (`specs/20260812-010632-incident-harness-edge-investigator/`).
- [x] T034 [P] Add a doc comment on both new `EdgeController` routes matching the existing
      `divergence` route's style (names the FR, states the identity-verification discipline).
- [x] T035 Final full regression at the repo root: `pnpm test && pnpm typecheck && pnpm lint`,
      confirm clean before opening the PR.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup. BLOCKS all three user stories — `RoomStatePort` is
  the single mechanism every story reads or writes through (FR-011).
- **User Stories (Phase 3-5)**: All depend on Foundational. US1 and US2 have no dependency on each
  other or on US3. US3 has no dependency on US1/US2, though its `RoomStateService.readFrame()`
  call (T013, from US1) is what makes US3's live presence visible in the frame response — US3 is
  still independently testable via the realtime broadcast and the integration test in T030 without
  US1 having shipped, since presence read/write (T004/T027) is Foundational, not US1-owned.
- **Polish (Final Phase)**: Depends on whichever user stories are complete at that point.

### Within Each User Story

- US1: T011 (pure fn) → T012 (tests) can run alongside T011's later edits → T013 (service, depends
  on T011) → T014 (route, depends on T013) → T015/T016 (search, parallel to T013/T014, different
  method) → T017 (integration, depends on T014+T016) → T018 (regression).
- US2: T019 (pure fn) → T020 (tests) → T021 (service, depends on T019) → T022 (route, depends on
  T021) → T023 (integration) → T024 (regression).
- US3: T025 (publisher) and T004 (Foundational) are independent of each other; T026 depends on
  T004+T025; T027 depends on T004; T028 depends on T025; T029/T030 depend on T026-T028; T031 last.

### Parallel Opportunities

- T002/T003 (Setup) in parallel once T001 exists.
- T005/T007/T009/T010 (Foundational) in parallel once T004/T008 land.
- Once Foundational is done: US1 (T011-T018), US2 (T019-T024), and the non-write parts of US3
  (T025, T027) can all proceed in parallel — they touch disjoint files except `edge.controller.ts`
  (US1 and US2 both add a route there; sequence T014/T016 before T022 if one person is doing both,
  or accept a small merge in that one file if split across people).
- T012/T015 within US1 in parallel; T020 within US2 stands alone; T029 within US3 in parallel with
  T028.

---

## Parallel Example: User Story 1

```bash
Task: "Unit tests for assembleFrame() in libs/context-frame/test/brief.spec.ts"
Task: "Implement RoomStateService.search() in apps/core-api/src/edge/room-state.port.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1 (Setup) → Phase 2 (Foundational) → Phase 3 (US1).
2. **STOP and VALIDATE**: `GET context/frame` and `GET context/search` work end to end against a
   real incident on `dev`; T017/T018 green.
3. This alone already fixes the worst of the originating evaluation's findings (A1/A2 in the
   source architecture research) even before US2/US3 ship.

### Incremental Delivery

1. Setup + Foundational → US1 → validate/demo (MVP).
2. Add US2 → validate/demo (directed messages no longer buried).
3. Add US3 → validate/demo (live presence, heartbeat noise gone).
4. Polish, then the paired CLI PR (T033's follow-up doc) is what makes all of this reach an actual
   investigator's harness.

### Parallel Team Strategy

Once Foundational (T004-T010) is done: one person on US1, one on US2, one on US3 — the three
touch almost entirely disjoint files (`brief.ts` vs `delta.ts` vs `realtime.publisher.ts`+
`useLiveRoom.ts`), with `edge.controller.ts` and `room-state.port.ts` as the only shared files,
each touched by a small, additive method/route per story.

---

## Notes

- No task in this file touches `external/landfall-cli` — T033 documents, rather than implements,
  that follow-up (research.md D12).
- Every `[P]` task is genuinely a different file (or a different method in `room-state.port.ts`
  with no cross-story ordering dependency) — verified against the Project Structure section of
  plan.md before this file was written.
- SC-005 is checked twice (T018 after US1, T024 after US2) rather than once at the end, so a
  regression is caught at the story that introduced it, not after both have landed.
