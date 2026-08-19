// org-memory-read.service.ts — the ONE read seam every consumer (diagnosis
// agent port, chat-reactive lookup, MCP tool, Edge Bridge, admin view) calls
// through (feature 054, R14's plan note: "no story below implements a second
// one"). Every method is tenant-scoped via the repository's `withTenant` calls.
import { Injectable } from '@nestjs/common';
import { matchRelevantEntries, computeOrgMemorySummary, type MemoryEntry, type OrgMemorySummary } from '@landfall/org-memory';
import { OrgMemoryRepository } from './org-memory.repository';

@Injectable()
export class OrgMemoryReadService {
  constructor(private readonly repo: OrgMemoryRepository) {}

  async getEntryById(tenantId: string, entryId: string): Promise<MemoryEntry | null> {
    return this.repo.getById(tenantId, entryId);
  }

  async listActiveEntries(tenantId: string): Promise<MemoryEntry[]> {
    return this.repo.listActive(tenantId);
  }

  /** On-demand, best-effort relevance lookup (R7/R8) — callers wrap this in
   * their own timeout; this method itself never throws for "nothing found". */
  async findRelevant(tenantId: string, topic: string, limit = 5): Promise<MemoryEntry[]> {
    const active = await this.repo.listActive(tenantId);
    return matchRelevantEntries(active, topic, limit);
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
