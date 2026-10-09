// in-memory/retriever.ts — the in-process `MemoryRetriever` (pluggable-core
// T070). Lexical-only: the same `matchRelevantEntries` tag-overlap ranking the
// Postgres retriever fuses with its vector search, without a vector half —
// `embeddingDimensions: null` says so, and `findRelevantByEmbedding` is
// honestly empty. Shares state with the `InMemoryMemoryStore` it is built
// over. Refuses to construct under NODE_ENV=production.
import { assertNotProduction } from '@landfall/config';
import { CANDIDATE_POOL, matchRelevantEntries } from '../relevance';
import { computeOrgMemorySummary } from '../summary';
import { rankEntries } from '../ranking';
import type { MemoryCapabilities, MemoryRetriever, RelevantEntries } from '../ports';
import type { OrgMemorySummary } from '../types';
import type { InMemoryMemoryStore } from './store';

export class InMemoryMemoryRetriever implements MemoryRetriever {
  readonly name = 'memory';

  constructor(
    private readonly store: InMemoryMemoryStore,
    options: { nodeEnv?: string } = {},
  ) {
    assertNotProduction('InMemoryMemoryRetriever', options.nodeEnv ?? process.env.NODE_ENV);
  }

  capabilities(): MemoryCapabilities {
    return { embeddingDimensions: null, temporal: false, extractsItself: false };
  }

  async findRelevant(tenantId: string, topic: string, opts?: { limit?: number }): Promise<RelevantEntries> {
    const active = await this.store.listActive(tenantId);
    const lexicalIds = matchRelevantEntries(active, topic, CANDIDATE_POOL).map((e) => e.id);
    return { entries: rankEntries(active, lexicalIds, [], opts?.limit ?? 5), degraded: false };
  }

  async findRelevantByEmbedding(): Promise<string[]> {
    return [];
  }

  async summary(tenantId: string): Promise<OrgMemorySummary> {
    return computeOrgMemorySummary(await this.store.listActive(tenantId));
  }

  async indexEntry(): Promise<void> {
    // Nothing to index: lexical retrieval reads the entry's tags directly.
  }
}
