// org-memory-read.service.ts — the ONE read seam every consumer (diagnosis
// agent port, chat-reactive lookup, MCP tool, Edge Bridge, admin view) calls
// through (feature 054, R14's plan note: "no story below implements a second
// one"). Every method is tenant-scoped by the ports' `tenantId` argument.
//
// pluggable-core T075 (research.md R15): a thin caller over the
// backend-neutral `MEMORY_STORE` / `MEMORY_RETRIEVER` ports. The hybrid
// lexical+vector fold `findRelevant` used to compose here now lives in the
// retriever (each backend answers it its own way — pgvector, Zep's graph,
// lexical-only in memory); this method keeps its `MemoryEntry[]` contract so
// none of its four callers change.
import { Inject, Injectable } from '@nestjs/common';
import { MEMORY_RETRIEVER, MEMORY_STORE, type MemoryEntry, type MemoryRetriever, type MemoryStore, type OrgMemorySummary } from '@landfall/org-memory';

@Injectable()
export class OrgMemoryReadService {
  constructor(
    @Inject(MEMORY_STORE) private readonly store: MemoryStore,
    @Inject(MEMORY_RETRIEVER) private readonly retriever: MemoryRetriever,
  ) {}

  async getEntryById(tenantId: string, entryId: string): Promise<MemoryEntry | null> {
    return this.store.getById(tenantId, entryId);
  }

  async listActiveEntries(tenantId: string): Promise<MemoryEntry[]> {
    return this.store.listActive(tenantId);
  }

  /**
   * On-demand, best-effort relevance lookup (R7/R8) — callers wrap this in
   * their own timeout; this method itself never throws for "nothing found".
   * An embedding failure/timeout falls back to lexical-only results inside
   * the retriever (reported as `degraded` there), never an empty result
   * (FR-007's corrected wording — "nothing on record" must stay true only for
   * a query that genuinely matches nothing on either signal).
   */
  async findRelevant(tenantId: string, topic: string, limit = 5): Promise<MemoryEntry[]> {
    const result = await this.retriever.findRelevant(tenantId, topic, { limit });
    return result.entries.map((r) => r.entry);
  }

  async getSummary(tenantId: string): Promise<OrgMemorySummary> {
    return this.retriever.summary(tenantId);
  }

  /** Story 6 — every entry regardless of status, for the admin view. */
  async listAllForAdmin(tenantId: string): Promise<MemoryEntry[]> {
    return this.store.listAll(tenantId);
  }

  /** Grandbo epic (Story 1/2, research.md R14) — every entry a member (not
   * just an admin) may browse: `active`/`conflicted`/`downgraded`, never
   * `deleted`. */
  async listVisibleForMember(tenantId: string): Promise<MemoryEntry[]> {
    return this.store.listVisible(tenantId);
  }

  /** Grandbo epic (Story 4) — every incident that has cited this entry. */
  async getCitations(tenantId: string, entryId: string): Promise<Array<{ citingIncidentId: string; citedAt: Date }>> {
    return this.store.listCitations(tenantId, entryId);
  }
}
