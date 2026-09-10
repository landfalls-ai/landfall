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
**Owed by a follow-up session** (recorded, not silently skipped, matching this repo's own
convention): the web UI (T039/T040/T048), the docs-site page (T050), the deployed walkthrough
(T052), the local-harness scenario (T035), the manual relationship-creation route (part of T038 —
element creation shipped, relationship creation did not), and the additional integration
coverage for the vision-extraction fallback, the cross-backend relevance merge, and the
conflict/deletion algorithm exercised through the live HTTP+worker path end to end (T026/T029/
T033/T034/T041's remaining cross-tenant-on-elements case/T044-T047/T049/T051) — the underlying
mechanisms these would exercise ARE implemented and unit-tested (`matching.spec.ts` covers the
decision logic directly), but a full worker-in-the-loop integration run was not executed this
session (`ArchitectureIngestConsumerService` is `WorkerAppModule`-exclusive and was not booted
inside the core-api-only integration test app).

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
- [ ] T026 [P] [US1] Unit tests for the redact-before-persist path (a synthetic credential is
  redacted before `redactedText` is ever written) in `apps/core-api/src/architecture-map/test/
  redaction.spec.ts`.
- [ ] T027 [US1] Integration tests (Testcontainers): upload → poll → processed report; rejected
  content type before any store write; blank file → `processed_empty`; RLS cross-tenant read
  denial; `member` vs `admin` gating on every route (M3) in `apps/core-api/src/architecture-map/
  test/ingestion.integration-spec.ts`.

**Checkpoint**: US1 independently deliverable and testable.

---

## Phase 4: User Story 1 continued — vision extraction (Priority: P1)

- [ ] T028 [US1] Extend `extractArchitecture` call sites to pass an `ImageBlock` for images/
  image-only PDFs; local-`ollama` fallback to text-only with a stated ingestion-report
  limitation (`research.md` R5/R18).
- [ ] T029 [P] [US1] Integration test: image upload produces `confidence: 'unconfirmed'` content
  (or a stated text-only-fallback note in local dev).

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
- [ ] T033 [P] [US2] Integration test: `findRelevant()` returns architecture content merged with
  org-memory content, correctly ranked, across all three `MEMORY_RETRIEVER` backends
  (postgres/in-memory/zep-with-Postgres-citation-fallback) — confirms M2's backend-agnostic fix.
- [ ] T034 [P] [US2] Integration test: architecture sub-query timeout/failure degrades to
  org-memory-only result within the existing latency budget, never blocking investigation start
  (FR-018).
- [ ] T035 [US2] `libs/diagnosis-agent/local-harness/checks/architecture-map.ts`: seed an
  `ArchitectureElement`/`Relationship` pair directly via the store, assert a real investigation's
  `query_org_memory` result surfaces it with attribution.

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
  manual creation, `sourceId: null`.
- [ ] T039 [P] [US3] `apps/web/src/features/architecture-map/ArchitectureMapPage.tsx`: map view
  with confidence/staleness badges, conflicts panel.
- [ ] T040 [P] [US3] `apps/web/src/features/architecture-map/UploadArchitectureDocModal.tsx`:
  upload form incl. the `supersedesSourceId` picker (M9).
- [ ] T041 [US3] Integration tests: non-admin member gets `403` on every mutating route, `200` on
  every read route; a correction is reflected immediately and marks `humanCorrected`;
  cross-tenant read/write both denied (M3).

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
  unchanged (S5); with only wording differences → silent revise, no conflict.
- [ ] T046 [P] [US4] Integration test: `supersedesSourceId`-linked revision where a relationship
  disappears → `.deleted` event appended (S6) when not `humanCorrected`; conflict raised with
  `{ absent: true }` when `humanCorrected`.
- [ ] T047 [US4] Integration test: ingestion targeting a `humanCorrected` element/relationship
  always conflicts, regardless of content (FR-014, unconditional).

**Checkpoint**: US4 independently deliverable and testable.

---

## Phase 8: User Story 5 - Stale architecture is visibly stale (Priority: P3)

**Goal**: age is visible and travels with content used as context.

**Independent Test**: ingest content from an old document; confirm its age is visible on the map
and to the investigation (per spec.md).

- [ ] T048 [P] [US5] Surface `lastObservedAt`/`ageDays` in `ArchitectureMapPage.tsx`'s
  element/relationship rows (staleness badge).
- [ ] T049 [P] [US5] Integration test confirming `ageDays` reaches the diagnosis agent's tool
  response (already wired by T032 — this test closes the loop for US5 specifically).

**Checkpoint**: US5 independently deliverable and testable.

---

## Phase 9: Docs, cross-cutting, and polish

- [ ] T050 `apps/docs/src/pages/architecture-map/ArchitectureMap.tsx` + route in `App.tsx` + `nav.ts`
  entry + `DocsIndex` card (FR-025/S8) — upload flow, confidence/staleness reading, correcting the
  map, WITH annotated screenshots.
- [ ] T051 [P] Audit trail spot-check: confirm the global `AuditInterceptor` fires on every
  mutating architecture-map route with no per-route wiring (R8) — one assertion added to an
  existing audit-coverage integration spec, not a new mechanism.
- [ ] T052 Deployed walkthrough doc with screenshots (mirrors the operator's established pattern
  for other recent features), recorded in the plan's Active-plan pointer once shipped.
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
