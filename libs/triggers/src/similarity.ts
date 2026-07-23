// similarity.ts — deterministic similar-incident retrieval (feature 011). Ranks
// past incidents by same-entity + same-signal + title keyword overlap. A pure
// first cut (pgvector semantic similarity is a later enhancement); jest-testable.

import type { CanonicalTrigger, IncidentSummary, SimilarIncident } from './types';

function tokens(s: string): Set<string> {
  return new Set(
    s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2),
  );
}

function overlap(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const t of a) if (b.has(t)) n++;
  return n;
}

/**
 * Rank `candidates` by similarity to the target (a trigger or an incident
 * summary). Same entity (+3) and same signal (+3) dominate; title/keyword overlap
 * adds fractional weight. Score 0 → excluded. Empty in → empty out (no fabrication).
 */
export function findSimilarIncidents(
  target: { entity: string; signal: string; title: string },
  candidates: IncidentSummary[],
): SimilarIncident[] {
  const tEnt = target.entity?.toLowerCase();
  const tSig = target.signal?.toLowerCase();
  const tTok = tokens(target.title ?? '');
  const out: SimilarIncident[] = [];
  for (const c of candidates) {
    const reasons: string[] = [];
    let score = 0;
    if (tEnt && c.entity?.toLowerCase() === tEnt) { score += 3; reasons.push('same entity'); }
    if (tSig && c.signal?.toLowerCase() === tSig) { score += 3; reasons.push('same signal'); }
    const kw = overlap(tTok, tokens(c.title ?? ''));
    if (kw > 0) { score += Math.min(kw, 2) * 0.5; reasons.push(`${kw} shared keyword(s)`); }
    if (score > 0) out.push({ ...c, score, reasons });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Convenience: similarity from a canonical trigger. */
export function similarToTrigger(trigger: CanonicalTrigger, candidates: IncidentSummary[]): SimilarIncident[] {
  return findSimilarIncidents({ entity: trigger.entity, signal: trigger.signal, title: trigger.title }, candidates);
}
