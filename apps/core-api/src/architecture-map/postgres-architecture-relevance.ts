// postgres-architecture-relevance.ts — implements ArchitectureRelevancePort
// (senior design review M1/M2). Reuses org-memory's OWN matchRelevantEntries/
// rankEntries UNCHANGED against architecture rows read-time-adapted into
// MemoryEntry shape (data-model.md §6) — this is the "real, working predicate"
// fix: no SQL-level tag query, tags computed on the fly, and the vector half
// mirrors PostgresMemoryRetriever.findRelevantByEmbedding exactly.
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService, withTenant } from '@landfall/persistence';
import {
  ARCHITECTURE_ENTRY_ID_PREFIX,
  adaptArchitectureElement,
  adaptArchitectureRelationship,
  type ArchitectureRelevancePort,
} from '@landfall/architecture-map';
import { CANDIDATE_POOL, matchRelevantEntries, rankEntries, type EmbeddingProvider, type MemoryEntry, type RelevantEntries } from '@landfall/org-memory';
import { EMBEDDING_PROVIDER } from '../org-memory/embedding-provider.token';
import { PostgresArchitectureMapStore } from './postgres-architecture-map-store';
import { withTimeout } from '../common/with-timeout';
import { errorMessage } from '../common/error-message';

const DEFAULT_ARCHITECTURE_QUERY_TIMEOUT_MS = 800;


@Injectable()
export class PostgresArchitectureRelevance implements ArchitectureRelevancePort {
  private readonly logger = new Logger(PostgresArchitectureRelevance.name);
  private readonly timeoutMs: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly store: PostgresArchitectureMapStore,
    @Inject(EMBEDDING_PROVIDER) private readonly embeddingProvider: EmbeddingProvider,
    @Optional() config?: AppConfigService,
  ) {
    this.timeoutMs = config?.architectureQueryTimeoutMs ?? DEFAULT_ARCHITECTURE_QUERY_TIMEOUT_MS;
  }

  async findRelevant(tenantId: string, topic: string, candidatePool: number = CANDIDATE_POOL): Promise<RelevantEntries> {
    return withTimeout(this.doFindRelevant(tenantId, topic, candidatePool), this.timeoutMs, { entries: [], degraded: true });
  }

  private async doFindRelevant(tenantId: string, topic: string, candidatePool: number): Promise<RelevantEntries> {
    const [allElements, allRelationships] = await Promise.all([this.store.listActiveElements(tenantId), this.store.listActiveRelationships(tenantId)]);
    // specs/20261017-business-process-impact (FR-018): business processes and the links that touch them are
    // for people reading an incident, not for the diagnosis agent. Left out here, an agent's architecture
    // context is identical with and without a process catalog.
    const processIds = new Set(allElements.filter((e) => e.elementType === 'business_process').map((e) => e.id));
    const elements = allElements.filter((e) => !processIds.has(e.id));
    const relationships = allRelationships.filter((r) => !processIds.has(r.fromElementId) && !processIds.has(r.toElementId));
    const sourceTitles = await this.resolveSourceTitles(tenantId, [...elements.flatMap((e) => e.sourceIds), ...relationships.flatMap((r) => r.sourceIds)]);
    const resolve = (ids: readonly string[]) => ids.map((id) => sourceTitles.get(id) ?? id);

    const entries: MemoryEntry[] = [
      ...elements.map((e) => adaptArchitectureElement(e, resolve)),
      ...relationships.map((r) => adaptArchitectureRelationship(r, resolve)),
    ];

    const lexicalIds = matchRelevantEntries(entries, topic, candidatePool).map((e) => e.id);

    let queryEmbedding: number[] | null = null;
    try {
      queryEmbedding = await this.embeddingProvider.embed(topic, { tenantId });
    } catch (e) {
      this.logger.warn(`architecture relevance embed failed: ${errorMessage(e)}`);
    }
    const vectorIds = queryEmbedding ? await this.findRelevantByEmbedding(tenantId, queryEmbedding, candidatePool) : [];

    return { entries: rankEntries(entries, lexicalIds, vectorIds, candidatePool), degraded: queryEmbedding === null };
  }

  /** Mirrors PostgresMemoryRetriever.findRelevantByEmbedding exactly, over the
   * union of both architecture tables' embedding columns. */
  private async findRelevantByEmbedding(tenantId: string, queryEmbedding: readonly number[], candidatePool: number): Promise<string[]> {
    const vec = JSON.stringify(queryEmbedding);
    const MAX_VECTOR_DISTANCE = 0.5;
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.$queryRaw<{ id: string; kind: string }[]>`
        SELECT id, 'element' AS kind FROM architecture_elements
        WHERE tenant_id = ${tenantId}::uuid AND status = 'active' AND embedding IS NOT NULL
          AND element_type <> 'business_process'
          AND embedding <=> ${vec}::vector < ${MAX_VECTOR_DISTANCE}
        UNION ALL
        SELECT id, 'relationship' AS kind FROM architecture_relationships
        WHERE tenant_id = ${tenantId}::uuid AND status = 'active' AND embedding IS NOT NULL
          AND from_element_id NOT IN (SELECT id FROM architecture_elements WHERE tenant_id = ${tenantId}::uuid AND element_type = 'business_process')
          AND to_element_id NOT IN (SELECT id FROM architecture_elements WHERE tenant_id = ${tenantId}::uuid AND element_type = 'business_process')
          AND embedding <=> ${vec}::vector < ${MAX_VECTOR_DISTANCE}
        LIMIT ${candidatePool}
      `,
    );
    return rows.map((r) => `${ARCHITECTURE_ENTRY_ID_PREFIX}${r.kind}:${r.id}`);
  }

  private async resolveSourceTitles(tenantId: string, sourceIds: readonly string[]): Promise<Map<string, string>> {
    const unique = [...new Set(sourceIds)];
    if (unique.length === 0) return new Map();
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.architectureSource.findMany({ where: { tenantId, id: { in: unique } }, select: { id: true, filename: true, redactedSummary: true } }),
    );
    return new Map(rows.map((r) => [r.id, r.filename ?? r.redactedSummary ?? r.id]));
  }
}
