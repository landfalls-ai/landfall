// summary.ts — the pure Organization Memory Summary fold (feature 054, Story 7,
// FR-017). Mirrors `libs/org-metrics`'s `computeOrgMetrics`/`rollupOrgMetrics`
// shape (R14): a pure aggregation over already-loaded rows, never a second
// competing aggregation approach.
import type { MemoryEntry, OrgMemorySummary } from './types';

/** Roll an organization's `active` memory entries up into the Story 7 summary. */
export function computeOrgMemorySummary(entries: readonly MemoryEntry[]): OrgMemorySummary {
  const active = entries.filter((e) => e.status === 'active');

  const bySubjectType: Record<string, number> = {};
  const byStatus: Record<string, number> = {};
  for (const e of entries) {
    byStatus[e.status] = (byStatus[e.status] ?? 0) + 1;
  }
  for (const e of active) {
    bySubjectType[e.subjectType] = (bySubjectType[e.subjectType] ?? 0) + 1;
  }

  let mostRecentUpdateAt: string | null = null;
  for (const e of active) {
    if (mostRecentUpdateAt === null || e.updatedAt > mostRecentUpdateAt) mostRecentUpdateAt = e.updatedAt;
  }

  return {
    totalEntries: active.length,
    bySubjectType,
    byStatus,
    mostRecentUpdateAt,
  };
}
