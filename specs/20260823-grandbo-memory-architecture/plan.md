# Implementation Plan: Grandbo Memory Architecture — Hybrid Lexical + Vector Retrieval

**Branch**: `20260823-grandbo-memory-architecture` | **Date**: 2026-08-20, revised 2026-08-20 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260823-grandbo-memory-architecture/spec.md`

**Revision note (2026-08-20)**: revised after the mandatory senior design review (constitution
v1.4.1) found 8 MUST-FIX errors — several of which, under this feature's own FR-007
graceful-degradation rule, would have made the feature silently do nothing while appearing
to ship (a dimension mismatch breaking every local write; a 404 URL; a Bedrock client that
would silently target LocalStack in every deployed environment). Two direct contradictions
between this file and research.md/data-model.md (where embedding writes happen relative to
the entry's own transaction; where query-time embedding lives) are resolved here in favor of
the corrected, verified design — see research.md R1-R11 for the full trace, including three
live empirical tests (a real local Ollama call, a real Postgres query-plan check) the review
ran that this plan's original draft had no equivalent evidence for.

## Summary

Add vector-similarity matching alongside org memory's existing keyword/tag matching — not
replacing it. A `vector(1024)` column on `org_memory_entries`, using the Postgres `vector`
extension already enabled and unused since migration `0007`. Entries are embedded
AFTER their own creation/update transaction commits (fire-and-forget, mirroring this
codebase's own existing citation-recording pattern) at all FOUR existing write sites.
Query-time embedding lives inside `findRelevant` itself, fixing all four real callers at
once. The two ranked lists (unchanged JS-side tag scoring, new SQL-side cosine-similarity
scoring with an explicit distance cutoff) are built over a wider candidate pool and fused
via Reciprocal Rank Fusion, then truncated to the caller's real limit. A secondary fix
improves the query topic itself (system prompt only, independent of the embedding
mechanism). No new external service.

## Technical Context

**Language/Version**: TypeScript (NestJS `apps/core-api`, `libs/org-memory`). `libs/diagnosis-agent` is NOT touched by the embedding mechanism itself (research.md R8's correction) — only `system-prompt.mjs`'s query-topic guidance (Story 3) changes there.
**Primary Dependencies**: `@aws-sdk/client-bedrock-runtime` — already transitively present, promoted to an explicit direct dependency of `apps/core-api`. No other new package. Local embedding uses a plain `fetch` against Ollama's existing OpenAI-compatible `/v1/embeddings` route (research.md R5) — the SAME base URL/convention `model.mjs` already uses for chat, no new convention.
**Storage**: `org_memory_entries` gains one nullable `vector(1024)` column, NO index this pass (research.md R10 — a real empirical measurement found an HNSW index isn't chosen by the planner at this feature's actual scale, and a plain sequential exact-KNN scan is both faster and more correct there). New Prisma migration, next real sequence number after `0007` in this repo's own migration list (confirmed at task-writing time, not guessed here).
**Testing**: `libs/org-memory/test/relevance.spec.ts` extended with `fuseRankings`'s own pure-function tests. The new `findRelevantByEmbedding` repository method is raw SQL with a `<=>` operator and a `::vector` cast — a mocked Prisma client proves nothing about it (research.md/review S7), so it is verified in `apps/core-api/test/integration/org-memory.integration-spec.ts` (the real `pgvector/pgvector:pg16` Testcontainers suite that already covers `findRelevant`), not core-api's mocked-Prisma unit suite. A first, isolated task adds the column + confirms every EXISTING org-memory read/write still compiles and passes before anything new depends on the column (review S8).
**Target Platform**: Unchanged — `core-api` (Fly.io/AWS), local-dev/Ollama path.
**Project Type**: Backend-only — `apps/core-api/src/org-memory`, `libs/org-memory/src`, one line in `libs/diagnosis-agent/src/system-prompt.mjs`, plus Terraform/config changes.
**Performance Goals**: Query-time embedding adds one real network round-trip to `findRelevant` — given `chat-reaction.service.ts` already wraps `findRelevant` in a hard 1500ms timeout (a real, existing budget the embedding call must fit inside, review S6), the embedding call itself gets its OWN short timeout (shorter than any caller's own budget) with a lexical-only fallback on timeout — never a whole-call failure. Write-time embedding is explicitly OUTSIDE the entry's own transaction (research.md R2) — not latency-sensitive, and cannot block or fail entry creation.
**Constraints**: The existing lexical matcher (`computeTags`/`matchRelevantEntries`) MUST NOT be replaced or re-implemented in SQL (research.md R3, unchanged from the original draft). Every embedding call MUST degrade gracefully on failure (FR-007) — but "degrade gracefully" for the WRITE path means "the entry still gets created, just without an embedding yet" (research.md R2), not merely "no error surfaces." The new Bedrock embedding client MUST NOT reuse `config.awsClientConfig` (research.md R9 — that config carries LocalStack's endpoint/dummy credentials into every deployed container; must use the default AWS credential chain only, exactly like `model.mjs`'s own Bedrock branch does after its own explicit env-var cleanup). `bedrock_model_arns`/the new embedding-model variable MUST stay explicit ARN lists, never a wildcard.
**Scale/Scope**: A few thousand entries per organization (spec.md's own stated working set) — confirmed by direct measurement (research.md R10) that this scale needs no specialized index.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked 2026-08-20 after the senior design review's corrections.*

| Principle | Status | Notes |
|---|---|---|
| I. Buy/Adopt Over Build | **PASS** | The `vector` extension is already enabled and unused. `@aws-sdk/client-bedrock-runtime` is already transitively present. An external context/vector platform was evaluated and rejected in the prior conversation turn. Dropping the originally-planned HNSW index (research.md R10) after a real measurement showed it unused at this scale is this principle working correctly — not adding infrastructure a real test proved unnecessary. |
| II. Security & Multi-Tenant Isolation | **PASS**, corrected justification | The original draft's PASS claim ("filters on tenant_id exactly like every existing read") was true for the READ path but not yet true for the WRITE path as drafted — the raw embedding-write SQL had no `tenant_id` predicate, relying on RLS alone, which this repo's own prior research already found does not hold in local dev/Testcontainers (superuser connections bypass RLS entirely). Corrected (research.md R3): the write SQL now carries an explicit `tenant_id` predicate, matching every other query in `org-memory.repository.ts`. |
| III. Built for Scale & Statelessness | **PASS** | Embeddings are computed per-call, stateless. No new stateful service. The dropped index (R10) and exact-KNN scan are appropriately sized to the feature's own real scale, not a premature scale assumption in either direction. |
| IV. Event-Sourced Truth & Auditability | **PASS** | No new event type — the embedding remains a derived projection column, written outside the event-sourced transaction (research.md R2) precisely because it is NOT itself a fact requiring event-sourcing, only a derived index over one. |
| V. Human-in-the-Loop | **PASS** | No change to any approval/execution gate. |
| VI. Monorepo & NestJS Discipline | **PASS** | Corrected scope (research.md R8): the embedding mechanism now lives entirely inside `apps/core-api`'s existing NestJS DI graph (`org-memory-read.service.ts`), not split across a non-DI ESM library as originally, incorrectly, planned. |
| VII. Spec-Driven, Test-Backed Delivery | **PASS** | Every user story has explicit, testable acceptance scenarios; SC-001/007 require a real live-run result. The corrected plan also adds an explicit early verification task (review S8) rather than letting schema-level assumptions go unverified until late. |
| Integration requirements gate | **N/A** | No new externally-facing integration — Bedrock and Ollama are both already-connected model providers. |

No Complexity Tracking entries needed — every mechanism (corrected) is additive to an
existing pattern; the one piece that would have been genuinely novel and risky (an HNSW
index) was dropped after real measurement showed it unnecessary at this scale.

**Mandatory senior design review (constitution v1.4.1)**: COMPLETE (2026-08-20, run on a
stronger model, against live source, including three real empirical tests — a live Ollama
embedding call, a live Postgres query-plan check, and a live dependency-tree search).
Found 8 MUST-FIX + 9 SHOULD-FIX + 9 NIT findings. All MUST-FIX items resolved in this
revision (research.md R1-R11 carries the full trace). SHOULD-FIX items are folded into
tasks.md as explicit work items (S3/S4's Terraform+model-access work, S6's per-caller
timeout budget, S7's integration-test placement, S8's isolated schema-verification task,
S9's backfill idempotency).

## Project Structure

### Documentation (this feature)

```text
specs/20260823-grandbo-memory-architecture/
├── plan.md              # This file, revised 2026-08-20
├── research.md          # Phase 0 output, revised 2026-08-20 — 8 MUST-FIX corrections
├── data-model.md         # Phase 1 output, revised 2026-08-20
├── quickstart.md         # Phase 1 output, revised 2026-08-20 — corrected migration-apply command
└── tasks.md              # Phase 2 output (/speckit-tasks — not yet created)
```

### Source Code (repository root)

```text
libs/persistence/prisma/
├── schema.prisma                     # EDITED — OrgMemoryEntry gains embedding
│                                      #   Unsupported("vector(1024)")?, no index this pass
└── migrations/<next-real-number>_org_memory_embedding/
    └── migration.sql                 # NEW — ADD COLUMN only (research.md R10 — no index)

libs/org-memory/src/
├── relevance.ts                      # EDITED — new fuseRankings(lexicalIds, vectorIds, k)
│                                      #   pure function; matchRelevantEntries/computeTags
│                                      #   UNCHANGED (research.md R3); CANDIDATE_POOL const
│                                      #   (research.md R7)
└── embedding.ts                      # NEW — the EmbeddingProvider interface only (pure,
                                       #   framework-free, per this lib's own "no NestJS"
                                       #   discipline) — implementations live in core-api

apps/core-api/src/org-memory/
├── org-memory.repository.ts          # EDITED — all FOUR write sites (applyWrite's create/
│                                      #   revise, createManual, correct() — research.md
│                                      #   R1) trigger a fire-and-forget embed-then-UPDATE
│                                      #   AFTER their own transaction commits (research.md
│                                      #   R2); new findRelevantByEmbedding(tenantId,
│                                      #   embedding, candidatePool) with an explicit
│                                      #   distance cutoff (research.md R6) and an explicit
│                                      #   tenant_id predicate (research.md R3)
├── org-memory-read.service.ts        # EDITED — findRelevant embeds the topic itself
│                                      #   (research.md R8, fixes all 4 real callers at
│                                      #   once), with its own short timeout independent of
│                                      #   any caller's own budget (research.md/review S6),
│                                      #   then fuses lexical+vector over a widened
│                                      #   candidate pool before truncating to the real limit
├── org-memory-embedding.provider.ts  # NEW — the Bedrock/Ollama EmbeddingProvider
│                                      #   implementations, NestJS-provided per
│                                      #   LANDFALL_AGENT_PROVIDER; Bedrock client
│                                      #   constructed with {region} ONLY, never
│                                      #   awsClientConfig (research.md R9)
└── org-memory.module.ts              # EDITED — binds the embedding provider

libs/diagnosis-agent/src/
└── system-prompt.mjs                 # EDITED ONLY — Story 3's query-topic guidance.
                                       # tools.mjs is UNCHANGED (research.md R8's correction
                                       # — no embedding logic added there after all)

apps/core-api/package.json            # EDITED — @aws-sdk/client-bedrock-runtime promoted
                                       #   to an explicit direct dependency

libs/config/src/                      # EDITED — schema gains the embedding-model-id env
                                       #   var (research.md R11)

deploy/aws/modules/app_instance/
├── variables.tf                      # EDITED — new bedrock_embedding_model_id variable +
│                                      #   bedrock_model_arns gains Titan Embed's ARN(s)
│                                      #   (research.md R11) — model ACCESS requested in
│                                      #   console and verified with a real invoke-model
│                                      #   call before relying on the ARN alone
├── main.tf                           # EDITED — threads the new variable through, same
│                                      #   pattern as the existing bedrock_model_id
└── *.tftpl                           # EDITED — docker-compose.yml.tftpl / render-env.sh.tftpl
                                       #   thread the new env var, same pattern as the
                                       #   existing one (research.md R11)

libs/org-memory/scripts/
└── backfill-embeddings.ts            # NEW — one-off script (research.md's original R6,
                                       #   renumbered), made idempotent/re-runnable
                                       #   (review S9 — safe to run repeatedly against
                                       #   whatever still has embedding IS NULL)

libs/diagnosis-agent/local-harness/
└── checks/                           # EXTENDED — automates the differently-worded-
                                       #   incident scenario (SC-001/007)
```

**Structure Decision**: No new app or library. The vector-search half of retrieval lives
entirely inside the existing NestJS DI graph in `apps/core-api/src/org-memory` (corrected
from the original draft, which had incorrectly split embedding logic into a non-DI ESM
library) — `libs/org-memory` itself stays framework-free per its own existing discipline,
holding only the pure `fuseRankings` function and the `EmbeddingProvider` interface.

## Complexity Tracking

Not applicable — no Constitution Check violations to justify.
