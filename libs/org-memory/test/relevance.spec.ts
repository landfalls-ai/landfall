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
});
