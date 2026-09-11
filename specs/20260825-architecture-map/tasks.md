---
description: "Task list for Architecture Map"
---

# Tasks: Architecture Map — a visible, correctable model of the organization's architecture

**Input**: Design documents from `specs/20260825-architecture-map/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/http-api.md,
contracts/architecture-map-write-port.md, quickstart.md — all revised 2026-09-10 post senior
design review.

**Tests**: included (constitution VII, plan.md's own Testing section: Jest unit specs +
Testcontainers integration suite).

**Organization**: grouped by user story, per spec.md's priorities (US1/US2/US3 = P1, US4 = P2,
US5 = P3). Foundational phase now includes the write-port and relevance-port implementations
(moved up from later phases, per the design review's fixes touching the schema itself).

**Implementation status (2026-09-10)**: Phases 1, 2, and the backend core of 3/5/6/7 are
implemented and green (unit tests: `libs/architecture-map` 23/23, `libs/diagnosis-agent`
114/114 incl. 5 new; core-api unit 2143/2143 unchanged; one new Testcontainers integration spec,
`architecture-map.integration-spec.ts`, 6/6 green against real Postgres/NATS/OpenFGA/LocalStack).

**Resume session (2026-09-11, epic #2027, UI-first per operator directive)**: web UI, docs, and
the remaining test tasks that don't require booting `WorkerAppModule` are now done — see the
per-task checkboxes below for exactly which. Summary:

- **T038 completed in full** — the resume found the plan's own note ("element creation shipped,
  relationship creation did not") was still accurate, and closed it:
  `ArchitectureMapService.createRelationship` +
  `POST /o/:slug/architecture-map/relationships` (mirrors `createElement` exactly, using the
  already-shipped `upsertRelationship`/`correctRelationship` store methods — no new store code).
- **Web UI (T039/T040/T048) shipped**: `apps/web/src/features/architecture-map/` —
  `ArchitectureMapPage.tsx` (Map + Sources sections: elements/relationships with
  confidence/staleness/`humanCorrected` badges, source attribution resolved from the sources
  list, an open-conflicts panel with keep/accept resolution, inline admin correction, manual
  element/relationship creation, source upload/download/delete), `UploadArchitectureDocModal.tsx`
  (file → base64, domain picker, the `supersedesSourceId` revision picker filtered to
  `origin: 'upload'` sources), `useArchitectureMap.ts` (React Query, mirrors `useGrandbo.ts`).
  Wired as a new top-level dashboard tab + rail destination ("Architecture", member-visible,
  `apps/web/src/pages/OrgDashboardPage.tsx`/`shell/AppRail.tsx`/`shell/RailIcons.tsx`/
  `shell/railSection.ts`) rather than a Settings sub-section — a deliberate choice: FR-010 makes
  the map member-readable, and Settings is admin-gated at the rail level, which would have hidden
  a member-readable surface from every non-admin. T048's `ageDays` is computed client-side from
  `lastObservedAt` (`architectureAgeDays` in `apps/web/src/api/architectureMap.ts`, the exact
  formula `relevance-adapter.ts`'s `ageDaysSince` uses) since `GET /o/:slug/architecture-map`
  itself doesn't return it — only the `query_org_memory` tool's projection does (FR-019/FR-020);
  the map view's own T036/M5 claim of returning "ageDays" was aspirational, corrected here rather
  than left silently wrong. Verified against the real shipped controller/service/types before
  writing any UI code (`architecture-map.controller.ts`, `architecture-map.service.ts`,
  `libs/architecture-map/src/types.ts`, `libs/architecture-map/src/policy.ts` for the exact
  allowed-type/size-cap/domain values) — not guessed from `contracts/http-api.md` alone.
- **Docs (T050) shipped** at `/integrations/architecture-map`
  (`apps/docs/src/pages/integrations/ArchitectureMap.tsx`, route + `nav.ts` + `DocsIndex` card) —
  found and fixed a real dangling link along the way:
  `apps/docs/src/pages/integrations/VendorStatusWatch.tsx` already linked to
  `/integrations/architecture-map` (twice) before this page existed. Screenshots are
  `screenshot-pending` placeholders (the same convention `CortexXdr.tsx` uses) pending T052's
  deployed walkthrough — never fabricated. `architecture/auto-mapping.tsx`'s own "once it ships"
  line now links here instead of referencing a future page.
- **T026 done** as an offline unit test (`apps/core-api/src/architecture-map/test/
  redaction.spec.ts`) — `ArchitectureIngestConsumerService`'s private `ingest()` constructed
  directly with hand-built fakes + a module-mocked `./esm-loader`, matching
  `chat-reaction.service.spec.ts`'s own established pattern for this exact constraint (a consumer
  that reaches the ESM engine). Also closes T027's "blank file → processed_empty" case the same
  way. **Real finding, not fixed (out of scope for a UI-first pass into an already-shipped,
  reviewed design)**: the consumer runs `extractArchitecture` over the RAW, un-redacted text —
  redaction (research.md R3) happens only before the PERSISTED `redactedText`, not before the
  model call. R3's actual guarantee ("redacted before anything derived from this text is
  persisted") holds; a plan or research note that reads it as "redacted before the model sees it"
  would be wrong, and this is recorded here so a future session doesn't rediscover it the hard
  way.
- **T033/T034 done** as unit tests on `OrgMemoryReadService` itself
  (`apps/core-api/src/org-memory/org-memory-read.service.spec.ts`) rather than a three-backend
  Testcontainers matrix: M1/M2's whole point is that the merge lives ONE level above
  `MemoryRetriever`, so it runs identically regardless of which concrete backend
  (postgres/in-memory/zep) is bound — mocking that port once exercises the exact same merge code
  a live postgres/in-memory/zep backend would each drive separately (each of which already has
  its own retriever-level test suite; re-running the merge three times would not add coverage of
  the merge itself). Covers: cross-pool ranking (not per-pool-then-merge), the `@Optional()`
  no-architecture-port fallback, an architecture-port rejection degrading to org-memory-only, and
  a `degraded: true` architecture result still merging.
- **T041 done in full** (`architecture-map.integration-spec.ts`'s new nested `describe`, real
  Testcontainers run, 12/12 green): every remaining mutating route's admin gate (element/
  relationship creation, relationship correction, source deletion, conflict resolution) against
  a non-admin member AND a different org, plus "a correction is reflected immediately in the map
  and marks `humanCorrected`" end to end over real HTTP.
- **T051 done**: one assertion added to `audit.integration-spec.ts` (the existing audit-coverage
  spec) confirming the global `AuditInterceptor` covers an architecture-map mutating route
  (`POST .../elements`, chosen because it needs no `ObjectStore`/LocalStack — this spec's stack
  starts neither) with zero bespoke `AuditService.record()` call in that controller — R8's actual
  claim, verified rather than assumed.
- **T035 done** as harness code (`libs/diagnosis-agent/local-harness/checks/architecture-map.ts`,
  wired into `index.ts`'s `main()`) but **not executed this session** — a live run needs a served
  local Ollama model and takes minutes per CLAUDE.md's own recorded constraint, and this pass's
  priority was the UI. Its own header comment records an honest scope limit found while writing
  it: nothing in this codebase logs a tool call's RESULT body (`diagnosis.service.ts`'s
  `narrate()` only logs `{source, operation, resource}`), so "surfaces it with attribution"
  is approximated as "the seeded element is genuinely live on the map at investigation time AND
  `query_org_memory` genuinely executed" rather than a literal content-level assertion — a
  reasonable proxy given the available instrumentation, not the exact wording's literal claim.
  Seeds via the admin HTTP API (`POST .../elements`/`.../relationships`), not "directly via the
  store" literally — the harness has no DB connection of its own, the same constraint
  `checks/org-memory.ts`'s own T033 sequence already works within.

**Still owed by a further follow-up session** (recorded, not silently skipped):
- **T028/T029** (vision extraction): a real, concrete gap found this session, not previously
  documented — `architecture-ingest-consumer.service.ts` passes `imageBytes`/`imageFormat` to
  `extractArchitecture` unconditionally for any image content type, with **no branch for a local
  Ollama model that cannot actually do vision**, and **no "text-only fallback" limitation ever
  recorded on the ingestion report** — research.md R5/R18's described fallback behavior does not
  exist in the shipped code. Fixing it means model-capability detection (does the configured
  Ollama model support vision?) plus a new reported-limitation field — real design/implementation
  work, not a quick test addition, and out of scope for this UI-first pass into an
  already-reviewed design. T029's integration test is correspondingly not written (there is no
  fallback behavior yet to assert).
- **T044-T047** (conflict/revision/deletion edge cases through the live HTTP+worker path) and the
  remainder of **T027** (a real upload → poll → `processed`/`failed` report, as opposed to the
  policy-rejection and `processed_empty` cases T026's unit tests now cover): all genuinely need
  `ArchitectureIngestConsumerService` running, which is `WorkerAppModule`-exclusive and was not
  booted inside the core-api-only integration test app this session either. The decision logic
  itself stays covered directly by `matching.spec.ts`.
- **T049**: `diagnosis.service.ts`'s `ageDays`/`sourceDocumentTitles` projection (T032, already
  shipped) sits inside a large private method with a heavy constructor (`IncidentsService`,
  `SignalsService`, `WidgetBuildService`, a live model provider, …) — not reachable by a narrow
  unit test without either refactoring it into a standalone function (a design change this pass
  didn't make, being a correction-only resume) or a full Testcontainers `DiagnosisService` run.
  Left explicitly open rather than papered over with a test that doesn't actually exercise it.
- **T052** (deployed walkthrough with screenshots): genuinely environment-gated — requires a real
  deployed org to click through and screenshot, which a worktree session cannot do. The docs page
  (T050) uses `screenshot-pending` placeholders naming exactly what each screenshot should show,
  ready for whoever runs the walkthrough.

## Phase 1: Setup

- [x] T001 Create `libs/architecture-map` library scaffold (`project.json`, `tsconfig.json`,
  `src/index.ts`) mirroring `libs/org-memory`'s structure.
- [x] T002 Create `apps/core-api/src/architecture-map/` module directory scaffold.
- [x] T003 [P] Add `ARCHITECTURE_QUERY_TIMEOUT_MS`, `ARCHITECTURE_INGEST_ABANDON_AFTER_MS` to
  `libs/config/src/config.schema.ts` (defaults mirroring `ORG_MEMORY_EMBED_TIMEOUT_MS`'s pattern).

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: schema, matching algorithm, and the two cross-feature ports — all touched by the
design review's fixes, so all live here rather than being deferred to later phases.

- [x] T004 Add 5 Prisma models (`ArchitectureSource`, `ArchitectureEvent`, `ArchitectureElement`,
  `ArchitectureRelationship`, `ArchitectureConflict`) to `libs/persistence/prisma/schema.prisma`
  per `data-model.md` §1-5, including `redactedText`/`origin`/`externalKind`/`embedding`
  (`Unsupported("vector(1024)")?`) columns from the start.
- [x] T005 Generate migration `libs/persistence/prisma/migrations/0059_architecture_map/
  migration.sql` (or next free number — `research.md` R19) with the RLS block copied verbatim
  from `0057_source_installs` for all 5 tables (`research.md` R7).
- [x] T006 [P] `libs/architecture-map/src/types.ts`: `ArchitectureElement`/`Relationship`/
  `Source`/`Conflict` TS shapes, `MemoryConfidence` re-export note (S1 — never
  `@landfall/mcp-gateway`'s `Confidence`).
- [x] T007 [P] `libs/architecture-map/src/matching.ts`: `normalizeElementKey()`, the full
  match/conflict/deletion decision function per `data-model.md` §7 (sha256 short-circuit,
  `supersedesSourceId` handling, the structural-only conflict test, the deletion-on-supersession
  branch) — pure, unit-tested in isolation (M9).
- [x] T008 [P] `libs/architecture-map/src/policy.ts`: upload allowlist/size-cap check, reusing
  `libs/artifacts/src/policy.ts`'s `ALLOWED_TYPES`/`MAX_ARTIFACT_BYTES` as the starting set
  (`research.md` R2).
- [x] T009 [P] `libs/architecture-map/src/storage-key.ts`: `architectureDocKey(tenantId, sourceId,
  sha256, ext)` (`research.md` R1).
- [x] T010 [P] `libs/architecture-map/src/relevance-adapter.ts`: read-time `MemoryEntry` adapter
  (synthetic `arch:element:<id>`/`arch:relationship:<id>` ids, on-the-fly `computeTags` call,
  `ageDays`/`sourceDocumentTitles` population) per `data-model.md` §6 (M1/M5/M6).
- [x] T011 [P] `libs/architecture-map/src/ports.ts`: `ArchitectureMapStore`,
  `ArchitectureRelevancePort`, `ArchitectureMapWritePort` interfaces (the last per
  `contracts/architecture-map-write-port.md` verbatim, M8) + DI tokens.
- [x] T012 `apps/core-api/src/architecture-map/postgres-architecture-map-store.ts`: event append +
  projection rebuild for elements/relationships/sources/conflicts, mirroring
  `postgres-memory-store.ts`'s shape, using T007's matching function.
- [x] T013 [P] `apps/core-api/src/architecture-map/postgres-architecture-relevance.ts`: implements
  `ArchitectureRelevancePort` — `listActiveArchitecture(tenantId)` + T010's adapter +
  `matchRelevantEntries`/`rankEntries` (imported UNCHANGED from `@landfall/org-memory`) +
  `findRelevantArchitectureByEmbedding()` (mirrors `findRelevantByEmbedding` exactly, M1).
- [x] T014 [P] `apps/core-api/src/architecture-map/postgres-architecture-map-write-port.ts`:
  implements `ArchitectureMapWritePort` against T012's store — element/relationship upsert via
  T007's matching function, `UnknownElementKeyError`, `markNotObserved`'s `.attestation_stale`
  event append, `ArchitectureSource` upsert for `origin: 'derived'` keyed
  `(tenantId, integrationId, connectionId)` (M8).
- [x] T015 `apps/core-api/src/architecture-map/architecture-map.module.ts`: binds all of the
  above, imports `ObjectStoreModule`, exports `ArchitectureRelevancePort` and
  `ArchitectureMapWritePort` tokens for other modules to inject.
- [x] T016 [P] Unit tests for T007's matching/conflict/deletion algorithm (`data-model.md` §7 —
  byte-identical no-op, explicit-supersession revise, structural-vs-prose conflict, deletion
  branch, unconditional-conflict-when-human-corrected) in
  `libs/architecture-map/src/matching.spec.ts`.
- [x] T017 [P] Unit tests for T010's relevance adapter (tag computation matches
  `computeTags`'s real output, synthetic id prefixing) in
  `libs/architecture-map/src/relevance-adapter.spec.ts`.

**Checkpoint**: schema, matching, and both cross-feature ports exist and are unit-tested. User
story work can now begin.

---

## Phase 3: User Story 1 - An organization uploads its architecture documentation (Priority: P1) 🎯 MVP

**Goal**: upload → store (raw) → redact → extract → land in the map, reported back to the admin.

**Independent Test**: upload one document to an empty-map org; confirm it's stored, extracted
content appears in the map, and the map cites the source document (per spec.md).

- [x] T018 [US1] `libs/diagnosis-agent/src/extraction.mjs`: `extractArchitecture(model, { text,
  imageBytes?, imageFormat? })` — `Agent` with `structuredOutputSchema` (zod), no tools, optional
  `ImageBlock` (M7, `research.md` R18).
- [x] T019 [US1] Export `extractArchitecture`/`ArchitectureExtractionSchema` from
  `libs/diagnosis-agent/src/index.mjs`.
- [x] T020 [US1] Add `extractArchitecture` to `DiagnosisEngine` in
  `apps/core-api/src/diagnosis/esm-loader.ts` (M7).
- [x] T021 [US1] `apps/core-api/src/architecture-map/architecture-map.controller.ts`:
  `POST /o/:slug/architecture-map/sources` — `SessionAuthGuard`+`PoliciesGuard`+`admin`, policy
  check (T008), `ObjectStore.put` (raw bytes), sha256 duplicate short-circuit (`status:
  'duplicate'`, M9 §7a), else create `ArchitectureSource` (`status: 'pending'`) + outbox-enqueue
  `architecture.source.ingest-requested` in one transaction (S2), respond `202`.
- [x] T022 [US1] `apps/core-api/src/architecture-map/architecture-ingest-consumer.service.ts`:
  durable consumer (registered ONLY in `WorkerAppModule`, mirrors `DiagnosisConsumerService`'s
  placement, S2/R21) — extract text (native path first, T024 adds vision), run
  `libs/edge-redaction`'s redact-then-verify idiom (`research.md` R3), persist `redactedText`,
  call `extractArchitecture` (T018), apply T007's matching/conflict/deletion algorithm via T012's
  store, update `ArchitectureSource.status`.
- [x] T023 [US1] `apps/core-api/src/architecture-map/architecture-ingest-recovery-sweep.ts`:
  `ScheduledJob` (`ownedBy: 'sweeps'`, daily) marking a stalled `'processing'` row `'failed'`
  after `ARCHITECTURE_INGEST_ABANDON_AFTER_MS` (S2/R21).
- [x] T024 [US1] `GET /o/:slug/architecture-map/sources` and
  `GET /o/:slug/architecture-map/sources/:sourceId` — `member`-gated (M3), ingestion report incl.
  `redactedText` (never raw bytes, M4).
- [x] T025 [US1] `GET /o/:slug/architecture-map/sources/:sourceId/download` — `admin`-only,
  reuses `ArtifactsController`'s CSP-streaming pattern verbatim (`research.md` R16, M4/S4/S10).
- [x] T026 [P] [US1] Unit tests for the redact-before-persist path (a synthetic credential is
  redacted before `redactedText` is ever written) in `apps/core-api/src/architecture-map/test/
  redaction.spec.ts`. Done 2026-09-11 as an offline unit test against the consumer directly
  (module-mocked `./esm-loader`) — see the resume-session note above.
- [~] T027 [US1] Integration tests (Testcontainers): upload → poll → processed report; rejected
  content type before any store write; blank file → `processed_empty`; RLS cross-tenant read
  denial; `member` vs `admin` gating on every route (M3) in `apps/core-api/src/architecture-map/
  test/ingestion.integration-spec.ts`. **Partially done 2026-09-11**: rejected content type
  (already covered pre-resume), RLS/member/admin gating (T041, extended this session) are green
  over real HTTP; blank file → `processed_empty` is covered as a unit test
  (`redaction.spec.ts`, since it lives inside the worker-only consumer). Still owed: a genuine
  `upload → poll → processed` report through the live worker — needs `WorkerAppModule` booted,
  not done this session (see the resume-session note above).

**Checkpoint**: US1 independently deliverable and testable.

---

## Phase 4: User Story 1 continued — vision extraction (Priority: P1)

- [ ] T028 [US1] Extend `extractArchitecture` call sites to pass an `ImageBlock` for images/
  image-only PDFs; local-`ollama` fallback to text-only with a stated ingestion-report
  limitation (`research.md` R5/R18). **Checked 2026-09-11: the `ImageBlock`-passing half IS
  already wired** (`architecture-ingest-consumer.service.ts` passes `imageBytes`/`imageFormat`
  for any image content type) **but the local-ollama-fallback half is not** — no branch detects a
  vision-incapable model, and no limitation is ever recorded on the ingestion report. A real,
  previously-undocumented gap; see the resume-session note above for why it's not fixed here.
- [ ] T029 [P] [US1] Integration test: image upload produces `confidence: 'unconfirmed'` content
  (or a stated text-only-fallback note in local dev). Not written — T028's fallback behavior
  doesn't exist yet to assert.

---

## Phase 5: User Story 2 - The investigating agent starts with the org's architecture in hand (Priority: P1)

**Goal**: architecture content reaches every existing `findRelevant()` consumer with zero
per-consumer code change, backend-agnostically.

**Independent Test**: populate a map with service X depending on vendor Y; open an incident
naming X; confirm the dependency surfaces unprompted (per spec.md).

- [x] T030 [US2] Extend `apps/core-api/src/org-memory/org-memory-read.service.ts`'s
  `findRelevant()` with the `@Optional()`-injected `ArchitectureRelevancePort` merge, per
  `data-model.md` §6's exact code (M1/M2) — CANDIDATE_POOL-width calls on both sides, merged and
  sliced to the caller's `limit`.
- [x] T031 [US2] Add `ageDays`/`sourceDocumentTitles` (optional) to `MemoryEntry` in
  `libs/org-memory/src/types.ts` (M5, additive).
- [x] T032 [US2] `apps/core-api/src/diagnosis/diagnosis.service.ts` lines ~494-524: extend the
  tool-facing projection to include `ageDays`/`sourceDocumentTitles` when present; filter
  `arch:`-prefixed ids out of the `recordCitation` fan-out (M5/M6).
- [x] T033 [P] [US2] Integration test: `findRelevant()` returns architecture content merged with
  org-memory content, correctly ranked, across all three `MEMORY_RETRIEVER` backends
  (postgres/in-memory/zep-with-Postgres-citation-fallback) — confirms M2's backend-agnostic fix.
  Done 2026-09-11 as a unit test against `OrgMemoryReadService` with a mocked `MemoryRetriever` +
  `ArchitectureRelevancePort` (`org-memory-read.service.spec.ts`) rather than three live backends
  — see the resume-session note above for why that's a faithful test of M2's actual property.
- [x] T034 [P] [US2] Integration test: architecture sub-query timeout/failure degrades to
  org-memory-only result within the existing latency budget, never blocking investigation start
  (FR-018). Done 2026-09-11 in the same spec file as T033.
- [x] T035 [US2] `libs/diagnosis-agent/local-harness/checks/architecture-map.ts`: seed an
  `ArchitectureElement`/`Relationship` pair directly via the store, assert a real investigation's
  `query_org_memory` result surfaces it with attribution. Code written and wired into `index.ts`
  2026-09-11; **not executed this session** (needs a live local Ollama investigation run, minutes
  per invocation) — see the resume-session note above for its honest scope limit.

**Checkpoint**: US2 independently deliverable and testable; MVP (US1+US2) demonstrable end to end.

---

## Phase 6: User Story 3 - A human sees the map and corrects it (Priority: P1)

**Goal**: the map is viewable and correctable, member-read / admin-write.

**Independent Test**: introduce a deliberately wrong entry; confirm a member finds, corrects it,
and the correction is what the next investigation sees (per spec.md).

- [x] T036 [US3] `GET /o/:slug/architecture-map` — `member`-gated (M3): active elements/
  relationships with `confidence`/`elementType`/`externalKind`/`lastObservedAt`/`ageDays`/
  `sourceIds` (resolved to titles)/`humanCorrected`, plus a separate `conflicts` array.
- [x] T037 [US3] `PATCH /o/:slug/architecture-map/elements/:elementId` and
  `.../relationships/:relationshipId` — `admin`-gated: corrigible-field update, appends
  `.corrected`, sets `humanCorrected = true`; `revertToRevision` support (FR-012).
- [x] T038 [US3] `POST /o/:slug/architecture-map/elements` and `.../relationships` — `admin`-gated
  manual creation, `sourceId: null`. **Completed 2026-09-11**: element creation had shipped
  pre-resume; relationship creation (the plan's own recorded gap) was added this session —
  `ArchitectureMapService.createRelationship` + the controller route, mirroring `createElement`.
- [x] T039 [P] [US3] `apps/web/src/features/architecture-map/ArchitectureMapPage.tsx`: map view
  with confidence/staleness badges, conflicts panel. Done 2026-09-11 — see the resume-session note
  above for scope (Map + Sources sections, manual creation forms, conflict resolution UI).
- [x] T040 [P] [US3] `apps/web/src/features/architecture-map/UploadArchitectureDocModal.tsx`:
  upload form incl. the `supersedesSourceId` picker (M9). Done 2026-09-11.
- [x] T041 [US3] Integration tests: non-admin member gets `403` on every mutating route, `200` on
  every read route; a correction is reflected immediately and marks `humanCorrected`;
  cross-tenant read/write both denied (M3). Done 2026-09-11 — extended
  `architecture-map.integration-spec.ts` with the remaining routes (element/relationship
  creation, relationship correction, source deletion, conflict resolution) and the
  immediate-reflection assertion; 12/12 green against real Postgres/NATS/OpenFGA/LocalStack.

**Checkpoint**: US3 independently deliverable and testable.

---

## Phase 7: User Story 4 - Re-uploading updates the map instead of duplicating it (Priority: P2)

**Goal**: the full M9 re-ingestion algorithm end to end.

**Independent Test**: upload, then upload a revised version with one dependency changed; confirm
the map shows the new dependency, not the old one, with history retained (per spec.md).

- [x] T042 [US4] `POST /o/:slug/architecture-map/conflicts/:conflictId/resolve` — `admin`-gated,
  `keep_existing` (status → `active`, no content change) / `accept_incoming` (applies
  `incomingSnapshot` or the deletion as a `.corrected`/`.deleted` event, `humanCorrected = true`).
- [x] T043 [US4] `DELETE /o/:slug/architecture-map/sources/:sourceId` — `admin`-gated, applies
  `data-model.md` §7d's deletion/shrink logic via appended events (never a direct mutation, S6),
  deletes object-store bytes.
- [x] T044 [P] [US4] Integration test: byte-identical re-upload → `status: 'duplicate'`, no
  events (M9 §7a — the fix for the bug the review caught).
- [ ] T045 [P] [US4] Integration test: `supersedesSourceId`-linked revision with a structurally
  different element → conflict raised, existing row's `status` → `'conflicted'`, content
  unchanged (S5); with only wording differences → silent revise, no conflict. Not done —
  requires `ArchitectureIngestConsumerService` (`WorkerAppModule`-exclusive), not booted this
  session; decision logic itself covered directly by `matching.spec.ts`.
- [ ] T046 [P] [US4] Integration test: `supersedesSourceId`-linked revision where a relationship
  disappears → `.deleted` event appended (S6) when not `humanCorrected`; conflict raised with
  `{ absent: true }` when `humanCorrected`. Not done — same worker-in-loop constraint as T045.
- [ ] T047 [US4] Integration test: ingestion targeting a `humanCorrected` element/relationship
  always conflicts, regardless of content (FR-014, unconditional). Not done — same constraint.

**Checkpoint**: US4 independently deliverable and testable.

---

## Phase 8: User Story 5 - Stale architecture is visibly stale (Priority: P3)

**Goal**: age is visible and travels with content used as context.

**Independent Test**: ingest content from an old document; confirm its age is visible on the map
and to the investigation (per spec.md).

- [x] T048 [P] [US5] Surface `lastObservedAt`/`ageDays` in `ArchitectureMapPage.tsx`'s
  element/relationship rows (staleness badge). Done 2026-09-11, computed client-side
  (`architectureAgeDays`) since the read route itself doesn't return `ageDays` — see the
  resume-session note above (the M5/T036 claim corrected).
- [ ] T049 [P] [US5] Integration test confirming `ageDays` reaches the diagnosis agent's tool
  response (already wired by T032 — this test closes the loop for US5 specifically). Not done —
  the projection sits inside a large private method of `DiagnosisService` with a heavy
  constructor; see the resume-session note above for why this wasn't force-tested.

**Checkpoint**: US5 independently deliverable and testable.

---

## Phase 9: Docs, cross-cutting, and polish

- [x] T050 `apps/docs/src/pages/architecture-map/ArchitectureMap.tsx` + route in `App.tsx` + `nav.ts`
  entry + `DocsIndex` card (FR-025/S8) — upload flow, confidence/staleness reading, correcting the
  map, WITH annotated screenshots. **Done 2026-09-11 at a different, more consistent path**:
  `apps/docs/src/pages/integrations/ArchitectureMap.tsx`, route `/integrations/architecture-map` —
  matches this repo's own sibling-page convention (`VendorStatusWatch.tsx`, `CortexXdr.tsx`, …)
  and, concretely, fixes a real dangling link (`VendorStatusWatch.tsx` already linked to exactly
  this path before the page existed). Screenshots are `screenshot-pending` placeholders (T052 not
  done yet), never fabricated.
- [x] T051 [P] Audit trail spot-check: confirm the global `AuditInterceptor` fires on every
  mutating architecture-map route with no per-route wiring (R8) — one assertion added to an
  existing audit-coverage integration spec, not a new mechanism. Done 2026-09-11 in
  `audit.integration-spec.ts`.
- [ ] T052 Deployed walkthrough doc with screenshots (mirrors the operator's established pattern
  for other recent features), recorded in the plan's Active-plan pointer once shipped. **Not
  done** — genuinely environment-gated (needs a real deployed org to click through), consistent
  with this session's own established pattern for other environment-gated tasks. The docs page's
  `screenshot-pending` placeholders name exactly what's needed once someone runs it.
- [x] T053 Run the full test suite (`pnpm test` unit; `pnpm nx run-many -t test:integration` for
  the new Testcontainers specs) and fix anything red before opening the PR.

---

## Dependencies & execution order

1. Phase 1 (Setup) → Phase 2 (Foundational) — hard blocker for everything below.
2. Phase 3 (US1 ingestion, P1) — MVP core; depends only on Phase 2.
3. Phase 4 (US1 vision, P1) — depends on Phase 3.
4. Phase 5 (US2 consumption, P1) — depends only on Phase 2 (the read side is independent of the
   write side finishing) — can run in parallel with Phase 3/4 if staffed separately.
5. Phase 6 (US3 correction, P1) — depends on Phase 2 (read/correct against Foundational's store);
   benefits from Phase 3 existing (something to correct) but is independently testable via T038's
   manual-creation routes alone.
6. Phase 7 (US4 re-ingestion, P2) — depends on Phase 3 (needs the ingestion path) and Phase 2's
   matching algorithm.
7. Phase 8 (US5 staleness, P3) — depends on Phase 5/6 (needs both consumption and the map view to
   surface age in).
8. Phase 9 (Docs/polish) — last, after every user story phase.

## Parallel execution notes

- T006-T011, T016-T017 (Phase 2) are independent files — run in parallel.
- Phase 3 and Phase 5 touch disjoint files (`architecture-map.controller.ts`/consumer vs.
  `org-memory-read.service.ts`/`diagnosis.service.ts`) — a second engineer/session can start
  Phase 5 immediately after Phase 2 without waiting on Phase 3.
- T039/T040 (web UI) are independent of the backend integration tests in the same phase.

## Suggested MVP scope

User Story 1 (Phases 1-4) + User Story 2 (Phase 5) — an admin can upload a document and an
investigation actually uses it. User Story 3 (correction) is P1 too per the operator's explicit
priority call in spec.md, so a true MVP per this spec's own priorities is Phases 1-6.
