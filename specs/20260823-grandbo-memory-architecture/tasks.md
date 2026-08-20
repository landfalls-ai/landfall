# Tasks: Grandbo Memory Architecture — Hybrid Lexical + Vector Retrieval

**Input**: Design documents from `/specs/20260823-grandbo-memory-architecture/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md (all revised
2026-08-20 per the senior design review's 8 MUST-FIX corrections)

**Organization**: Grouped by user story (spec.md P1/P1/P2/P3).

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [ ] T001 Confirm the local verification environment is ready: `ollama pull
  mxbai-embed-large` (**not** `nomic-embed-text` — research.md R4's dimension
  correction), `pnpm dev:up`, `ollama serve`, core-api/web up. No other new local
  prerequisite.

---

## Phase 2: Foundational (blocks both User Story 1 and User Story 2)

**Goal**: The schema, dependency, and infrastructure changes every story's own tasks
build on — landed and verified in isolation first (review S8), before anything depends
on them.

- [ ] T002 Add the Prisma migration: `libs/persistence/prisma/migrations/
  <next-real-sequence-number>_org_memory_embedding/migration.sql` — `ALTER TABLE
  org_memory_entries ADD COLUMN embedding vector(1024);` ONLY, no index (research.md
  R10). Update `schema.prisma`'s `OrgMemoryEntry` model with the corresponding
  `embedding Unsupported("vector(1024)")?` field (data-model.md).
- [ ] T003 Apply the migration locally (`cd libs/persistence && pnpm exec prisma migrate
  deploy`, per quickstart.md's corrected command — NOT `db:generate` alone, which does
  not apply anything, research.md/review M8). Confirm the column exists
  (`\d org_memory_entries`). Run the FULL existing org-memory test suite (unit +
  integration) unchanged and confirm 100% still pass — this is the isolated
  schema-verification gate (review S8): nothing in Phase 3+ should be built against an
  unverified schema change.
- [ ] T004 Promote `@aws-sdk/client-bedrock-runtime` from a transitive dependency to an
  explicit direct dependency of `apps/core-api/package.json` (research.md R4/plan.md —
  already present in the pnpm store, confirmed by both the original research and the
  senior review independently; this task is the explicit declaration, not a new
  installation).
- [ ] T005 Add `libs/config`'s schema entry for the new embedding-model env var
  (research.md R11) — the config surface `org-memory-embedding.provider.ts` (T013) will
  read from.
- [ ] T006 [P] Terraform: add a new `bedrock_embedding_model_id` variable to
  `deploy/aws/modules/app_instance/variables.tf`, threaded through `main.tf` and the
  `docker-compose.yml.tftpl`/`render-env.sh.tftpl` templates the same way the existing
  `bedrock_model_id` already is (research.md R11). Add Titan Embed v2's own foundation-model
  ARN(s) to `bedrock_model_arns`'s explicit list (never a wildcard).
- [ ] T007 **Operator/deploy-time action, not pure code — confirm with the operator
  before executing.** Request Bedrock Titan Embed v2 model access in the AWS console for
  the dev account (mirrors the existing documented step for Claude Haiku 4.5,
  `deploy/aws/README.md`), then verify with a REAL `aws bedrock-runtime invoke-model`
  call against `amazon.titan-embed-text-v2:0` before assuming T006's ARN addition alone
  is sufficient (research.md R11/review S4 — an ARN in the IAM allow-list does not by
  itself grant model access).

**Checkpoint**: Schema, dependency, and infra changes are real, verified in isolation, and
nothing existing regressed. Every story below can now build on a confirmed-solid base.

---

## Phase 3: User Story 1 - Two differently-worded incidents about the same real problem get matched (Priority: P1)

**Goal**: The actual hybrid-matching capability — FR-001/002/003, SC-001/002/003.

**Independent Test** (spec.md): the exact scenario that exposed the original gap — a
differently-worded but related incident now gets matched; an exact-identifier match still
works; a genuinely unrelated query still returns nothing.

- [ ] T008 [P] [US1] Unit tests for `fuseRankings` in `libs/org-memory/test/relevance.spec.ts`
  (pure function, no DB) — deterministic tie-breaking, a candidate present in both lists
  outranking one present in only one, `CANDIDATE_POOL`'s own width (research.md R7).
- [ ] T009 [US1] Implement `fuseRankings(lexicalIds, vectorIds, k=60)` and the
  `CANDIDATE_POOL = 25` constant in `libs/org-memory/src/relevance.ts` (data-model.md) —
  `matchRelevantEntries`/`computeTags` themselves UNCHANGED (research.md R3).
- [ ] T010 [P] [US1] Integration test for `findRelevantByEmbedding` in `apps/core-api/
  test/integration/org-memory.integration-spec.ts` (the real `pgvector/pgvector:pg16`
  Testcontainers suite — NOT a mocked-Prisma unit test, review S7, since this method is
  raw SQL with a `<=>` operator and a `::vector` cast a mock proves nothing about):
  confirm the explicit `tenant_id` predicate genuinely isolates tenants, confirm the
  explicit distance cutoff genuinely excludes unrelated entries (this is SC-003's own
  real test), confirm ordering by cosine distance is correct against known vectors.
- [ ] T011 [US1] Implement `findRelevantByEmbedding(tenantId, queryEmbedding,
  candidatePool)` in `apps/core-api/src/org-memory/org-memory.repository.ts` — raw SQL
  exactly as data-model.md specifies: explicit `tenant_id` predicate (research.md R3),
  explicit `MAX_VECTOR_DISTANCE` cutoff constant, not a magic number inline (research.md
  R6).
- [ ] T012 [US1] Implement the `EmbeddingProvider` interface in `libs/org-memory/src/
  embedding.ts` — pure, framework-free, matching this library's own existing "no NestJS"
  discipline (research.md R8's correction; data-model.md).
- [ ] T013 [US1] Implement `apps/core-api/src/org-memory/org-memory-embedding.provider.ts`:
  Bedrock (`BedrockRuntimeClient` constructed with `{ region }` ONLY — NEVER
  `config.awsClientConfig`, research.md R9, with an explicit code comment explaining why,
  not just relying on this task description) and Ollama (`POST ${OLLAMA_BASE_URL}/embeddings`,
  OpenAI-shaped `{model, input}` request — NOT `/api/embeddings`, research.md R5)
  implementations, selected per `LANDFALL_AGENT_PROVIDER` mirroring `model.mjs`'s own
  branch (duplicated deliberately, not shared — research.md R8). Wire into
  `org-memory.module.ts`.
- [ ] T014 [US1] Rewrite `findRelevant` in `apps/core-api/src/org-memory/
  org-memory-read.service.ts` per data-model.md's corrected shape: embed the topic
  INSIDE this method (research.md R8 — fixes all 4 real callers at once, zero contract
  change to any of them), with its OWN short timeout independent of any caller's budget
  (review S6 — `chat-reaction.service.ts`'s existing 1500ms wrapper must not be starved
  by a slow embed), falling back to lexical-only (not empty) on embedding
  failure/timeout (FR-007's corrected wording). Build both ranked lists at
  `CANDIDATE_POOL` width, fuse via `fuseRankings`, THEN slice to the caller's real
  `limit`.
- [ ] T015 [US1] Local-harness + direct-DB live verification (quickstart.md Story 1):
  the exact SC-001 test (an entry from real hypothesis text vs. a genuinely different
  query like `checkout-api-slow-queries`) now matches; an exact-identifier query (SC-002)
  still matches; a genuinely unrelated query (SC-003) still returns nothing — confirm
  against the real, running system, not a mock. Record the real result.

**Checkpoint**: The core capability this whole feature exists for is real and evidenced —
not merely designed.

---

## Phase 4: User Story 2 - New entries become searchable automatically, with no extra step (Priority: P1)

**Goal**: FR-004/005/006, SC-004/005 — both existing creation paths, plus backfill for
entries that predate this feature.

- [ ] T016 [US2] Implement the fire-and-forget `embedAndStore(tenantId, entryId, title,
  summary)` helper in `org-memory.repository.ts` per data-model.md — called AFTER the
  entry's own transaction commits, never inside it (research.md R2, the M5 correction
  that prevents a slow embed from losing the entry itself). Mirrors
  `diagnosis.service.ts`'s own existing citation-recording fire-and-forget pattern
  exactly.
- [ ] T017 [US2] Wire `embedAndStore` into all FOUR real write sites (research.md R1):
  `applyWrite`'s `'create'` branch, `applyWrite`'s `'revise'` branch, `createManual`, and
  `correct()` (the 4th site the original draft missed — review M3, the admin
  Story-6 correction route).
- [ ] T018 [P] [US2] Unit tests (mocked `EmbeddingProvider`) confirming all four write
  sites trigger `embedAndStore` with the right `(title, summary)`, and that a
  provider failure leaves the entry created/updated normally with `embedding` still NULL
  (FR-007's write-side guarantee) rather than failing the write.
- [ ] T019 [US2] Implement `libs/org-memory/scripts/backfill-embeddings.ts` — a one-off
  script iterating entries with `embedding IS NULL`, calling the same `embedAndStore`
  path. Made idempotent/re-runnable (review S9 — safe to run repeatedly against whatever
  is still NULL; not a single-shot migration gate).
- [ ] T020 [US2] Local-harness + direct-DB live verification (quickstart.md Story 2):
  resolve a real incident (auto-extraction) and separately contribute a manual entry;
  confirm both get a real embedding with no manual step, and both are findable via
  Story 1's own differently-worded-query test (SC-004). Run the backfill script against
  a real pre-existing entry already in the local harness org (several exist from this
  session's own earlier testing) and confirm it becomes findable the same way (SC-005).

**Checkpoint**: The capability from Phase 3 applies to every entry, however it was
created — not only entries created after this feature shipped.

---

## Phase 5: User Story 3 - The investigating agent asks a real question, not an echo of the incident's title (Priority: P2)

**Goal**: FR-008, SC-006 — independent of the embedding mechanism itself.

- [ ] T021 [US3] Update `libs/diagnosis-agent/src/system-prompt.mjs`'s `query_org_memory`
  guidance to ask for a description of the investigation's actual findings (a symptom, a
  suspected mechanism) rather than the incident's own title/entity — `tools.mjs` itself
  is UNCHANGED (research.md R8's correction; this story never touches the embedding
  mechanism, only the prompt).
- [ ] T022 [US3] Local-harness live verification (quickstart.md Story 3): run a real
  investigation to the point it consults org memory; pull the real timeline
  (`agent.query`/`source=org-memory` narration, already real per feature
  `20260822-beacon-core-loop-hardening`'s own fix) and confirm the topic reflects real
  findings, not the bare incident title — the same direct-DB method that caught the
  original "it's just echoing the title" bug live.

**Checkpoint**: Both halves of retrieval quality (better matching AND a better query)
are real.

---

## Phase 6: User Story 4 - A real, measured before/after comparison exists (Priority: P3)

- [ ] T023 [US4] Record the real before/after result for the EXACT scenario that
  originally exposed this gap (SC-007) — this is T015's own real result, formally
  written up (pass/fail, with evidence) rather than left implicit in a task's own
  outcome notes. Not a new test — a documentation/record-keeping task over T015's
  already-real result.

**Checkpoint**: SC-007 is satisfied with a real, citable record, not merely "the tests
passed."

---

## Phase 7: Polish

- [ ] T024 Update `CLAUDE.md`'s Active plan entry with this feature's final real
  outcomes — ONLY once implementation is genuinely complete (ship-time update, per
  established operator directive — not during planning).
- [ ] T025 Record, as a recommended follow-up (NOT fixed as part of this feature — out of
  scope, unrelated to org memory): `libs/diagnosis-agent/src/model.mjs`'s
  `DEFAULT_BEDROCK_MODEL_ID` constant and its surrounding comment are stale (describe
  Nova Lite; the real deployed model has been Claude Haiku 4.5 since 2026-08-18 per
  Terraform — functionally harmless since the real `BEDROCK_MODEL_ID` env var already
  overrides it, but misleading to a future reader; found during this feature's own
  research, review N5).

## Dependencies

- Phase 1 (Setup) blocks everything.
- Phase 2 (Foundational) blocks Phases 3 and 4 — both need the real schema/dependency/infra
  changes, verified in isolation (T003's own gate), before their own work is meaningful.
  T006/T007 (Terraform/model-access) are independent of T002-T005 and can run in parallel
  with them, but T013 (the Bedrock provider implementation) depends on T004
  (dependency) and benefits from T007 having happened first (though can be implemented
  and tested locally via Ollama before T007 completes — production verification only
  needs T007 by the time this feature is actually deployed, not by the time it's coded).
- Within Phase 3 (US1): T008 before T009 (test-first); T010 is independent, can run in
  parallel with T008/T009; T011 depends on T010 (test-first) and T003 (needs the real
  column); T012 is independent, can run in parallel with T008-T011; T013 depends on T012
  (implements its interface) and T004/T005; T014 depends on T009 (fuseRankings),
  T011 (findRelevantByEmbedding), and T013 (needs a real provider to embed with); T015
  depends on all of the above.
- Within Phase 4 (US2): T016 depends on T012/T013 (needs the provider interface/impl
  already built in Phase 3); T017 depends on T016; T018 depends on T017 (test-first would
  be ideal but the fire-and-forget shape is easier to test against the real wiring);
  T019 depends on T016 (reuses the same helper); T020 depends on T017 and T019.
- Phase 5 (US3) is fully independent of Phases 3-4 — could run in parallel with either,
  since it only touches the system prompt.
- Phase 6 (US4) depends on T015 (US1) having already produced a real result to record.
- Phase 7 (Polish) is last.

## Implementation Strategy

**Suggested MVP**: Phase 2 (Foundational) + Phase 3 (User Story 1) — together they deliver
the actual capability this whole feature exists for (real matching across differently-
worded incidents) and are independently demonstrable via T015 without Phase 4/5/6 being
done. Phase 4 (both creation paths + backfill) is the next real increment; Phase 5 is a
small, independent, parallel-friendly refinement; Phase 6 is a documentation task over
already-real evidence.

**Incremental delivery**: each phase's Checkpoint is a real, independently-meaningful
increment — matches this whole feature line's own established discipline of never
claiming a checkpoint that isn't backed by a real, live-verified result.
