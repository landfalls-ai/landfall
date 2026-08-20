# Research: Grandbo Memory Architecture — Hybrid Lexical + Vector Retrieval

Every decision below is grounded in a direct read of the live source (not the earlier
conversation artifact's own assumptions, re-verified here against real code before
committing to a plan) — consistent with this whole line of work's discipline.

## R1 — Write paths: three sites need embedding generation, not one

**Traced precisely.** `apps/core-api/src/org-memory/org-memory.repository.ts` has THREE
places that create or change an entry's `title`/`summary`, all of which must (re)compute an
embedding: `applyWrite`'s `'create'` branch (L170-198, the event-sourced path
`OrgMemoryExtractionService` uses for automatic extraction), `applyWrite`'s `'revise'`
branch (L201-227, used when a later investigation's claim revises an existing entry's
text), and `createManual` (L317-352, the admin manual-contribution path,
`org-memory-admin.controller.ts`). The `'conflict'` branch (L229-246) does NOT change
`title`/`summary` and needs no embedding change.

**Decision**: a single private helper, `embedEntryText(title, summary): Promise<number[] |
null>` (returns `null` on failure — see R4), called at all three sites before their
existing Prisma call. Kept as one function so the "what text gets embedded" decision is
made once, not independently at three call sites that could silently drift.

## R2 — Prisma cannot write a `vector` column through its normal builder

**Traced precisely.** `libs/persistence/prisma/migrations/0007_pgvector/migration.sql`'s
own comment says a `vector` column is "represented in Prisma as `Unsupported("vector(...)")`
… via raw SQL." Confirmed: Prisma's generated client types do not accept an `Unsupported`
column in a `.create()`/`.update()` `data` object at all — it is invisible to the type-safe
builder. The three write sites in R1 above (`.create()`/`.update()` calls) therefore cannot
simply add an `embedding:` field the way they add any other field.

**Decision**: each of the three sites' existing Prisma call is followed by one raw SQL
statement — `UPDATE org_memory_entries SET embedding = $1::vector WHERE id = $2` — inside
the SAME `withTenant(...)` transaction callback each site already uses, so the entry row
and its embedding land atomically together, never partially. This is additive to each
site's existing shape (one extra statement in an existing transaction), not a structural
rewrite.

## R3 — Read path: fuse in the application layer, don't replace the existing tag matcher with SQL full-text

**Corrected from the earlier conversation artifact.** The artifact's own draft SQL
proposed a single combined query using Postgres `tsvector`/`websearch_to_tsquery` for the
lexical half. Tracing the REAL current lexical mechanism (`apps/core-api/src/org-memory/
org-memory-read.service.ts`'s `findRelevant` → `libs/org-memory/src/relevance.ts`'s
`matchRelevantEntries`/`computeTags`) shows this is the wrong move: `computeTags` has real,
specific, already-tested logic (stopword filtering, a 12-tag cap, and — from this session's
own earlier fix — dual-emission of hyphenated compounds) that a generic `tsvector` column
does not replicate, and re-deriving it in SQL would be a real re-implementation risk for a
mechanism that was JUST fixed and re-verified this session (42 passing tests). spec.md's
own Assumptions already commit to "extended, not replaced."

**Decision**: keep `listActive()` + `matchRelevantEntries` completely unchanged as the
lexical ranking (same JS-side scoring, same tests, zero risk of regression). ADD a new
repository method, `findRelevantByEmbedding(tenantId, queryEmbedding, limit)`, a raw SQL
query using the `vector_cosine_ops` HNSW index (`ORDER BY embedding <=> $1 LIMIT $2`,
`WHERE status = 'active' AND embedding IS NOT NULL`). Fuse the two ranked ID lists via
Reciprocal Rank Fusion (k=60, the value the RRF literature and this session's own earlier
research settled on) in a new pure function in `libs/org-memory/src/relevance.ts` —
`fuseRankings(lexicalIds, vectorIds, k=60): string[]` — mirroring `matchRelevantEntries`'s
own existing pure-function style, unit-testable with no DB.

## R4 — Embedding generation has no existing abstraction; two separate, small implementations

**Traced precisely.** `@strands-agents/sdk` (already a dependency, `libs/diagnosis-agent/
src/model.mjs`) has no embedding API — `OpenAIModel`/`BedrockModel` are chat-completion
clients only. Two genuinely different, small implementations are needed per environment,
matching `model.mjs`'s own existing `provider` branch:

- **Local (Ollama)**: a plain `fetch` to `${OLLAMA_BASE_URL}/api/embeddings` (Ollama's own
  REST endpoint, not the OpenAI-compatible `/v1/` path) with `{ model: 'nomic-embed-text',
  prompt: text }` — no new SDK dependency. Requires `nomic-embed-text` to be pulled
  locally (`ollama pull nomic-embed-text`, ~274MB, confirmed a real, commonly-available
  Ollama model) — a genuinely new local prerequisite, unlike everything else this harness
  line has done so far, which only needed models already pulled. Documented explicitly in
  quickstart.md rather than assumed.
- **Production (Bedrock)**: `@aws-sdk/client-bedrock-runtime`'s `InvokeModelCommand` against
  `amazon.titan-embed-text-v2:0`, confirmed already present in the pnpm store (a transitive
  dependency of `@strands-agents/sdk`'s own `BedrockModel`) — should be promoted to an
  explicit direct dependency of `apps/core-api`'s `package.json` rather than relied on
  transitively (good hygiene, not just working-by-accident).

**Correction, found while verifying this**: `model.mjs`'s `DEFAULT_BEDROCK_MODEL_ID`
constant (`'amazon.nova-lite-v1:0'`) and its surrounding comment are STALE — the real
deployed model (per `deploy/aws/modules/app_instance/variables.tf`'s `bedrock_model_id`/
`bedrock_model_arns`, dated 2026-08-18, "operator request") has been Claude Haiku 4.5 since
BEFORE this session's own `20260822-beacon-core-loop-hardening` PR shipped — meaning that
PR's own research.md incorrectly described production as "Amazon Nova Lite," trusting the
stale code comment instead of the deployed Terraform config. Functionally harmless (the
real `BEDROCK_MODEL_ID` env var correctly overrides the stale default at runtime — this is
a comment/doc staleness issue, not a behavior bug), but worth a follow-up correction to
`model.mjs`'s own comment — noted here, not fixed as part of this feature (out of scope,
unrelated to org memory).

**FR-007's degradation requirement, mechanically**: `embedEntryText`/the query-time
embedding call are wrapped the same way `ports.orgMemory.query` already wraps
`findRelevant` — `withTimeout(...)` (`diagnosis.service.ts`'s existing `orgMemoryQueryTimeoutMs`
pattern) — a failed or slow embedding call returns `null`, and every write/read site
already handles a `null` embedding by simply not including that signal (an entry written
with `embedding: null` is still fully findable via the unchanged lexical path; a query that
fails to embed just runs lexical-only, silently, exactly like today).

## R5 — The Terraform IAM change this needs, made explicit

`bedrock_model_arns` (R4) is a `list(string)`, never a wildcard (its own docstring is
explicit about this, "Decision 13"). Adding Titan Embed requires appending its own
foundation-model ARN(s) to that list, in the SAME deliberate, explicit, non-wildcard style
the existing chat model ARNs already use — a real, necessary Terraform change, not
optional. Recorded here so plan.md's Project Structure doesn't omit it as "just app code."

## R6 — Backfill: a one-off script, not a blocking migration

Per spec.md's own Assumptions (FR-006 is explicitly non-blocking). Mirrors this whole
session's own established pattern for one-off local/prod scripts
(`libs/diagnosis-agent/local-harness/`'s own CLI-invocable, ts-node-run shape) — a small
script iterating `listAll(tenantId)` (or all tenants, for a real prod run) for entries with
`embedding IS NULL`, calling the same `embedEntryText` helper, writing back via the same
raw-SQL `UPDATE` pattern as R2. No new mechanism — reuses R1's helper and R2's write
pattern directly.

## R7 — Buy/Adopt over build

No new external service (constitution Principle I) — `vector` extension already enabled,
zero new vendor. The one new package dependency, `@aws-sdk/client-bedrock-runtime`, is
already transitively present (R4) and is itself the AWS-official SDK for a capability
already in use (Bedrock) via a different model — not a new vendor relationship, an
explicit declaration of an existing one. `nomic-embed-text` (local) is a standard, widely
-used open embedding model served by the same Ollama instance this whole harness line
already depends on. External context/vector platforms (Tacnode and the like) were
evaluated and rejected in the prior conversation turn, on record in this session's own
published artifact — not re-litigated here.
