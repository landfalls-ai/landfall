# Data Model: Grandbo Memory Architecture — Hybrid Lexical + Vector Retrieval

## Schema change

`org_memory_entries` gains one nullable column and one index — additive, no existing
column touched, no data migration required for the column to exist (only for it to be
populated, per FR-006's own non-blocking backfill).

```prisma
model OrgMemoryEntry {
  // ...existing fields unchanged...

  /// 20260823-grandbo-memory-architecture: a semantic-similarity vector derived from
  /// title+summary, used alongside `tags` for hybrid retrieval (research.md R1-R3).
  /// NULL until embedded (write-time for new entries, backfill for pre-existing ones —
  /// FR-006). A NULL embedding does not exclude an entry from the (unchanged) lexical
  /// path — see relevance.ts's fuseRankings.
  embedding Unsupported("vector(1024)")?
}
```

```sql
-- libs/persistence/prisma/migrations/NNNN_org_memory_embedding/migration.sql
ALTER TABLE org_memory_entries ADD COLUMN embedding vector(1024);

CREATE INDEX org_memory_entries_embedding_hnsw
  ON org_memory_entries
  USING hnsw (embedding vector_cosine_ops)
  WHERE status = 'active';
```

The partial `WHERE status = 'active'` index mirrors the existing read paths
(`listActive`/`listVisible`) — non-active entries (`conflicted`/`downgraded`/`deleted`)
are never surfaced by either the existing lexical path or the new vector path, so indexing
them would be pure waste.

## New pure function: `fuseRankings` (`libs/org-memory/src/relevance.ts`)

```ts
/**
 * Reciprocal Rank Fusion over two independently-ranked ID lists (research.md R3).
 * k=60 — the standard RRF smoothing constant. Deterministic on ties (stable sort by id).
 */
export function fuseRankings(
  lexicalIds: readonly string[],
  vectorIds: readonly string[],
  k = 60,
): string[]
```

Input: the existing `matchRelevantEntries`'s own output (already just an ordered
`MemoryEntry[]`, mapped to ids) and `findRelevantByEmbedding`'s ordered ids. Output: one
fused, ordered id list, which `org-memory-read.service.ts`'s `findRelevant` maps back to
full `MemoryEntry` objects (a lookup by id, not a second query).

## New repository method: `findRelevantByEmbedding`

```ts
// apps/core-api/src/org-memory/org-memory.repository.ts
async findRelevantByEmbedding(tenantId: string, queryEmbedding: number[], limit = 20): Promise<string[]>
```

Raw SQL (Prisma's `Unsupported` column requires `$queryRaw`, research.md R2):

```sql
SELECT id FROM org_memory_entries
WHERE tenant_id = $1 AND status = 'active' AND embedding IS NOT NULL
ORDER BY embedding <=> $2::vector
LIMIT $3;
```

## New shared helper: `embedEntryText` (`libs/org-memory/src/embedding.ts`)

```ts
export interface EmbeddingProvider {
  embed(text: string): Promise<number[] | null>; // null = degrade gracefully (FR-007)
}

export async function embedEntryText(
  provider: EmbeddingProvider,
  title: string,
  summary: string,
): Promise<number[] | null>
```

`title + '\n' + summary` is the embedded text — the same two fields
`matchRelevantEntries` has always searched, so the two signals stay aligned on what
"the entry" means. `EmbeddingProvider` is injected (NestJS provider token), letting
`org-memory.module.ts` bind the Bedrock or Ollama implementation per environment
(research.md R4) — and letting tests inject a trivial fake with no network call at all.

## No changes to existing entities

`MemoryEntry`, `OrgMemoryCitation`, `computeTags`, `matchRelevantEntries`,
`org_memory_events` — all unchanged (research.md R3's deliberate scope boundary). The
citation mechanism (feature 054) and its "cited = the tool call matched this entry"
operational definition are unaffected; a vector-matched entry is cited the exact same way
a tag-matched one already is today.
