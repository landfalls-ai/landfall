// belief-stats.ts: what is DERIVED about a belief at read time
// (specs/20261002-second-brain-learning-cycle, contracts/rest.md sections 1
// and 7). None of it is stored: maturity, the use counts and "contested" are
// computed from the entry, its citations and its links every time, so they
// cannot go stale when evidence is withdrawn or a belief is used.
import { deriveMaturity, type MemoryCitation, type MemoryEntry, type MemoryLink, type MemoryMaturity } from '@landfall/org-memory';

export interface BeliefStats {
  maturity: MemoryMaturity;
  /** Distinct incidents the belief rests on. */
  corroborations: number;
  uses: { total: number; helped: number; wrong: number };
  /** An active belief contradicts or replaces this one. */
  contested: boolean;
  evidenceCount: number;
  /** When the newest finding it still rests on was stated. */
  lastConfirmedAt: string | null;
}

/** The relations that dispute a belief. `replaces` is here beside
 * `contradicts`: a belief that was NOT superseded (it had matured, or a person
 * had touched it) still has an active belief saying it no longer holds. */
const DISPUTING = new Set(['contradicts', 'replaces']);

/**
 * The ids, among `entryIds`, that an ACTIVE belief disputes. `statusOf`
 * answers for the disputing side; a link from a retired or deleted belief
 * disputes nothing any more.
 */
export function contestedIds(links: readonly MemoryLink[], statusOf: (entryId: string) => string | undefined): Set<string> {
  const out = new Set<string>();
  for (const l of links) {
    if (DISPUTING.has(l.relation) && statusOf(l.fromEntryId) === 'active') out.add(l.toEntryId);
  }
  return out;
}

export function beliefStatsOf(entry: MemoryEntry, citations: readonly Pick<MemoryCitation, 'outcome'>[], contested: boolean, now: number = Date.now()): BeliefStats {
  const helped = citations.filter((c) => c.outcome === 'helped').length;
  const wrong = citations.filter((c) => c.outcome === 'wrong').length;
  const evidence = entry.evidence ?? [];
  const admitted = evidence.filter((e) => e.admitted !== false);
  const times = admitted.map((e) => Date.parse(e.at)).filter((t) => !Number.isNaN(t));
  return {
    maturity: deriveMaturity({
      status: entry.status,
      expiresAt: entry.expiresAt ?? null,
      supportingIncidents: entry.sourceIncidentIds.length,
      helpfulUses: helped,
      // An entry the older fold marked `conflicted` is disputed too.
      contested: contested || entry.status === 'conflicted',
      handAdded: !!entry.createdByName,
      now,
    }),
    corroborations: entry.sourceIncidentIds.length,
    uses: { total: citations.length, helped, wrong },
    contested,
    // An entry written before the learning cycle stores no evidence of its
    // own; it rested on one finding per source incident, so that is its count.
    evidenceCount: evidence.length > 0 ? admitted.length : entry.sourceIncidentIds.length,
    lastConfirmedAt: times.length ? new Date(Math.max(...times)).toISOString() : null,
  };
}
