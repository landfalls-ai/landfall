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

/** Extract a small, deduplicated, lowercased tag set from free text — used to
 * both populate `org_memory_entries.tags` at write time and to match a query
 * topic against it at read time. */
export function computeTags(content: string, max = 12): string[] {
  const words = content
    .toLowerCase()
    .replace(/[^a-z0-9_\-\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of words) {
    if (seen.has(w)) continue;
    seen.add(w);
    out.push(w);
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
