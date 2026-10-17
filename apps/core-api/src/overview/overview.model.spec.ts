import type { MemoryEntryListItem } from '../org-memory/memory-entry-presenter';
import { OVERVIEW_SUMMARY_MAX_CHARS, assembleOverview, toOverviewMemory, truncate } from './overview.model';

const entry = (o: Partial<MemoryEntryListItem>): MemoryEntryListItem =>
  ({ id: 'e', title: 't', summary: 's', status: 'active', updatedAt: '2026-10-01T00:00:00Z', ...o }) as MemoryEntryListItem;

describe('toOverviewMemory', () => {
  it('keeps only what the home panel reads and drops deleted entries', () => {
    const out = toOverviewMemory([
      entry({ id: 'a', maturity: 'established', corroborations: 3, kind: 'lesson', sourceIncidents: [{ incidentId: 'x' }] } as never),
      entry({ id: 'gone', status: 'deleted' }),
    ]);
    expect(out.map((e) => e.id)).toEqual(['a']);
    expect(Object.keys(out[0]!).sort()).toEqual(
      ['corroborations', 'id', 'kind', 'lastConfirmedAt', 'maturity', 'status', 'summary', 'title', 'updatedAt'].sort(),
    );
  });

  it('cuts a long summary short, with an ellipsis, and leaves a short one alone', () => {
    const long = 'x'.repeat(1000);
    const [cut] = toOverviewMemory([entry({ summary: long })]);
    expect(cut!.summary.length).toBeLessThanOrEqual(OVERVIEW_SUMMARY_MAX_CHARS);
    expect(cut!.summary.endsWith('…')).toBe(true);
    expect(truncate('short', 240)).toBe('short');
  });
});

describe('assembleOverview', () => {
  const ok = <T>(value: T): PromiseSettledResult<T> => ({ status: 'fulfilled', value });
  const bad = (): PromiseSettledResult<never> => ({ status: 'rejected', reason: new Error('boom') });

  it('returns every part and nothing unavailable when all four read', () => {
    const o = assembleOverview({ metrics: ok({} as never), incidents: ok([]), improvements: ok([]), memory: ok([]) });
    expect(o.unavailable).toEqual([]);
    expect(o.incidents).toEqual([]);
  });

  it('nulls a failed part and names it, leaving the others intact', () => {
    const o = assembleOverview({ metrics: ok({} as never), incidents: bad(), improvements: ok([]), memory: bad() });
    expect(o.incidents).toBeNull();
    expect(o.memory).toBeNull();
    expect(o.improvements).toEqual([]);
    expect(o.metrics).not.toBeNull();
    expect(o.unavailable).toEqual(['incidents', 'memory']);
  });
});
