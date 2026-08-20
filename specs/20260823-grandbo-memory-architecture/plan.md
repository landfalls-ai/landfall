# Implementation Plan: Grandbo Memory Architecture — Hybrid Lexical + Vector Retrieval

**Branch**: `20260823-grandbo-memory-architecture` | **Date**: 2026-08-20 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260823-grandbo-memory-architecture/spec.md`

## Summary

Add vector-similarity matching alongside org memory's existing keyword/tag matching — not
replacing it. A `vector(1024)` column on `org_memory_entries`, using the Postgres `vector`
extension already enabled and unused since migration `0007`. Entries are embedded at the
three existing write sites (auto-extraction create/revise, manual contribution); queries
are embedded at the existing `query_org_memory` read site. The two ranked lists (unchanged
JS-side tag scoring, new SQL-side cosine-similarity scoring) are fused via Reciprocal Rank
Fusion. A secondary fix improves the query topic itself (system prompt), since the
investigating agent currently tends to echo the incident's own title rather than describe
its findings. No new external service — evaluated and rejected in the prior conversation
turn (a dedicated context/vector platform solves a materially larger-scale problem than
Grandbo's actual working set).

## Technical Context

**Language/Version**: TypeScript (NestJS `apps/core-api`, `libs/org-memory`), JavaScript ESM (`libs/diagnosis-agent`'s `.mjs`). Unchanged from the existing modules this feature edits.
**Primary Dependencies**: `@aws-sdk/client-bedrock-runtime` — already transitively present (a dependency of `@strands-agents/sdk`'s own `BedrockModel`, research.md R4), promoted to an explicit direct dependency of `apps/core-api`. No other new package. Local embedding uses a plain `fetch` against Ollama's own REST API — no new SDK.
**Storage**: `org_memory_entries` gains one nullable `vector(1024)` column + an HNSW index (`vector_cosine_ops`), via a new Prisma migration mirroring `0007_pgvector`'s own pattern. No new table, no new database.
**Testing**: `libs/org-memory/test/relevance.spec.ts` extended with `fuseRankings`'s own pure-function tests (no DB needed, mirrors `matchRelevantEntries`'s existing test style). `apps/core-api`'s existing Jest suites extended for the three write-site embedding calls (mocked embedding client) and the new `findRelevantByEmbedding` repository method. The local investigation harness remains the live-verification tool for the real, end-to-end scenario (SC-001/SC-007) — the exact differently-worded-incident test already run once by hand this session, now to be automated as a harness check.
**Target Platform**: Unchanged — `core-api` (Fly.io/AWS), local-dev/Ollama path.
**Project Type**: Backend-only — `apps/core-api/src/org-memory`, `libs/org-memory/src`, `libs/diagnosis-agent/src` (the embedding call site inside `query_org_memory`'s callback), plus one Terraform IAM change.
**Performance Goals**: Query-time embedding adds one real network round-trip (local Ollama or Bedrock) to `query_org_memory`'s existing tool call — already wrapped in a timeout (research.md R4), degrading to lexical-only on failure/timeout rather than blocking the investigation. Write-time embedding is inside the existing write transaction (three sites, research.md R1/R2) and is not latency-sensitive (an incident resolving, or an admin submitting a form, not a hot path).
**Constraints**: The existing lexical matcher (`computeTags`/`matchRelevantEntries`) MUST NOT be replaced or re-implemented in SQL (research.md R3 — a deliberate correction from the earlier conversation artifact's own draft design). Every embedding call MUST degrade gracefully on failure (FR-007) — never surface as an error, never stall an investigation. `bedrock_model_arns` MUST stay an explicit ARN list, never a wildcard (existing Terraform invariant, research.md R5).
**Scale/Scope**: A few thousand entries per organization (spec.md's own stated working set) — an HNSW index at this scale is comfortably fast; no sharding, no pagination redesign needed.

## Constitution Check

*GATE: Must pass before Phase 0 research.*

| Principle | Status | Notes |
|---|---|---|
| I. Buy/Adopt Over Build | **PASS** | The `vector` extension is already enabled and unused (migration `0007`) — this feature is its first real consumer, not a new dependency. `@aws-sdk/client-bedrock-runtime` is already transitively present and is the official SDK for a provider (Bedrock) already in production use, not a new vendor. An external context/vector platform was evaluated and explicitly rejected (prior conversation turn, published artifact) as solving a larger-scale problem than this one has. |
| II. Security & Multi-Tenant Isolation | **PASS** | The new HNSW index and `findRelevantByEmbedding` query both filter on `tenant_id` exactly like every existing org-memory read (RLS-enforced, unchanged tenancy model). No new cross-tenant surface. |
| III. Built for Scale & Statelessness | **PASS** | Embeddings are computed per-call, stateless; the vector index lives in the same already-scaled Postgres instance as everything else. No new stateful service. |
| IV. Event-Sourced Truth & Auditability | **PASS** | No new event type — the embedding is a derived projection column alongside `title`/`summary`, written in the same transaction as the existing event-sourced `OrgMemoryEntry` projection update (research.md R2), not a fact of its own. |
| V. Human-in-the-Loop | **PASS** | No change to any approval/execution gate — org memory remains read-only context for the investigating agent, same as today. |
| VI. Monorepo & NestJS Discipline | **PASS** | All changes stay inside existing `apps/core-api/src/org-memory`, `libs/org-memory/src`, `libs/diagnosis-agent/src`. No new app or library. |
| VII. Spec-Driven, Test-Backed Delivery | **PASS** | Every user story has explicit, testable acceptance scenarios; SC-001/007 require a real live-run result, not only unit tests, matching this whole feature line's own standard of evidence. |
| Integration requirements gate | **N/A** | No new externally-facing integration — Bedrock and Ollama are both already-connected model providers; this adds a new call shape (embeddings) to each, not a new provider. |

No Complexity Tracking entries needed — every mechanism is additive to an existing pattern.

**Mandatory senior design review (constitution v1.4.1)**: required before `/speckit-tasks`,
given this plan's mechanism claims (the three write-site embedding hooks, the raw-SQL
vector column write path around Prisma's `Unsupported` limitation, the RRF fusion design,
the Bedrock/Ollama embedding call shapes) are load-bearing and were derived from a single
self-review pass — not yet cross-checked by a second, more capable pass, per the same
discipline every prior feature in this line has held itself to (feature 119's review alone
caught 9 mechanism errors; feature `20260822-beacon-core-loop-hardening`'s caught 7 more).
Scheduled as the next step after this plan is written, before `/speckit-tasks`.

## Project Structure

### Documentation (this feature)

```text
specs/20260823-grandbo-memory-architecture/
├── plan.md              # This file
├── research.md          # Phase 0 output — mechanism decisions, source-verified
├── data-model.md         # Phase 1 output — schema + entity changes
├── quickstart.md         # Phase 1 output — local setup (incl. the new nomic-embed-text pull) + verification
└── tasks.md              # Phase 2 output (/speckit-tasks — not yet created)
```

No `contracts/`: every surface touched is an existing internal tool contract
(`query_org_memory`'s zod schema, unchanged) or an existing REST/repository shape — nothing
here adds a new external API contract.

### Source Code (repository root)

```text
libs/persistence/prisma/
├── schema.prisma                     # EDITED — OrgMemoryEntry gains embedding
│                                      #   Unsupported("vector(1024)")
└── migrations/NNNN_org_memory_embedding/
    └── migration.sql                 # NEW — ADD COLUMN + HNSW index, mirrors 0007's own pattern

libs/org-memory/src/
├── relevance.ts                      # EDITED — new fuseRankings(lexicalIds, vectorIds, k)
│                                      #   pure function; matchRelevantEntries/computeTags
│                                      #   UNCHANGED (research.md R3)
└── embedding.ts                      # NEW — embedEntryText(title, summary), the shared
                                       #   helper research.md R1 calls for; provider-neutral,
                                       #   delegates to the Bedrock/Ollama call shapes below

apps/core-api/src/org-memory/
├── org-memory.repository.ts          # EDITED — applyWrite's create/revise + createManual
│                                      #   each gain a raw-SQL embedding UPDATE in the same
│                                      #   transaction (research.md R2); new
│                                      #   findRelevantByEmbedding(tenantId, vector, limit)
├── org-memory-read.service.ts        # EDITED — findRelevant fuses the unchanged lexical
│                                      #   path with the new vector path via fuseRankings
└── org-memory.module.ts              # EDITED — wires the embedding provider (Bedrock
                                       #   client or local fetch) per LANDFALL_AGENT_PROVIDER,
                                       #   mirroring model.mjs's own provider branch

libs/diagnosis-agent/src/
└── tools.mjs                         # EDITED — query_org_memory's callback (via the shared
                                       #   consultOrgMemory helper from feature
                                       #   20260822-beacon-core-loop-hardening) embeds the
                                       #   topic before calling ports.orgMemory.query;
                                       #   system-prompt.mjs's query_org_memory guidance
                                       #   updated per Story 3 (describe findings, not title)

apps/core-api/package.json            # EDITED — @aws-sdk/client-bedrock-runtime promoted
                                       #   from transitive to an explicit direct dependency

deploy/aws/modules/app_instance/
└── variables.tf                      # EDITED — bedrock_model_arns gains Titan Embed's own
                                       #   ARN(s), explicit list entries, never a wildcard
                                       #   (research.md R5)

scripts/ (or libs/org-memory/scripts/ — exact location decided at task-writing time)
└── backfill-org-memory-embeddings.ts # NEW — one-off script, research.md R6

libs/diagnosis-agent/local-harness/
└── checks/                           # EXTENDED — a new check automating the exact
                                       #   differently-worded-incident scenario this
                                       #   feature's whole motivation rests on (SC-001/007)
```

**Structure Decision**: No new app or library. The vector-search half of retrieval lives
in the SAME `libs/org-memory`/`apps/core-api/src/org-memory` boundary the lexical half
already lives in — fused at read time, not a parallel system.

## Complexity Tracking

Not applicable — no Constitution Check violations to justify.
