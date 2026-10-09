// zep-memory-retriever.ts — the `MemoryRetriever` over Zep Cloud
// (pluggable-core T073). Zep-native: `graph.search({ graphId, query, scope:
// 'edges', limit })`, whose fact edges map back to entries through the same
// fold the store reads (zep-mapping.ts `edgesToRanked`), carrying Zep's
// `validAt`/`invalidAt` as the port's validity window. Zep embeds on its own,
// so `findRelevantByEmbedding` is honestly empty and `indexEntry` is a no-op
// (`graph.add` already indexed the episode). A search failure degrades to the
// same lexical ranking every other backend has, flagged `degraded` (FR-007).
import { Logger } from '@nestjs/common';
import type { ZepClient } from '@getzep/zep-cloud';
import {
  CANDIDATE_POOL,
  computeOrgMemorySummary,
  matchRelevantEntries,
  rankEntries,
  type MemoryCapabilities,
  type MemoryRetriever,
  type OrgMemorySummary,
  type RelevantEntries,
} from '@landfall/org-memory';
import { edgesToRanked, graphIdFor } from './zep-mapping';
import type { ZepMemoryStore } from './zep-memory-store';
import { errorMessage } from '../../common/error-message';

export class ZepMemoryRetriever implements MemoryRetriever {
  readonly name = 'zep';
  private readonly logger = new Logger(ZepMemoryRetriever.name);

  constructor(
    private readonly client: ZepClient,
    private readonly store: ZepMemoryStore,
  ) {}

  capabilities(): MemoryCapabilities {
    return { embeddingDimensions: null, temporal: true, extractsItself: true };
  }

  async findRelevant(tenantId: string, topic: string, opts?: { limit?: number }): Promise<RelevantEntries> {
    const limit = opts?.limit ?? 5;
    const folded = await this.store.loadFolded(tenantId);
    const active = [...folded.values()].map((f) => f.entry).filter((e) => e.status === 'active');
    try {
      const results = await this.client.graph.search({ graphId: graphIdFor(tenantId), query: topic, scope: 'edges', limit: CANDIDATE_POOL });
      const ranked = edgesToRanked(results, folded, limit);
      if (ranked.length > 0) return { entries: ranked, degraded: false };
      // Zep's extraction is asynchronous: an entry written moments ago has no
      // edges yet. The lexical signal covers that gap, not as a degradation
      // but as the same tag-overlap floor every backend guarantees.
      const lexicalIds = matchRelevantEntries(active, topic, CANDIDATE_POOL).map((e) => e.id);
      return { entries: rankEntries(active, lexicalIds, [], limit), degraded: false };
    } catch (e) {
      this.logger.warn(`zep graph.search failed, degrading to lexical: ${errorMessage(e)}`);
      const lexicalIds = matchRelevantEntries(active, topic, CANDIDATE_POOL).map((e) => e.id);
      return { entries: rankEntries(active, lexicalIds, [], limit), degraded: true };
    }
  }

  /** Zep holds the vectors; Landfall never sees them. */
  async findRelevantByEmbedding(): Promise<string[]> {
    return [];
  }

  async summary(tenantId: string): Promise<OrgMemorySummary> {
    return computeOrgMemorySummary(await this.store.listActive(tenantId));
  }

  /** `graph.add` already indexed the episode; nothing further to do. */
  async indexEntry(): Promise<void> {
    return;
  }
}
