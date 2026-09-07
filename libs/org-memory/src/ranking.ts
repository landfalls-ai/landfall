// ranking.ts — turns the two id lists every retriever builds (lexical, vector)
// into `RankedEntry`s (pluggable-core T069). The same Reciprocal Rank Fusion
// `fuseRankings` applies (k=60), kept side by side with the per-signal flags
// the port reports, so the Postgres and in-memory retrievers rank identically
// and a caller can see WHICH signal produced a hit.
import type { MemoryEntry } from './types';
import type { RankedEntry } from './ports';

export function rankEntries(
  entries: readonly MemoryEntry[],
  lexicalIds: readonly string[],
  vectorIds: readonly string[],
  limit: number,
  k = 60,
): RankedEntry[] {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const scores = new Map<string, { score: number; lexical: boolean; vector: boolean }>();
  const add = (ids: readonly string[], signal: 'lexical' | 'vector'): void => {
    ids.forEach((id, index) => {
      const current = scores.get(id) ?? { score: 0, lexical: false, vector: false };
      current.score += 1 / (k + index + 1);
      current[signal] = true;
      scores.set(id, current);
    });
  };
  add(lexicalIds, 'lexical');
  add(vectorIds, 'vector');

  return [...scores.entries()]
    .sort(([idA, a], [idB, b]) => b.score - a.score || idA.localeCompare(idB))
    .slice(0, limit)
    .flatMap(([id, r]) => {
      const entry = byId.get(id);
      return entry ? [{ entry, score: r.score, lexical: r.lexical, vector: r.vector }] : [];
    });
}
