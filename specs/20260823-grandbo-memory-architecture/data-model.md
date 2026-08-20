# Data Model: Grandbo Memory Architecture — Hybrid Lexical + Vector Retrieval

**Revised 2026-08-20** after the senior design review's 8 MUST-FIX findings — see
research.md R1-R11 for the full trace. Every SQL snippet below reflects the corrected
design: no HNSW index (R10), an explicit distance cutoff (R6), an explicit `tenant_id`
predicate (R3), and a write path that runs AFTER the entry's own transaction, not inside
it (R2).

## Schema change

```prisma
model OrgMemoryEntry {
  // ...existing fields unchanged...

  /// 20260823-grandbo-memory-architecture: a semantic-similarity vector derived from
  /// title+summary (research.md R4: 1024 dimensions, matching mxbai-embed-large locally
  /// and Titan Embed v2's own default in production — corrected from an earlier draft
  /// that mismatched nomic-embed-text's real 768-dim output against this column).
  /// Written AFTER the entry's own create/update transaction commits (research.md R2),
  /// never inside it. NULL until embedded — a NULL embedding does not exclude an entry
  /// from the unchanged lexical path (relevance.ts's fuseRankings handles this).
  /// Deliberately NO index this pass (research.md R10 — measured live: an HNSW index is
  /// not chosen by the planner at this feature's real scale, and exact KNN via a plain
  /// sequential scan is both faster and more correct there).
  embedding Unsupported("vector(1024)")?
}
```

```sql
-- libs/persistence/prisma/migrations/<next-real-number>_org_memory_embedding/migration.sql
ALTER TABLE org_memory_entries ADD COLUMN embedding vector(1024);
-- No index — research.md R10.
```

## New pure function: `fuseRankings` (`libs/org-memory/src/relevance.ts`)

```ts
/** Reciprocal Rank Fusion (k=60, the standard smoothing constant) over two
 * independently-ranked ID lists. Deterministic on ties (stable sort by id). */
export function fuseRankings(
  lexicalIds: readonly string[],
  vectorIds: readonly string[],
  k = 60,
): string[]

/** research.md R7 — both underlying lists are built at this width, fused, THEN sliced
 * to the caller's real, smaller limit. Fusing two already-small top-N lists throws away
 * exactly the candidates RRF exists to rescue. */
export const CANDIDATE_POOL = 25;
```

## New repository method: `findRelevantByEmbedding`

```ts
// apps/core-api/src/org-memory/org-memory.repository.ts
async findRelevantByEmbedding(
  tenantId: string,
  queryEmbedding: number[],
  candidatePool: number,
): Promise<string[]>
```

```sql
-- research.md R3 (explicit tenant_id predicate) + R6 (explicit distance cutoff)
SELECT id FROM org_memory_entries
WHERE tenant_id = $1
  AND status = 'active'
  AND embedding IS NOT NULL
  AND embedding <=> $2::vector < $3   -- MAX_VECTOR_DISTANCE, tuned during implementation
ORDER BY embedding <=> $2::vector
LIMIT $4;
```

## New write helper: fire-and-forget embed-then-update

```ts
// apps/core-api/src/org-memory/org-memory.repository.ts — called from all FOUR write
// sites (applyWrite's create/revise, createManual, correct() — research.md R1), AFTER
// each site's own existing transaction/Prisma call, never inside it (research.md R2).
private embedAndStore(tenantId: string, entryId: string, title: string, summary: string): void {
  void this.embeddingProvider
    .embed(`${title}\n${summary}`)
    .then((vec) => {
      if (!vec) return; // provider degraded gracefully (FR-007) — leave embedding NULL
      return this.prisma.$executeRaw`
        UPDATE org_memory_entries SET embedding = ${vec}::vector
        WHERE id = ${entryId} AND tenant_id = ${tenantId}`;
    })
    .catch(() => undefined); // mirrors diagnosis.service.ts's own citation-recording
                              // fire-and-forget pattern exactly — a write failure here
                              // must never surface to the caller or the entry itself.
}
```

## New interface: `EmbeddingProvider` (`libs/org-memory/src/embedding.ts`)

```ts
// Pure interface only — libs/org-memory stays framework-free (its own existing
// discipline, research.md's corrected R8/plan.md Structure Decision). Implementations
// (Bedrock, Ollama) live in apps/core-api/src/org-memory/org-memory-embedding.provider.ts,
// NestJS-provided per LANDFALL_AGENT_PROVIDER, mirroring model.mjs's own branch —
// duplicated deliberately, not shared with libs/diagnosis-agent (research.md R8's
// correction: that library has no DI, and this codebase's own established answer to
// needing the same branch logic in two places without a shared dependency is tested
// duplication, e.g. diagnosis.service.ts's agentModelLabel() + its own drift-guard test).
export interface EmbeddingProvider {
  embed(text: string): Promise<number[] | null>; // null = degrade gracefully (FR-007)
}
```

**Bedrock implementation constraint (research.md R9)**: the `BedrockRuntimeClient` is
constructed with `{ region: process.env.AWS_REGION ?? 'us-east-1' }` ONLY — never
`config.awsClientConfig`, which carries LocalStack's endpoint and dummy static credentials
into every deployed container (the exact bug `model.mjs`'s own Bedrock branch already had
to root-cause once for chat calls). This must be a code comment at the construction site,
not only a doc note, so a future edit doesn't silently reintroduce it.

**Ollama implementation (research.md R5)**: `POST ${OLLAMA_BASE_URL}/embeddings` (the
existing `/v1`-suffixed base URL, OpenAI's own embeddings request shape `{ model, input
}`) — NOT `${OLLAMA_BASE_URL}/api/embeddings`, which 404s (verified live against the
actual running local Ollama during the senior review).

## `findRelevant`'s corrected shape (`org-memory-read.service.ts`)

```ts
async findRelevant(tenantId: string, topic: string, limit = 5): Promise<MemoryEntry[]> {
  const active = await this.repo.listActive(tenantId);           // unchanged
  const lexicalIds = matchRelevantEntries(active, topic, CANDIDATE_POOL).map(e => e.id); // unchanged fn, wider pool (R7)

  const queryEmbedding = await withTimeout(                       // research.md R8: embeds
    this.embeddingProvider.embed(topic),                          // HERE, inside findRelevant,
    this.config.orgMemoryEmbedTimeoutMs,                          // fixing all 4 real callers
    null,                                                         // at once. Own SHORT timeout,
  );                                                               // independent of any
  const vectorIds = queryEmbedding                                 // caller's own budget
    ? await this.repo.findRelevantByEmbedding(tenantId, queryEmbedding, CANDIDATE_POOL)
    : [];

  const fusedIds = fuseRankings(lexicalIds, vectorIds).slice(0, limit);
  const byId = new Map(active.map(e => [e.id, e]));
  return fusedIds.map(id => byId.get(id)).filter((e): e is MemoryEntry => Boolean(e));
}
```

No change to `findRelevant`'s own signature or to any of its four real callers
(`diagnosis.service.ts`, `chat-reaction.service.ts`, `mcp-gateway/incident-reader.ts`,
`org-memory-summary.controller.ts`) — all four transparently gain hybrid matching.

## No changes to existing entities

`MemoryEntry`, `OrgMemoryCitation`, `computeTags`, `matchRelevantEntries`,
`org_memory_events` — all unchanged (research.md R3). The citation mechanism (feature 054)
and its "cited = the tool call matched this entry" operational definition are unaffected.

## Explicitly out of scope this pass (recorded, not silently dropped)

- **Embedding-model provenance** (research.md R4's own noted gap): no `embedding_model`
  column tracking which model produced which vector. Real but currently inert (local and
  production embeddings never mix, different databases entirely) — a small, separable
  follow-up whenever the model choice changes.
