// relevance.ts — structured tag/keyword matching for org-memory retrieval
// (feature 054, R7). Deliberately NOT semantic/embedding-based: this mirrors
// `libs/triggers/src/similarity.ts`'s existing "keyword overlap only, semantic
// similarity is a later enhancement" precedent, so this feature is not the
// first consumer of the `vector` Postgres extension (enabled since migration
// `0007` but unused by any shipped feature).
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
