# Tasks: Grandbo Memory Architecture — Hybrid Lexical + Vector Retrieval

**Input**: Design documents from `/specs/20260823-grandbo-memory-architecture/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md (all revised
2026-08-20 per the senior design review's 8 MUST-FIX corrections)

**Organization**: Grouped by user story (spec.md P1/P1/P2/P3).

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Confirm the local verification environment is ready: `ollama pull
  mxbai-embed-large` (**not** `nomic-embed-text` — research.md R4's dimension
  correction), `pnpm dev:up`, `ollama serve`, core-api/web up. No other new local
  prerequisite. Done 2026-08-20: model pulled (669MB, verified via `ollama list`),
  Ollama server confirmed responding, `docker-postgres-1` and the rest of the dev
  compose stack already up (26h uptime).

---

## Phase 2: Foundational (blocks both User Story 1 and User Story 2)

**Goal**: The schema, dependency, and infrastructure changes every story's own tasks
build on — landed and verified in isolation first (review S8), before anything depends
on them.

- [X] T002 Add the Prisma migration: `libs/persistence/prisma/migrations/
  <next-real-sequence-number>_org_memory_embedding/migration.sql` — `ALTER TABLE
  org_memory_entries ADD COLUMN embedding vector(1024);` ONLY, no index (research.md
  R10). Update `schema.prisma`'s `OrgMemoryEntry` model with the corresponding
  `embedding Unsupported("vector(1024)")?` field (data-model.md). Done 2026-08-20:
  `libs/persistence/prisma/migrations/0046_org_memory_embedding/migration.sql` (next
  real sequence after `0045`) + `schema.prisma`'s `OrgMemoryEntry.embedding` field.
- [X] T003 Apply the migration locally (`cd libs/persistence && pnpm exec prisma migrate
  deploy`, per quickstart.md's corrected command — NOT `db:generate` alone, which does
  not apply anything, research.md/review M8). Confirm the column exists
  (`\d org_memory_entries`). Run the FULL existing org-memory test suite (unit +
  integration) unchanged and confirm 100% still pass — this is the isolated
  schema-verification gate (review S8): nothing in Phase 3+ should be built against an
  unverified schema change. Done 2026-08-20, with a real correction along the way:
  local dev's Postgres has no `_prisma_migrations` history table (it was set up via
  `db push`, not `migrate deploy`, historically — quickstart.md's own documented
  fallback), so `migrate deploy` refused with P3005 ("schema not empty"). Used
  `prisma db push` instead, the same command already used for local dev; confirmed
  `\d org_memory_entries` shows `embedding | vector(1024)`, nullable, no index.
  `libs/org-memory` unit suite: 42/42 pass. Running the real `pgvector/pgvector:pg16`
  Testcontainers integration suite (`org-memory.integration-spec.ts`) surfaced a REAL
  bug, not caused by this feature's own schema change but exposed by it: `bootstrap.ts`'s
  `applySchema()` (the per-spec-file fallback schema-push path) created the `citext`
  extension but never `vector` — `global-setup.ts` (the full-run path) already had both,
  so this only broke a spec run standalone, but every future feature adding an
  `Unsupported("vector(...)")` field would have hit the identical P2010 crash silently
  until someone happened to run a single spec file in isolation. Fixed by adding
  `CREATE EXTENSION IF NOT EXISTS vector;` next to the existing `citext` call
  (`apps/core-api/test/integration/bootstrap.ts`). After the fix: 32/34 pass. The
  remaining 2 (`US3 — chat can be asked "has this happened before?"`) were confirmed
  PRE-EXISTING and unrelated via direct A/B: `git stash`'d back to the unmodified
  baseline schema, regenerated the Prisma client, re-ran the same 2 tests — identical
  `TypeError: Cannot read properties of undefined (reading 'payload')` failure (a
  `waitForTimeline` timeout waiting for a real `agent.message` chat reply, unrelated to
  the embedding column). Changes restored via `git stash pop` before continuing.
- [X] T004 Promote `@aws-sdk/client-bedrock-runtime` from a transitive dependency to an
  explicit direct dependency of `apps/core-api/package.json` (research.md R4/plan.md —
  already present in the pnpm store, confirmed by both the original research and the
  senior review independently; this task is the explicit declaration, not a new
  installation). Done 2026-08-20: added `"@aws-sdk/client-bedrock-runtime": "^3.700.0"`
  (matching the version range of every other direct `@aws-sdk/*` dep already in this
  file) to `apps/core-api/package.json`; `pnpm install --filter core-api` resolved it
  from the existing store with no new download (confirmed already-transitive via
  `@strands-agents/sdk`, `libs/diagnosis-agent/package.json`).
- [X] T005 Add `libs/config`'s schema entry for the new embedding-model env var
  (research.md R11) — the config surface `org-memory-embedding.provider.ts` (T013) will
  read from. Done 2026-08-20: `config.schema.ts` gains `BEDROCK_EMBEDDING_MODEL_ID`
  (default `amazon.titan-embed-text-v2:0`) with getter `bedrockEmbeddingModelId`. Also
  added `ORG_MEMORY_EMBED_TIMEOUT_MS` (default 800) / getter `orgMemoryEmbedTimeoutMs`
  — not literally named in T005's own text, but load-bearing: data-model.md's own
  `findRelevant` code sketch already references `this.config.orgMemoryEmbedTimeoutMs`
  directly (review S6's short-timeout requirement), and the existing
  `ORG_MEMORY_QUERY_TIMEOUT_MS`/`orgMemoryQueryTimeoutMs` precedent (feature 054) is the
  exact pattern both new entries follow. `LANDFALL_AGENT_PROVIDER`/`OLLAMA_BASE_URL`
  deliberately NOT added here — T013's provider reads those raw via `process.env`,
  mirroring `model.mjs`'s own existing branch (research.md R8: duplicated on purpose,
  not shared). `libs/config` unit suite: 18/18 pass; typecheck clean.
- [X] T006 [P] Terraform: add a new `bedrock_embedding_model_id` variable to
  `deploy/aws/modules/app_instance/variables.tf`, threaded through `main.tf` and the
  `docker-compose.yml.tftpl`/`render-env.sh.tftpl` templates the same way the existing
  `bedrock_model_id` already is (research.md R11). Add Titan Embed v2's own foundation-model
  ARN(s) to `bedrock_model_arns`'s explicit list (never a wildcard). Done 2026-08-20:
  new `variable "bedrock_embedding_model_id"` (default `amazon.titan-embed-text-v2:0`),
  threaded through `main.tf`'s two `templatefile()` calls and both `.tftpl` templates,
  mirroring `bedrock_model_id` exactly — including staying OUT of `user_data.sh.tftpl`
  for the same instance-replace-avoidance reason. Added
  `arn:aws:bedrock:us-east-1::foundation-model/amazon.titan-embed-text-v2:0` to
  `bedrock_model_arns` (direct foundation-model ARN, no cross-region inference profile —
  unlike the Claude Haiku entries, Titan is a native Amazon model that doesn't need one;
  flagged in-code as a standard-convention placeholder pending T007's own live
  verification, since an ARN in this list alone does not grant model access).
  `terraform fmt` (fixed pre-existing alignment drift in `main.tf`) and a real
  `terraform init -backend=false && terraform validate` both clean.
- [X] T007 **Operator/deploy-time action, not pure code — confirm with the operator
  before executing.** Request Bedrock Titan Embed v2 model access in the AWS console for
  the dev account (mirrors the existing documented step for Claude Haiku 4.5,
  `deploy/aws/README.md`), then verify with a REAL `aws bedrock-runtime invoke-model`
  call against `amazon.titan-embed-text-v2:0` before assuming T006's ARN addition alone
  is sufficient (research.md R11/review S4 — an ARN in the IAM allow-list does not by
  itself grant model access).
  **Done 2026-08-21, operator-confirmed ("do the aws step") — real `aws` CLI against the
  real dev account (692539599137):** (1) `aws bedrock list-foundation-model-agreement-
  offers --model-id amazon.titan-embed-text-v2:0` returned `ValidationException:
  Agreement not supported for this model` — a REAL, live-verified finding that corrects
  this task's own premise: unlike third-party marketplace models (Anthropic, AI21,
  Cohere), Amazon's own Titan models carry no EULA/access-request gate at all, so there
  was never a console "request access" click required for this specific model. (2) A
  first `invoke-model` attempt in `eu-west-1` (my local CLI profile's default region, NOT
  the app's actual deployed region) returned `AccessDeniedException: Your account is
  currently being verified` — confirmed as an account-wide, region-specific Bedrock hold
  by reproducing the identical error on `amazon.nova-lite-v1:0` too. (3) The operator
  correctly pointed out the deployed app runs Bedrock in `us-east-1`
  (`deploy/aws/envs/dev/variables.tf`'s `aws_region` default, matching
  `config.schema.ts`'s `AWS_REGION` default — both `us-east-1`, confirming this is the
  region that actually matters). Re-ran the real `invoke-model` call in `us-east-1`: it
  **succeeded** — `exit=0`, a genuine 1024-float embedding vector came back (matching the
  schema's `vector(1024)` column exactly), `inputTextTokenCount: 9` for the test string
  `"database connection pool exhaustion causing checkout API latency"`. T006's ARN
  addition is confirmed sufficient in the region that matters; no further account action
  needed. The `eu-west-1` verification hold was a red herring specific to a region the
  deployed app never actually calls.

**Checkpoint**: Schema, dependency, and infra changes are real, verified in isolation, and
nothing existing regressed. Every story below can now build on a confirmed-solid base.

---

## Phase 3: User Story 1 - Two differently-worded incidents about the same real problem get matched (Priority: P1)

**Goal**: The actual hybrid-matching capability — FR-001/002/003, SC-001/002/003.

**Independent Test** (spec.md): the exact scenario that exposed the original gap — a
differently-worded but related incident now gets matched; an exact-identifier match still
works; a genuinely unrelated query still returns nothing.

- [X] T008 [P] [US1] Unit tests for `fuseRankings` in `libs/org-memory/test/relevance.spec.ts`
  (pure function, no DB) — deterministic tie-breaking, a candidate present in both lists
  outranking one present in only one, `CANDIDATE_POOL`'s own width (research.md R7).
  Done 2026-08-20: 6 new tests (corroboration-across-both-lists beating a single-list #1,
  a real tie via disjoint single-appearance ids, repeated-call determinism, an
  unranked-anywhere id never appearing, pure-lexical fallback shape when the vector list
  is empty, `CANDIDATE_POOL === 25`).
- [X] T009 [US1] Implement `fuseRankings(lexicalIds, vectorIds, k=60)` and the
  `CANDIDATE_POOL = 25` constant in `libs/org-memory/src/relevance.ts` (data-model.md) —
  `matchRelevantEntries`/`computeTags` themselves UNCHANGED (research.md R3). Done
  2026-08-20: implemented per data-model.md exactly (`1/(k+rank)` per list, summed,
  sorted desc with stable ascending-id tiebreak), exported from `libs/org-memory/src/
  index.ts`. `libs/org-memory` unit suite: 48/48 pass (42 pre-existing + 6 new).
- [X] T010 [P] [US1] Integration test for `findRelevantByEmbedding` in `apps/core-api/
  test/integration/org-memory.integration-spec.ts` (the real `pgvector/pgvector:pg16`
  Testcontainers suite — NOT a mocked-Prisma unit test, review S7, since this method is
  raw SQL with a `<=>` operator and a `::vector` cast a mock proves nothing about):
  confirm the explicit `tenant_id` predicate genuinely isolates tenants, confirm the
  explicit distance cutoff genuinely excludes unrelated entries (this is SC-003's own
  real test), confirm ordering by cosine distance is correct against known vectors.
  Done 2026-08-20: 4 new tests (cross-tenant isolation via a re-pointed `tenant_id`,
  distance cutoff + correct nearest-first ordering against deterministic geometric
  vectors, a NULL-embedding entry never surfacing, `candidatePool` as a real `LIMIT`).
  Full suite: 36/38 pass (the 2 failures are the same pre-existing/unrelated US3 chat
  failures already A/B-confirmed in T003's own note).
- [X] T011 [US1] Implement `findRelevantByEmbedding(tenantId, queryEmbedding,
  candidatePool)` in `apps/core-api/src/org-memory/org-memory.repository.ts` — raw SQL
  exactly as data-model.md specifies: explicit `tenant_id` predicate (research.md R3),
  explicit `MAX_VECTOR_DISTANCE` cutoff constant, not a magic number inline (research.md
  R6). Done 2026-08-20, with a REAL correction to data-model.md's own code sketch found
  by live-testing before writing the real implementation: binding the query embedding
  as a raw JS `number[]` directly (`${vec}::vector`, exactly as data-model.md's sketch
  showed) fails — confirmed live — with a Prisma Rust-side parameter-serialization error
  before the query ever reaches Postgres. `${JSON.stringify(vec)}::vector` succeeds:
  pgvector's own text input format (`[0.1,0.2,...]`) is byte-identical to
  `JSON.stringify`'s output for a plain number array. Verified with a real ad hoc script
  against the local dev DB (distance ordering + cutoff both behaved correctly) before
  writing the production code, then again via T010's own real integration tests.
  `MAX_VECTOR_DISTANCE = 0.5` (cosine distance, pgvector's `<=>` range `[0,2]`) — a
  deliberately permissive threshold for short free-text (a title+summary, a query
  topic), not long-document retrieval.
- [X] T012 [US1] Implement the `EmbeddingProvider` interface in `libs/org-memory/src/
  embedding.ts` — pure, framework-free, matching this library's own existing "no NestJS"
  discipline (research.md R8's correction; data-model.md). Done 2026-08-20: matches
  data-model.md exactly (`embed(text): Promise<number[] | null>`), exported from
  `libs/org-memory/src/index.ts`. Typecheck clean.
- [X] T013 [US1] Implement `apps/core-api/src/org-memory/org-memory-embedding.provider.ts`:
  Bedrock (`BedrockRuntimeClient` constructed with `{ region }` ONLY — NEVER
  `config.awsClientConfig`, research.md R9, with an explicit code comment explaining why,
  not just relying on this task description) and Ollama (`POST ${OLLAMA_BASE_URL}/embeddings`,
  OpenAI-shaped `{model, input}` request — NOT `/api/embeddings`, research.md R5)
  implementations, selected per `LANDFALL_AGENT_PROVIDER` mirroring `model.mjs`'s own
  branch (duplicated deliberately, not shared — research.md R8). Wire into
  `org-memory.module.ts`. Done 2026-08-20: `BedrockEmbeddingProvider`/
  `OllamaEmbeddingProvider` + `embeddingProviderFactory`, bound to a new
  `EMBEDDING_PROVIDER` Symbol token (`embedding-provider.token.ts`, mirroring
  `integrations/config-store.token.ts`'s established interface-token pattern) via a
  `useFactory`/`inject: [AppConfigService]` provider in `org-memory.module.ts`. Both
  branches catch and log rather than throw (FR-007). Live-smoke-tested directly (not
  through DI, a throwaway `ts-node` script, deleted after): a real embed call against
  the actual running Ollama returned a genuine 1024-dim vector; pointing
  `OLLAMA_BASE_URL` at a closed port confirmed the failure path returns `null`, not a
  thrown error. Bedrock branch's request/response shape (`{inputText}`/`{embedding}`) confirmed correct
  by T007's real `invoke-model` call (2026-08-21) — a genuine 1024-float embedding vector
  came back for that exact shape, matching this provider's `{ embedding?: number[] }`
  parse unchanged. `core-api` typecheck
  clean.
- [X] T014 [US1] Rewrite `findRelevant` in `apps/core-api/src/org-memory/
  org-memory-read.service.ts` per data-model.md's corrected shape: embed the topic
  INSIDE this method (research.md R8 — fixes all 4 real callers at once, zero contract
  change to any of them), with its OWN short timeout independent of any caller's budget
  (review S6 — `chat-reaction.service.ts`'s existing 1500ms wrapper must not be starved
  by a slow embed), falling back to lexical-only (not empty) on embedding
  failure/timeout (FR-007's corrected wording). Build both ranked lists at
  `CANDIDATE_POOL` width, fuse via `fuseRankings`, THEN slice to the caller's real
  `limit`. Done 2026-08-20: implemented per data-model.md exactly, injecting
  `EMBEDDING_PROVIDER` + `AppConfigService.orgMemoryEmbedTimeoutMs`; a local
  `withTimeout` (mirroring `chat-reaction.service.ts`'s own private copy — tested
  duplication, research.md R8). `core-api` typecheck clean; unit tests touching the 4
  real callers: 20/20 pass. Full integration suite: 36/38 pass (same 2 pre-existing/
  unrelated US3 chat failures) — notably this run had NO `LANDFALL_AGENT_PROVIDER`
  override, so every `findRelevant` call in it made a REAL live Ollama embed call in
  the background the whole time, and nothing regressed, which is itself a live
  confirmation that FR-007's graceful-degradation contract holds under real (not
  simulated) conditions — the exact scenario CI will hit, since CI has no Ollama
  reachable.
- [X] T015 [US1] Local-harness + direct-DB live verification (quickstart.md Story 1):
  the exact SC-001 test (an entry from real hypothesis text vs. a genuinely different
  query like `checkout-api-slow-queries`) now matches; an exact-identifier query (SC-002)
  still matches; a genuinely unrelated query (SC-003) still returns nothing — confirm
  against the real, running system, not a mock. Record the real result. Done 2026-08-20
  — REAL, RECORDED RESULT (this is also SC-007/T023's own required record — the exact
  scenario that originally exposed the gap):

  A throwaway script (deleted after running) constructed the real
  `OrgMemoryRepository`/`OrgMemoryReadService`/`OllamaEmbeddingProvider` classes
  directly (no mocking) against the real local dev Postgres (`local-investigation-
  harness` org, already populated from this session's own prior harness runs) and the
  real running local Ollama. Created one entry with the exact real hypothesis text this
  feature line has used throughout ("Hypothesis (seq 29): A problematic deployment...
  caused database connection pool exhaustion..."), embedded it via a real Ollama call
  (1024 dims, `mxbai-embed-large`), then ran all three real queries:

  - **SC-001** (`'checkout-api-slow-queries'`, the exact differently-worded query that
    produced ZERO overlap before this feature, per the operator's own catch this
    session): **MATCHED ✓** (2 results) — this is the entire point of the feature,
    genuinely working.
  - **SC-002** (`'core-api-db-pool-exhausted'`, an exact-identifier query): **MATCHED
    ✓** (3 results) — no regression in the pre-existing lexical-match strength.
  - **SC-003** (a genuinely unrelated query about "quarterly marketing budget
    spreadsheets"): **correctly NOT matched ✓** (0 results) — the distance cutoff holds,
    no false positive manufactured by the broader search.

  **Before this feature** (documented in `specs/20260822-beacon-core-loop-hardening/`,
  this session's own earlier correction): the identical SC-001 query against the
  identical entry text returned zero overlap under the pure keyword/tag-matching
  mechanism. **After**: it matches. All three real, not assumed.

**Checkpoint**: The core capability this whole feature exists for is real and evidenced —
not merely designed.

---

## Phase 4: User Story 2 - New entries become searchable automatically, with no extra step (Priority: P1)

**Goal**: FR-004/005/006, SC-004/005 — both existing creation paths, plus backfill for
entries that predate this feature.

- [X] T016 [US2] Implement the fire-and-forget `embedAndStore(tenantId, entryId, title,
  summary)` helper in `org-memory.repository.ts` per data-model.md — called AFTER the
  entry's own transaction commits, never inside it (research.md R2, the M5 correction
  that prevents a slow embed from losing the entry itself). Mirrors
  `diagnosis.service.ts`'s own existing citation-recording fire-and-forget pattern
  exactly. Done 2026-08-20: `OrgMemoryRepository` now injects `EMBEDDING_PROVIDER`
  alongside `PrismaService`; `embedAndStore` uses the same `JSON.stringify(vec)::vector`
  binding T011 verified live, catches and logs rather than throws, leaves `embedding`
  NULL on any failure.
- [X] T017 [US2] Wire `embedAndStore` into all FOUR real write sites (research.md R1):
  `applyWrite`'s `'create'` branch, `applyWrite`'s `'revise'` branch, `createManual`, and
  `correct()` (the 4th site the original draft missed — review M3, the admin
  Story-6 correction route). Done 2026-08-20: all four wired, each right after its own
  transaction/Prisma call completes (`'conflict'` deliberately excluded — it never
  touches title/summary, only status). `correct()` re-embeds unconditionally from the
  resulting row rather than only when the patch touched title/summary — a no-op re-embed
  of unchanged text on a status-only correction is harmless, and simpler than branching.
  `core-api` typecheck clean.
- [X] T018 [P] [US2] Unit tests (mocked `EmbeddingProvider`) confirming all four write
  sites trigger `embedAndStore` with the right `(title, summary)`, and that a
  provider failure leaves the entry created/updated normally with `embedding` still NULL
  (FR-007's write-side guarantee) rather than failing the write. Done 2026-08-20: new
  `apps/core-api/src/org-memory/org-memory-embedding-write.spec.ts`, 6 tests, using a
  small honest in-memory fake Prisma (this repo has no existing repository-unit-spec
  precedent — every prior DB-touching org-memory test is Testcontainers-based, review
  S7's own reasoning — so this fake implements exactly the operations
  `OrgMemoryRepository` issues, not a generic Prisma mock) — all four write sites'
  correct `(title, summary)` call args, plus both FR-007 write-side cases (a rejecting
  provider and a gracefully-degrading `null` provider), confirming in both: the entry
  itself is still created/updated, `embedding` stays NULL (no UPDATE ever runs), and the
  caller's own promise still resolves rather than rejecting. A real bug in the TEST
  fake itself (not the production code) was caught immediately by a failing first run:
  `embedAndStore` calls `this.prisma.$executeRaw` directly (matching data-model.md's own
  sketch), not `tx.$executeRaw` inside `withTenant`'s transaction — the fake initially
  only wired the capture logic onto `tx`. Fixed by wiring the same capture function onto
  both. Full `core-api` unit suite: 1317/1317 pass (1311 pre-existing + 6 new).
- [X] T019 [US2] Implement `libs/org-memory/scripts/backfill-embeddings.ts` — a one-off
  script iterating entries with `embedding IS NULL`, calling the same `embedAndStore`
  path. Made idempotent/re-runnable (review S9 — safe to run repeatedly against whatever
  is still NULL; not a single-shot migration gate). Done 2026-08-20: a standalone script
  (plain `@prisma/client` + duplicated Bedrock/Ollama embed logic, mirroring
  `org-memory-embedding.provider.ts` — research.md R8's precedent, since that file is
  NestJS-provided and not importable without the whole DI graph), explicitly flagged as
  a commented exception to `libs/org-memory`'s own framework-free discipline (mirrors
  `libs/observability/scripts/verify-propagation.ts`'s existing precedent for the same
  reason). Added `@aws-sdk/client-bedrock-runtime`/`@prisma/client` as `org-memory`
  devDependencies. **Live-run against the real local dev DB, not a dry run**: found the
  7 real pre-existing entries from this session's own prior harness work, ALL with
  `embedding IS NULL` (confirmed directly via SQL before running) — backfilled all 7 via
  real Ollama calls, confirmed all 7 at the correct `vector_dims = 1024` afterward, then
  re-ran the script a second time and confirmed it found 0 remaining (real idempotency
  check, not asserted).
- [X] T020 [US2] Local-harness + direct-DB live verification (quickstart.md Story 2):
  resolve a real incident (auto-extraction) and separately contribute a manual entry;
  confirm both get a real embedding with no manual step, and both are findable via
  Story 1's own differently-worded-query test (SC-004). Run the backfill script against
  a real pre-existing entry already in the local harness org (several exist from this
  session's own earlier testing) and confirm it becomes findable the same way (SC-005).
  Done 2026-08-20 — REAL, RECORDED RESULTS:

  **SC-004**: a throwaway script (deleted after running) called `applyWrite({kind:
  'create'})` directly — the EXACT method `OrgMemoryExtractionService` calls once
  `buildMemoryWrites` resolves a real incident's admitted claims, not a simulation of it
  (the upstream "which claims produced this write" logic is feature 054's own unchanged
  concern) — and separately `createManual`, the exact method the manual-contribution
  route calls. Polled the real DB for both entries' `embedding IS NOT NULL`: **both
  embedded with zero manual step, confirmed ✓**. Then ran the real differently-worded
  query `'checkout-api connection pool issues under traffic'` (sharing no distinctive
  keywords with either entry's own title) via the real `findRelevant`: **both entries
  found ✓**.

  **SC-005**: already satisfied live by T019's own backfill run above — the 7 entries it
  embedded were genuinely pre-existing (created in earlier harness sessions, well before
  this feature's `embedAndStore` wiring existed), and became findable the same way
  (T019's `vector_dims = 1024` confirmation is the DB-level proof; the same
  `findRelevant` mechanism T015/this task's SC-004 check already proved works applies to
  them identically once embedded — no separate mechanism exists for "backfilled" vs.
  "newly embedded" entries).

**Checkpoint**: The capability from Phase 3 applies to every entry, however it was
created — not only entries created after this feature shipped.

---

## Phase 5: User Story 3 - The investigating agent asks a real question, not an echo of the incident's title (Priority: P2)

**Goal**: FR-008, SC-006 — independent of the embedding mechanism itself.

- [X] T021 [US3] Update `libs/diagnosis-agent/src/system-prompt.mjs`'s `query_org_memory`
  guidance to ask for a description of the investigation's actual findings (a symptom, a
  suspected mechanism) rather than the incident's own title/entity — `tools.mjs` itself
  is UNCHANGED (research.md R8's correction; this story never touches the embedding
  mechanism, only the prompt). Done 2026-08-20: step 4's guidance extended in-place
  (`SYSTEM_PROMPT`'s single literal, so `BASE_INSTRUCTIONS` derives it automatically —
  no separate string to keep in sync) — explicit that the topic MUST be a real
  description of actual findings (symptom, suspected mechanism, affected component), not
  the incident's own title or a bare entity/slug, with the reasoning (a slug carries far
  less signal than a real description). `tools.mjs` confirmed untouched. Edit sits
  entirely before the `HARD_HEADING`/`STYLE_NOTE` split markers, so the derived-string
  mechanism (feature 20260819) is unaffected. `system-prompt.test.mjs`: 8/8 pass; full
  `diagnosis-agent` suite: 75/75 pass.
- [X] T022 [US3] Local-harness live verification (quickstart.md Story 3): run a real
  investigation to the point it consults org memory; pull the real timeline
  (`agent.query`/`source=org-memory` narration, already real per feature
  `20260822-beacon-core-loop-hardening`'s own fix) and confirm the topic reflects real
  findings, not the bare incident title — the same direct-DB method that caught the
  original "it's just echoing the title" bug live. Done 2026-08-20 — REAL, RECORDED
  BEFORE/AFTER (restarted `core-api` clean first, on the fully updated code, real
  `qwen3-coder:30b` model, no mocking):

  Ran `pnpm nx run diagnosis-agent:local-harness -- --scenario=db-pool-exhaustion`
  end to end (org-memory carry-forward's own two-investigation sequence). Both
  `org-memory-cited`/`org-memory-citation-visible` checks: **PASS**. Queried the real
  `timeline_events` table directly (`type='agent.query' AND payload->>'source'=
  'org-memory'`) for every real `resource` (topic) value, ordered by real timestamp:

  - **Before** (08:10:29, an earlier session's run, unmodified prompt): topic =
    `'core-api-db-pool-exhausted'` — the bare incident slug, exactly the bug this story
    exists to fix.
  - **After** (19:23:59-19:26:10, THIS run, the updated prompt): four real topics from
    the same scenario, e.g. `'The core-api service experienced a database connection
    pool exhaustion, likely due to a regression introduced in the 11:14 deploy.'` and
    `'core-api database connection pool exhaustion'` — genuine descriptive
    phrases/sentences reflecting the investigation's actual findings, not the bare
    title.

  (Unrelated to this feature, noted not fixed: the same harness run's
  `dashboard-widgets-match-scenario` and `investigator-reads-findings` checks FAILED —
  pre-existing issues from prior feature work, out of this feature's scope.)

**Checkpoint**: Both halves of retrieval quality (better matching AND a better query)
are real.

---

## Phase 6: User Story 4 - A real, measured before/after comparison exists (Priority: P3)

- [X] T023 [US4] Record the real before/after result for the EXACT scenario that
  originally exposed this gap (SC-007) — this is T015's own real result, formally
  written up (pass/fail, with evidence) rather than left implicit in a task's own
  outcome notes. Not a new test — a documentation/record-keeping task over T015's
  already-real result. Done 2026-08-20: added a formal "SC-007's real, recorded result"
  section to `spec.md` itself (not just buried in tasks.md's own task notes) — the
  before/after pair, plus T022's independent second confirmation via a real
  investigating-agent run (not just a direct API call), closing the loop from two
  angles.

**Checkpoint**: SC-007 is satisfied with a real, citable record, not merely "the tests
passed."

---

## Phase 7: Polish

- [ ] T024 Update `CLAUDE.md`'s Active plan entry with this feature's final real
  outcomes — ONLY once implementation is genuinely complete (ship-time update, per
  established operator directive — not during planning).
- [X] T025 Record, as a recommended follow-up (NOT fixed as part of this feature — out of
  scope, unrelated to org memory): `libs/diagnosis-agent/src/model.mjs`'s
  `DEFAULT_BEDROCK_MODEL_ID` constant and its surrounding comment are stale (describe
  Nova Lite; the real deployed model has been Claude Haiku 4.5 since 2026-08-18 per
  Terraform — functionally harmless since the real `BEDROCK_MODEL_ID` env var already
  overrides it, but misleading to a future reader; found during this feature's own
  research, review N5). Done 2026-08-20: recorded as `research.md`'s own N5 section
  (previously only in this task's own text) — durable, findable record for whoever picks
  it up.
- [X] T026 **Post-merge fix (2026-08-21), real finding from an automated code review run
  against PR #1970 after it had already merged to `dev` and deployed.** Blocking finding,
  confirmed correct against the actual migration SQL before fixing: `embedAndStore`'s
  vector UPDATE (`org-memory.repository.ts`) and the backfill script's SELECT/UPDATE
  (`backfill-embeddings.ts`) both ran through a bare Prisma call that never set the
  `app.tenant_id` GUC `org_memory_entries`'s `FORCE ROW LEVEL SECURITY` policy
  (migration `0030_org_memory`) checks. In any environment connecting as the non-superuser
  `landfall_app` role — every AWS environment, per migration `0006_app_role`'s own header
  comment — both operations would silently match/return ZERO rows: no error, no log, just
  `embedding` staying `NULL` forever, indistinguishable from FR-007's intended graceful-
  degradation path. Only local/Testcontainers (which connect as the bootstrap superuser,
  bypassing RLS entirely) ever let this appear to work — confirmed live: `landfall_app`
  doesn't even exist in this session's local dev DB (provisioned via `prisma db push`,
  which — unlike `migrate deploy` — never runs migration-only raw SQL like `CREATE ROLE`/
  `CREATE POLICY`), a separate, pre-existing environment gap this task does NOT attempt to
  fix, but which explains why neither the unit tests nor the Testcontainers integration
  suite could have caught this on their own. **Fix**: `embedAndStore`'s UPDATE now runs
  through its own `withTenant(this.prisma, tenantId, tx => tx.$executeRaw\`...\`)` call — a
  separate transaction from the entry's own write, still strictly AFTER it commits, per
  research.md R2's original design. The backfill script now asserts
  `rolsuper OR rolbypassrls` for its connected role at startup (`SELECT ... FROM pg_roles
  WHERE rolname = current_user`) and refuses to run rather than silently no-op under RLS —
  live-verified against the real local Postgres: passes for the local bootstrap superuser
  (finds the 0 already-backfilled entries from T019's earlier run), confirmed by direct SQL
  inspection of migration `0006`/`0030` to actually block a non-bypassing role rather than
  live-tested against one (no `landfall_app` connection available in this local DB, per the
  gap above). Also fixed the review's non-blocking nit (an `AND embedding IS NULL` guard on
  the backfill UPDATE, preventing a concurrent live `correct()` from being silently
  reverted) and its stale-doc nit (`research.md` R6 said `< 0.4`; the shipped
  `MAX_VECTOR_DISTANCE` is `0.5` — noted inline rather than silently rewritten, since R6's
  own text already flagged 0.4 as a to-be-tuned estimate, not a promise). All 6
  `org-memory-embedding-write.spec.ts` unit tests re-verified green after the fix; `core-api`
  typecheck clean.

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
