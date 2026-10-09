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
import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  CANDIDATE_POOL,
  MEMORY_RETRIEVER,
  MEMORY_STORE,
  type MemoryCitation,
  type MemoryCitationRow,
  type MemoryEntry,
  type MemoryRetriever,
  type MemoryStore,
  type OrgMemorySummary,
} from '@landfall/org-memory';
import { ARCHITECTURE_RELEVANCE_PORT, isArchitectureEntryId, type ArchitectureRelevancePort } from '@landfall/architecture-map';
import { beliefStatsOf, contestedIds, type BeliefStats } from './belief-stats';

/** Above this many entries one tenant-wide citation read is cheaper than one
 * read per entry. */
const PER_ENTRY_CITATION_READS = 12;

@Injectable()
export class OrgMemoryReadService {
  constructor(
    @Inject(MEMORY_STORE) private readonly store: MemoryStore,
    @Inject(MEMORY_RETRIEVER) private readonly retriever: MemoryRetriever,
    // specs/20260825-architecture-map (senior design review M1/M2): folded in
    // HERE, above the MemoryRetriever port, so every backend (postgres/
    // in-memory/zep) gets architecture context identically — never inside one
    // retriever implementation. @Optional() so a deployment/test that never
    // wires the architecture module has no hard dependency on it.
    @Optional() @Inject(ARCHITECTURE_RELEVANCE_PORT) private readonly architecture?: ArchitectureRelevancePort,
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
    if (!this.architecture) {
      const result = await this.retriever.findRelevant(tenantId, topic, { limit });
      return result.entries.map((r) => r.entry);
    }
    // data-model.md §6 (M1/M2): fetch both pools at CANDIDATE_POOL width, THEN
    // merge and slice to the caller's real limit — slicing either pool to
    // `limit` first would throw away exactly the candidates a cross-pool
    // merge exists to rescue (the same reasoning fuseRankings/rankEntries
    // already apply within one pool). Each pool computes its own RRF score
    // independently (same formula, same k) — comparing them directly is an
    // approximation, not a perfectly calibrated ranking, which is sufficient
    // for graceful degradation, not a correctness requirement.
    const [memResult, archResult] = await Promise.all([
      this.retriever.findRelevant(tenantId, topic, { limit: CANDIDATE_POOL }),
      this.architecture.findRelevant(tenantId, topic, CANDIDATE_POOL).catch(() => ({ entries: [], degraded: true })),
    ]);
    const merged = [...memResult.entries, ...archResult.entries]
      .sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id))
      .slice(0, limit);
    return merged.map((r) => r.entry);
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
  async getCitations(tenantId: string, entryId: string): Promise<MemoryCitation[]> {
    return this.store.listCitations(tenantId, entryId);
  }

  /**
   * specs/20261002-second-brain-learning-cycle (FR-014, FR-026): what is
   * derived about each belief at read time (maturity, corroborations, uses,
   * contested, evidence count, last confirmed). One place, so the list, the
   * detail, the room's offer and what Beacon receives can never disagree
   * about how mature a belief is.
   *
   * An architecture-derived entry (`arch:` id) is not a belief and gets no
   * stats. Absent from the map means "not a belief", never "seedling".
   */
  async beliefStats(tenantId: string, entries: readonly MemoryEntry[]): Promise<Map<string, BeliefStats>> {
    const beliefs = entries.filter((e) => !isArchitectureEntryId(e.id));
    const out = new Map<string, BeliefStats>();
    if (beliefs.length === 0) return out;
    const ids = beliefs.map((e) => e.id);

    const citationsByEntry = new Map<string, MemoryCitation[]>();
    if (beliefs.length <= PER_ENTRY_CITATION_READS) {
      const lists = await Promise.all(ids.map((id) => this.store.listCitations(tenantId, id)));
      ids.forEach((id, i) => citationsByEntry.set(id, lists[i]));
    } else {
      const rows: MemoryCitationRow[] = await this.store.findCitations(tenantId);
      for (const row of rows) citationsByEntry.set(row.entryId, [...(citationsByEntry.get(row.entryId) ?? []), row]);
    }

    const links = await this.store.listLinks(tenantId, ids);
    // The disputing side's status: known for entries in hand, read for the rest.
    const status = new Map<string, string | undefined>(beliefs.map((e) => [e.id, e.status]));
    const unknown = [...new Set(links.map((l) => l.fromEntryId))].filter((id) => !status.has(id));
    const fetched = await Promise.all(unknown.map((id) => this.store.getById(tenantId, id)));
    unknown.forEach((id, i) => status.set(id, fetched[i]?.status));
    const contested = contestedIds(links, (id) => status.get(id));

    for (const entry of beliefs) out.set(entry.id, beliefStatsOf(entry, citationsByEntry.get(entry.id) ?? [], contested.has(entry.id)));
    return out;
  }
}
