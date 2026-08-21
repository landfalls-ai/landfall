// relevance.ts — structured tag/keyword matching for org-memory retrieval
// (feature 054, R7), PLUS (20260823-grandbo-memory-architecture) the pure
// fusion function that combines it with a separate semantic/vector-similarity
// ranking computed elsewhere (apps/core-api's org-memory.repository.ts —
// research.md R8: this library stays framework-free, so the embedding call
// and the raw-SQL vector query both live in core-api's own NestJS DI graph,
// not here). `computeTags`/`matchRelevantEntries` below are UNCHANGED by that
// feature (research.md R3) — a live test this session proved pure keyword
// overlap alone cannot relate two differently-worded incidents about the same
// real problem, which is exactly the gap `fuseRankings` exists to close.
import type { MemoryEntry } from './types';

const STOPWORDS = new Set([
  'the', 'a', 'an', 'is', 'was', 'were', 'are', 'be', 'been', 'to', 'of', 'in',
  'on', 'for', 'and', 'or', 'but', 'this', 'that', 'it', 'its', 'with', 'has',
  'have', 'had', 'at', 'by', 'from', 'as', 'we', 'our', 'i', 'not', 'no',
]);

/**
 * Extract a small, deduplicated, lowercased tag set from free text — used to
 * both populate `org_memory_entries.tags` at write time and to match a query
 * topic against it at read time.
 *
 * 20260822-beacon-core-loop-hardening (real, reproduced live-run bug): a
 * hyphenated compound (`core-api-db-pool-exhausted`) is kept as ONE whole
 * token — never split on the hyphen — which is right for a real service/
 * subject identifier (`checkout-api` should match `checkout-api`, not
 * fragment into unrelated pieces). But when `query_org_memory`'s CALLER
 * chooses a slug-shaped topic instead of a natural-language phrase (observed
 * live: the model called it with `topic: 'core-api-db-pool-exhausted'`), the
 * ENTIRE topic collapsed into that one unsplittable token, which could never
 * overlap with an entry's own naturally-tokenized tags (e.g. `'pool'` from
 * "...caused database connection pool exhaustion...") — the root cause behind
 * every real citation-match failure this whole feature line observed (0 of 4
 * real live attempts). Reproduced directly: `computeTags('core-api-db-pool-
 * exhausted')` returned exactly `['core-api-db-pool-exhausted']` before this
 * fix.
 *
 * Fixed by DUAL-EMITTING: the whole compound token (preserving exact-
 * identifier matching, unchanged for space-separated text since it never
 * exercises this path) PLUS its individual hyphen-separated parts (so a slug
 * topic now also contributes `'pool'`, `'exhausted'`, etc., giving it a real
 * chance to overlap with naturally-tokenized entry tags). Backward-compatible
 * with every existing caller: text with no hyphens is byte-identical to
 * before (the split branch never triggers), and a hyphenated identifier like
 * `checkout-api` still appears as its own whole tag exactly as it did.
 */
export function computeTags(content: string, max = 12): string[] {
  const words = content
    .toLowerCase()
    .replace(/[^a-z0-9_\-\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));

  const seen = new Set<string>();
  const out: string[] = [];
  const add = (w: string): void => {
    if (out.length >= max || seen.has(w) || w.length === 0) return;
    seen.add(w);
    out.push(w);
  };

  for (const w of words) {
    add(w);
    if (w.includes('-')) {
      for (const part of w.split('-')) {
        if (part.length > 2 && !STOPWORDS.has(part)) add(part);
      }
    }
    if (out.length >= max) break;
  }
  return out;
}

/** Score = number of shared tags between an entry and the query's own tag set. */
function overlapScore(entryTags: readonly string[], queryTags: readonly string[]): number {
  const entrySet = new Set(entryTags);
  let score = 0;
  for (const t of queryTags) if (entrySet.has(t)) score += 1;
  return score;
}

/**
 * Rank an organization's `active` entries against a free-text topic (an
 * incident's subject, a chat question, a keyword). Returns only entries with
 * at least one shared tag, most-relevant first, stable by `entryId` on a tie
 * so results are deterministic across repeated calls.
 */
export function matchRelevantEntries(
  entries: readonly MemoryEntry[],
  topic: string,
  limit = 5,
): MemoryEntry[] {
  const queryTags = computeTags(topic);
  if (queryTags.length === 0) return [];

  return entries
    .filter((e) => e.status === 'active')
    .map((e) => ({ entry: e, score: overlapScore(e.tags, queryTags) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id))
    .slice(0, limit)
    .map((r) => r.entry);
}

/**
 * How wide each individual ranked list (lexical, vector) is built BEFORE
 * fusion — data-model.md/research.md R7: fusing two already-truncated top-5
 * lists throws away exactly the candidates Reciprocal Rank Fusion exists to
 * rescue (an entry ranked 8th lexically but 2nd semantically would never get
 * a chance to combine). The caller fuses at this width, then slices to its
 * own real, smaller `limit` only after fusion.
 */
export const CANDIDATE_POOL = 25;

/**
 * Reciprocal Rank Fusion (Cormack et al., k=60 — the standard smoothing
 * constant used across production hybrid-search systems) over two
 * independently-ranked id lists (data-model.md). Each list contributes
 * `1 / (k + rank)` per id it contains (`rank` is 1-indexed: the first result
 * contributes the most); an id absent from a list simply contributes nothing
 * from it. The result is sorted by combined score, descending, with a stable
 * ascending-id tiebreak so a repeated call with identical inputs is always
 * byte-identical — no snapshot of "whichever list happened to list it first"
 * silently varies across runs.
 *
 * Deliberately ID-only: the caller (`findRelevant`) re-hydrates entries from
 * its own already-fetched map, so this function needs no DB access and no
 * knowledge of `MemoryEntry`'s shape — keeping it a pure, trivially unit-
 * testable function (research.md R8).
 */
export function fuseRankings(
  lexicalIds: readonly string[],
  vectorIds: readonly string[],
  k = 60,
): string[] {
  const scores = new Map<string, number>();
  const add = (ids: readonly string[]): void => {
    ids.forEach((id, index) => {
      const rank = index + 1;
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank));
    });
  };
  add(lexicalIds);
  add(vectorIds);

  return [...scores.entries()]
    .sort(([idA, scoreA], [idB, scoreB]) => scoreB - scoreA || idA.localeCompare(idB))
    .map(([id]) => id);
}
