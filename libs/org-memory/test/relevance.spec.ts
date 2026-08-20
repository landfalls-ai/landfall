import { computeTags, matchRelevantEntries } from '../src/relevance';
import type { MemoryEntry } from '../src/types';

function entry(overrides: Partial<MemoryEntry> = {}): MemoryEntry {
  return {
    id: 'e1',
    subjectType: 'service',
    subjectKey: 'checkout-api',
    tags: ['checkout-api', 'flake', '5xx'],
    title: 'checkout-api flakes',
    summary: 'checkout-api flakes under load',
    confidence: 'established',
    status: 'active',
    revision: 1,
    sourceIncidentIds: ['inc-1'],
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('computeTags', () => {
  it('lowercases, strips punctuation and stopwords, and dedupes', () => {
    expect(computeTags('The Checkout API is flaking, the Checkout API!')).toEqual(['checkout', 'api', 'flaking']);
  });

  it('caps the tag count', () => {
    const long = Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ');
    expect(computeTags(long, 5)).toHaveLength(5);
  });

  // 20260822-beacon-core-loop-hardening: reproduced, real live-run bug — a
  // slug-shaped topic (observed live: query_org_memory called with topic
  // 'core-api-db-pool-exhausted') used to collapse into ONE unsplittable tag,
  // unable to overlap with any naturally-tokenized entry ('pool', etc.) —
  // the root cause behind 0/4 real citation-match attempts across this
  // feature line. Fixed by dual-emitting the whole compound AND its parts.
  it('a hyphenated slug topic also yields its individual words, not only the whole compound', () => {
    expect(computeTags('core-api-db-pool-exhausted')).toEqual(
      expect.arrayContaining(['core-api-db-pool-exhausted', 'core', 'pool', 'exhausted']),
    );
  });

  it('a hyphenated identifier still keeps its whole-token form (backward-compatible, unchanged for the identifier-matching case)', () => {
    expect(computeTags('checkout-api')).toEqual(expect.arrayContaining(['checkout-api']));
  });

  it('text with no hyphens is byte-identical to before this fix — the split branch never triggers', () => {
    expect(computeTags('The Checkout API is flaking, the Checkout API!')).toEqual(['checkout', 'api', 'flaking']);
  });
});

describe('matchRelevantEntries', () => {
  it('returns entries sharing at least one tag, most relevant first', () => {
    const a = entry({ id: 'a', tags: ['checkout-api', 'flake'] });
    const b = entry({ id: 'b', tags: ['checkout-api', 'flake', '5xx', 'load'] });
    const c = entry({ id: 'c', tags: ['unrelated-vendor'] });
    const out = matchRelevantEntries([a, b, c], 'checkout-api flake 5xx load');
    expect(out.map((e) => e.id)).toEqual(['b', 'a']);
  });

  it('excludes non-active entries', () => {
    const a = entry({ id: 'a', status: 'downgraded', tags: ['checkout-api'] });
    expect(matchRelevantEntries([a], 'checkout-api')).toEqual([]);
  });

  it('returns nothing when the topic shares no tags with anything on record (honest empty, never a guess)', () => {
    const a = entry({ tags: ['checkout-api'] });
    expect(matchRelevantEntries([a], 'totally unrelated topic xyz')).toEqual([]);
  });

  it('is deterministic on a score tie (sorted by entry id)', () => {
    const a = entry({ id: 'b', tags: ['checkout-api'] });
    const b = entry({ id: 'a', tags: ['checkout-api'] });
    expect(matchRelevantEntries([a, b], 'checkout-api').map((e) => e.id)).toEqual(['a', 'b']);
  });

  // 20260822-beacon-core-loop-hardening: the exact real, reproduced end-to-end
  // scenario from a live db-pool-exhaustion run — an entry whose tags were
  // computed from a natural-language hypothesis sentence, queried by a model-
  // chosen slug topic. Before this fix, this returned [] every real time.
  it('a slug-shaped query topic now DOES match a naturally-tokenized entry — the real, reproduced end-to-end fix', () => {
    const realEntryText =
      'Hypothesis (seq 29): A problematic deployment (post 11:14) caused database connection pool ' +
      'exhaustion that led to increased error rates and service degradation for core-api.';
    const dbPoolEntry = entry({ id: 'real-entry', subjectKey: 'hypothesis-seq-problematic', tags: computeTags(realEntryText) });

    expect(matchRelevantEntries([dbPoolEntry], 'core-api-db-pool-exhausted')).toEqual([dbPoolEntry]);
  });
});
