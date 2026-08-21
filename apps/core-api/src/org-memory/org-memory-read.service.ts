// org-memory-read.service.ts — the ONE read seam every consumer (diagnosis
// agent port, chat-reactive lookup, MCP tool, Edge Bridge, admin view) calls
// through (feature 054, R14's plan note: "no story below implements a second
// one"). Every method is tenant-scoped via the repository's `withTenant` calls.
import { Inject, Injectable } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import {
  matchRelevantEntries,
  computeOrgMemorySummary,
  fuseRankings,
  CANDIDATE_POOL,
  type EmbeddingProvider,
  type MemoryEntry,
  type OrgMemorySummary,
} from '@landfall/org-memory';
import { OrgMemoryRepository } from './org-memory.repository';
import { EMBEDDING_PROVIDER } from './embedding-provider.token';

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
export class OrgMemoryReadService {
  constructor(
    private readonly repo: OrgMemoryRepository,
    private readonly config: AppConfigService,
    @Inject(EMBEDDING_PROVIDER) private readonly embeddingProvider: EmbeddingProvider,
  ) {}

  async getEntryById(tenantId: string, entryId: string): Promise<MemoryEntry | null> {
    return this.repo.getById(tenantId, entryId);
  }

  async listActiveEntries(tenantId: string): Promise<MemoryEntry[]> {
    return this.repo.listActive(tenantId);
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
   * built at `CANDIDATE_POOL` width, fused via `fuseRankings`, THEN sliced to
   * the caller's real `limit` — fusing two already-truncated top-N lists
   * would throw away exactly the candidates RRF exists to rescue (research.md
   * R7). An embedding failure/timeout falls back to lexical-only results,
   * never an empty result (FR-007's corrected wording — "nothing on record"
   * must stay true only for a query that genuinely matches nothing on either
   * signal).
   */
  async findRelevant(tenantId: string, topic: string, limit = 5): Promise<MemoryEntry[]> {
    const active = await this.repo.listActive(tenantId);
    const lexicalIds = matchRelevantEntries(active, topic, CANDIDATE_POOL).map((e) => e.id);

    const queryEmbedding = await withTimeout(this.embeddingProvider.embed(topic), this.config.orgMemoryEmbedTimeoutMs, null);
    const vectorIds = queryEmbedding ? await this.repo.findRelevantByEmbedding(tenantId, queryEmbedding, CANDIDATE_POOL) : [];

    const fusedIds = fuseRankings(lexicalIds, vectorIds).slice(0, limit);
    const byId = new Map(active.map((e) => [e.id, e]));
    return fusedIds.map((id) => byId.get(id)).filter((e): e is MemoryEntry => Boolean(e));
  }

  async getSummary(tenantId: string): Promise<OrgMemorySummary> {
    const active = await this.repo.listActive(tenantId);
    return computeOrgMemorySummary(active);
  }

  /** Story 6 — every entry regardless of status, for the admin view. */
  async listAllForAdmin(tenantId: string): Promise<MemoryEntry[]> {
    return this.repo.listAll(tenantId);
  }

  /** Grandbo epic (Story 1/2, research.md R14) — every entry a member (not
   * just an admin) may browse: `active`/`conflicted`/`downgraded`, never
   * `deleted`. */
  async listVisibleForMember(tenantId: string): Promise<MemoryEntry[]> {
    return this.repo.listVisible(tenantId);
  }

  /** Grandbo epic (Story 4) — every incident that has cited this entry. */
  async getCitations(tenantId: string, entryId: string): Promise<Array<{ citingIncidentId: string; citedAt: Date }>> {
    return this.repo.listCitations(tenantId, entryId);
  }
}
