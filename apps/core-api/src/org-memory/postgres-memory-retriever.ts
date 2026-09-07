// postgres-memory-retriever.ts — the production `MemoryRetriever` over
// `org_memory_entries` + pgvector (pluggable-core T072, research.md R15). The
// search side of what `org-memory.repository.ts` used to be: its
// `findRelevantByEmbedding` pgvector query and its `embedAndStore` UPDATE
// (now `indexEntry`) are moved here verbatim, and the hybrid `findRelevant`
// fold that `OrgMemoryReadService` used to compose lives here too, so every
// backend answers the same question through the same port.
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService, withTenant } from '@landfall/persistence';
import {
  CANDIDATE_POOL,
  computeOrgMemorySummary,
  matchRelevantEntries,
  rankEntries,
  type EmbeddingProvider,
  type MemoryCapabilities,
  type MemoryEntry,
  type MemoryRetriever,
  type OrgMemorySummary,
  type RelevantEntries,
} from '@landfall/org-memory';
import { EMBEDDING_PROVIDER } from './embedding-provider.token';
import { toMemoryEntry } from './memory-entry-row';

/**
 * Cosine-distance cutoff for `findRelevantByEmbedding` (data-model.md, FR-003 —
 * corrected by the senior design review: an unbounded "nearest N" search would
 * violate FR-003 by construction, always returning something regardless of how
 * distant it actually is). pgvector's `<=>` operator returns cosine distance in
 * `[0, 2]` (0 = identical direction, 1 = orthogonal/unrelated, 2 = opposite).
 * 0.5 is a deliberately permissive threshold for two SHORT free-text strings
 * (a title+summary, a query topic) rather than long documents — short text
 * embeddings cluster less tightly, so a stricter cutoff tuned for long-document
 * retrieval would reject genuinely related short incident descriptions.
 */
export const MAX_VECTOR_DISTANCE = 0.5;

/** The `vector(1024)` column width (`OrgMemoryEntry.embedding`, migration 0030). */
export const POSTGRES_EMBEDDING_DIMENSIONS = 1024;

/** `ORG_MEMORY_EMBED_TIMEOUT_MS`'s schema default, used when no config is supplied. */
const DEFAULT_EMBED_TIMEOUT_MS = 800;

/** 20260823-grandbo-memory-architecture (research.md R8/review S6): `findRelevant`'s
 * own embed call needs a SHORT timeout independent of any caller's own budget —
 * `chat-reaction.service.ts`'s existing 1500ms wrapper around this whole method must
 * not be starved by a slow embed on top of its own lexical lookup. Duplicated locally
 * rather than imported from `chat-reaction.service.ts` (that file's own copy is
 * private) — the same small-pure-helper tested-duplication precedent this feature
 * already follows elsewhere (research.md R8). */
async function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]).catch(() => fallback);
}

@Injectable()
export class PostgresMemoryRetriever implements MemoryRetriever {
  readonly name = 'postgres';
  private readonly logger = new Logger(PostgresMemoryRetriever.name);
  private readonly embedTimeoutMs: number;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMBEDDING_PROVIDER) private readonly embeddingProvider: EmbeddingProvider,
    @Optional() config?: AppConfigService,
  ) {
    this.embedTimeoutMs = config?.orgMemoryEmbedTimeoutMs ?? DEFAULT_EMBED_TIMEOUT_MS;
  }

  capabilities(): MemoryCapabilities {
    return { embeddingDimensions: POSTGRES_EMBEDDING_DIMENSIONS, temporal: false, extractsItself: false };
  }

  /** Only `active` entries — the same query the store's `listActive` runs;
   * repeated here rather than reaching back into the store so the two ports
   * stay independently constructible. */
  private async listActive(tenantId: string): Promise<MemoryEntry[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryEntry.findMany({ where: { tenantId, status: 'active' } }),
    );
    return rows.map(toMemoryEntry);
  }

  /**
   * On-demand, best-effort relevance lookup (R7/R8) — callers wrap this in
   * their own timeout; this method itself never throws for "nothing found".
   *
   * 20260823-grandbo-memory-architecture (data-model.md, research.md R8):
   * hybrid lexical+vector retrieval. The topic is embedded HERE, inside this
   * one method, rather than at any individual caller — fixing all four real
   * callers (`diagnosis.service.ts`, `chat-reaction.service.ts`,
   * `mcp-gateway/incident-reader.ts`, `org-memory-summary.controller.ts`) at
   * once with zero contract change to any of them. Both ranked lists are
   * built at `CANDIDATE_POOL` width, fused via RRF, THEN sliced to the
   * caller's real `limit` — fusing two already-truncated top-N lists would
   * throw away exactly the candidates RRF exists to rescue (research.md R7).
   * An embedding failure/timeout falls back to lexical-only results and is
   * reported as `degraded`, never an empty result (FR-007's corrected wording —
   * "nothing on record" must stay true only for a query that genuinely
   * matches nothing on either signal).
   */
  async findRelevant(tenantId: string, topic: string, opts?: { limit?: number }): Promise<RelevantEntries> {
    const active = await this.listActive(tenantId);
    const lexicalIds = matchRelevantEntries(active, topic, CANDIDATE_POOL).map((e) => e.id);

    const queryEmbedding = await withTimeout(
      Promise.resolve().then(() => this.embeddingProvider.embed(topic)),
      this.embedTimeoutMs,
      null,
    );
    const vectorIds = queryEmbedding ? await this.findRelevantByEmbedding(tenantId, queryEmbedding, CANDIDATE_POOL) : [];

    return { entries: rankEntries(active, lexicalIds, vectorIds, opts?.limit ?? 5), degraded: queryEmbedding === null };
  }

  /**
   * 20260823-grandbo-memory-architecture (research.md R3/R6): the vector-
   * similarity half of hybrid retrieval — ids only, ordered nearest-first, so
   * `findRelevant` can fuse them with the existing lexical ranking and
   * re-hydrate from its own already-fetched `listActive` map. Two explicit
   * safety predicates, NEITHER of which RLS alone provides here (RLS is
   * DEFENSE IN DEPTH in this codebase, never the sole isolation mechanism —
   * this raw SQL still runs inside `withTenant`'s RLS-scoped transaction, but
   * also states its own `tenant_id` predicate directly, matching every other
   * raw-SQL site in this repo, research.md R3): `tenant_id = $1` (tenant
   * isolation) and `embedding <=> $2::vector < MAX_VECTOR_DISTANCE` (FR-003's
   * relevance floor — an unbounded nearest-N search would always return
   * something regardless of how unrelated it actually is).
   *
   * The embedding is bound as a JSON-stringified array (`${JSON.stringify(
   * queryEmbedding)}::vector`), NOT the raw `number[]` — verified live: a raw
   * array fails Prisma's own parameter serialization for a Rust-side `Value`
   * conversion before it ever reaches Postgres, while pgvector's own text
   * input format (`[0.1,0.2,...]`) is byte-identical to `JSON.stringify`'s
   * output for a plain number array, which is why the cast succeeds.
   */
  async findRelevantByEmbedding(
    tenantId: string,
    queryEmbedding: readonly number[],
    candidatePool: number,
  ): Promise<string[]> {
    const vec = JSON.stringify(queryEmbedding);
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM org_memory_entries
        WHERE tenant_id = ${tenantId}::uuid
          AND status = 'active'
          AND embedding IS NOT NULL
          AND embedding <=> ${vec}::vector < ${MAX_VECTOR_DISTANCE}
        ORDER BY embedding <=> ${vec}::vector
        LIMIT ${candidatePool}
      `,
    );
    return rows.map((r) => r.id);
  }

  async summary(tenantId: string): Promise<OrgMemorySummary> {
    return computeOrgMemorySummary(await this.listActive(tenantId));
  }

  /**
   * 20260823-grandbo-memory-architecture (research.md R1/R2, data-model.md):
   * embed-then-UPDATE, called by the store AFTER each write site's own
   * `applyWrite`/`createManual`/`correct` transaction has already committed —
   * NEVER from inside one. Embedding is a real network call (Bedrock or
   * Ollama) that can be slow; running it inside the same transaction risked
   * exceeding Prisma's default 5000ms transaction timeout, which would roll
   * back the WHOLE write (losing the entry itself, not just its embedding).
   *
   * Post-merge review fix (2026-08-21, real finding, confirmed against
   * migrations 0006/0030 before fixing): the UPDATE MUST run through
   * `withTenant` — a bare `this.prisma.$executeRaw` never sets the
   * `app.tenant_id` GUC that `org_memory_entries`'s `FORCE ROW LEVEL
   * SECURITY` policy checks. In any environment connecting as the
   * non-superuser `landfall_app` role (AWS dev/prod, per migration 0006 —
   * the ONLY role production ever uses), that UPDATE silently matches ZERO
   * rows: `$executeRaw` doesn't throw on a no-op, so `embedding` just stays
   * NULL forever, indistinguishable from FR-007's intended graceful-
   * degradation path. Only the local/Testcontainers bootstrap superuser
   * (which bypasses RLS entirely) ever let this appear to work. This is its
   * own separate `withTenant` transaction, not the entry's own — still
   * strictly AFTER the entry's own write commits, per the design above.
   *
   * A provider that degrades (returns null) leaves `embedding` NULL — the
   * entry itself is already durably created/updated by the time this runs,
   * and NULL is eligible for the backfill script later. A provider that
   * throws is caught here for the same reason; only a DB failure rejects.
   */
  async indexEntry(tenantId: string, entry: { id: string; title: string; summary: string }): Promise<void> {
    let vec: number[] | null;
    try {
      vec = await this.embeddingProvider.embed(`${entry.title}\n${entry.summary}`);
    } catch (e) {
      this.logger.warn(`embed failed for entry ${entry.id}, embedding left NULL: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (!vec) return; // provider degraded gracefully — leave embedding NULL
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.$executeRaw`
        UPDATE org_memory_entries SET embedding = ${JSON.stringify(vec)}::vector
        WHERE id = ${entry.id}::uuid AND tenant_id = ${tenantId}::uuid`,
    );
  }
}
