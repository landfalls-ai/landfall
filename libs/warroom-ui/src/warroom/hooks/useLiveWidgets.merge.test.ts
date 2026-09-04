// Feature 20260904-130050 (FR-014): the badge-honesty rules of the batched merge.
import { mergeLiveWidgets, type LastGood } from './useLiveWidgets';
import type { ProjWidget } from '../../widgets';

const projected: ProjWidget[] = [
  { widgetId: 'w-a', type: 'chart', title: 'A', status: 'rendered', moduleId: 'mod-a', data: { series: [] } },
  { widgetId: 'w-b', type: 'chart', title: 'B', status: 'rendered', moduleId: 'mod-b', data: { series: [] } },
  { widgetId: 'w-status', type: 'logView', title: 'Status', status: 'rendered', data: { lines: [] }, fetchedAt: '2026-09-04T14:00:00Z' },
];
const response = {
  window: { from: 'f', to: 't', label: 'last 15 min' },
  fetchedAt: '2026-09-04T15:00:00Z',
  widgets: {
    'w-a': { widgetId: 'w-a', status: 'rendered' as const, data: { series: [{ label: 'x', points: [] }] }, fetchedAt: '2026-09-04T15:00:00Z', window: { from: 'f', to: 't' } },
    'w-b': { widgetId: 'w-b', status: 'failed' as const, error: { message: 'source unavailable' } },
  },
};

describe('mergeLiveWidgets', () => {
  it('marks a rendered live result live with its window; a data-only widget is a snapshot', () => {
    const out = mergeLiveWidgets(projected, response, new Map(), new Set(['w-a', 'w-b']));
    expect(out[0]).toMatchObject({ refresh: 'live', window: { label: 'last 15 min' }, fetchedAt: '2026-09-04T15:00:00Z' });
    expect(out[2]).toMatchObject({ refresh: 'snapshot', capturedAt: '2026-09-04T14:00:00Z' });
  });

  it('keeps last good data on a failed refresh and marks it stale with the reason', () => {
    const lastGood: LastGood = new Map([['w-b', { data: { series: [{ label: 'old', points: [] }] }, fetchedAt: '2026-09-04T14:59:00Z' }]]);
    const out = mergeLiveWidgets(projected, response, lastGood, new Set(['w-a', 'w-b']));
    expect(out[1]).toMatchObject({ status: 'rendered', refresh: 'stale', error: 'source unavailable', data: { series: [{ label: 'old' }] } });
  });

  it('a failed refresh with no last good data is failed, never live', () => {
    const out = mergeLiveWidgets(projected, response, new Map(), new Set(['w-a', 'w-b']));
    expect(out[1]).toMatchObject({ status: 'failed', refresh: 'stale' });
  });

  it('before the first response every query-backed widget is a snapshot, not live', () => {
    const out = mergeLiveWidgets(projected, undefined, new Map(), new Set());
    expect(out[0].refresh).toBe('snapshot');
    expect(out[1].refresh).toBe('snapshot');
  });
});
