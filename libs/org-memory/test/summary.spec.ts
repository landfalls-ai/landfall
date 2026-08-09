import { computeOrgMemorySummary } from '../src/summary';
import type { MemoryEntry } from '../src/types';

function entry(overrides: Partial<MemoryEntry> = {}): MemoryEntry {
  return {
    id: 'e1',
    subjectType: 'service',
    subjectKey: 'checkout-api',
    tags: [],
    title: 't',
    summary: 's',
    confidence: 'established',
    status: 'active',
    revision: 1,
    sourceIncidentIds: ['inc-1'],
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('computeOrgMemorySummary', () => {
  it('counts only active entries in totalEntries/bySubjectType, but all statuses in byStatus', () => {
    const entries = [
      entry({ id: 'a', status: 'active', subjectType: 'service' }),
      entry({ id: 'b', status: 'active', subjectType: 'vendor' }),
      entry({ id: 'c', status: 'downgraded', subjectType: 'service' }),
    ];
    const summary = computeOrgMemorySummary(entries);
    expect(summary.totalEntries).toBe(2);
    expect(summary.bySubjectType).toEqual({ service: 1, vendor: 1 });
    expect(summary.byStatus).toEqual({ active: 2, downgraded: 1 });
  });

  it('reports the most recent updatedAt among active entries only', () => {
    const entries = [
      entry({ id: 'a', status: 'active', updatedAt: '2026-08-01T00:00:00.000Z' }),
      entry({ id: 'b', status: 'active', updatedAt: '2026-08-05T00:00:00.000Z' }),
      entry({ id: 'c', status: 'deleted', updatedAt: '2026-08-09T00:00:00.000Z' }),
    ];
    expect(computeOrgMemorySummary(entries).mostRecentUpdateAt).toBe('2026-08-05T00:00:00.000Z');
  });

  it('is empty-but-honest for an organization with no memory yet', () => {
    expect(computeOrgMemorySummary([])).toEqual({
      totalEntries: 0,
      bySubjectType: {},
      byStatus: {},
      mostRecentUpdateAt: null,
    });
  });
});
