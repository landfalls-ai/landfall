// Feature 20260904-130050 (FR-014): the badge-honesty rules of the batched merge.
import { goodKeyFor, lastGoodKey, mergeLiveWidgets, type LastGood } from './useLiveWidgets';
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
    const lastGood: LastGood = new Map([[lastGoodKey('w-b', 'incident'), { data: { series: [{ label: 'old', points: [] }] }, fetchedAt: '2026-09-04T14:59:00Z' }]]);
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

describe('mergeLiveWidgets: windows and the live toggle (senior review of PR #2180)', () => {
  it('last good data is only good for the window it was read for', () => {
    const lastGood: LastGood = new Map([[`w-b|15m`, { data: { series: [{ label: 'fifteen', points: [] }] }, fetchedAt: 'x', window: { from: 'a', to: 'b', label: 'last 15 min' } }]]);
    const same = mergeLiveWidgets(projected, response, lastGood, new Set(['w-b']), { windowKey: '15m', live: true });
    expect(same[1]).toMatchObject({ status: 'rendered', refresh: 'stale', window: { label: 'last 15 min' } });
    const other = mergeLiveWidgets(projected, response, lastGood, new Set(['w-b']), { windowKey: '24h', live: true });
    expect(other[1]).toMatchObject({ status: 'failed', refresh: 'stale' });
    expect(other[1].data).not.toEqual({ series: [{ label: 'fifteen', points: [] }] });
  });

  it('with Live off, a rendered result is a snapshot, never live', () => {
    const out = mergeLiveWidgets(projected, response, new Map(), new Set(['w-a', 'w-b']), { windowKey: 'incident', live: false });
    expect(out[0].refresh).toBe('snapshot');
    expect(out[0].fetchedAt).toBe('2026-09-04T15:00:00Z');
  });
});

describe('mergeLiveWidgets — per-widget window overrides (feature 20260921-102919)', () => {
  const override = { from: '2026-09-04T14:02:00.000Z', to: '2026-09-04T14:19:00.000Z' };
  const opts = { windowKey: 'incident', live: true, overrides: { 'w-a': override } };

  it('stamps the override and labels the window from it, not from the batch', () => {
    const out = mergeLiveWidgets(projected, response, new Map(), new Set(['w-a', 'w-b']), opts);
    expect(out[0].override).toEqual(override);
    expect(out[0].window?.label).toBe('14:02 → 14:19 UTC');
    expect(out[1].override).toBeUndefined();
    expect(out[1].window?.label ?? 'last 15 min').toBe('last 15 min');
  });

  it('reads last-good data under the widget\'s own key, never the canvas key', () => {
    const canvasGood: LastGood = new Map([[lastGoodKey('w-a', 'incident'), { data: { series: [{ label: 'canvas', points: [] }] }, fetchedAt: 'c' }]]);
    const failed = { ...response, widgets: { 'w-a': { widgetId: 'w-a', status: 'failed' as const, error: { message: 'boom' } } } };
    const miss = mergeLiveWidgets(projected, failed, canvasGood, new Set(['w-a']), opts);
    expect(miss[0].status).toBe('failed'); // the canvas-window entry does not stand in for the zoomed read
    const zoomGood: LastGood = new Map([[goodKeyFor('w-a', 'incident', opts.overrides), { data: { series: [{ label: 'zoom', points: [] }] }, fetchedAt: 'z' }]]);
    const hit = mergeLiveWidgets(projected, failed, zoomGood, new Set(['w-a']), opts);
    expect(hit[0]).toMatchObject({ status: 'rendered', refresh: 'stale', data: { series: [{ label: 'zoom' }] } });
  });

  it('goodKeyFor uses the from..to form so an applied canvas window shares the key', () => {
    expect(goodKeyFor('w-a', 'incident', opts.overrides)).toBe(lastGoodKey('w-a', `${override.from}..${override.to}`));
    expect(goodKeyFor('w-b', 'incident', opts.overrides)).toBe(lastGoodKey('w-b', 'incident'));
  });
});

describe('mergeLiveWidgets — lastRender (feature 20260921-092354)', () => {
  const prov = { moduleId: 'mod-a', hash: 'h', pluginCalls: [{ source: 'cloudwatch', operation: 'getMetricData', fetchedAt: '2026-09-04T15:00:00Z', partial: true }] };
  const withProv = {
    ...response,
    widgets: {
      'w-a': { ...response.widgets['w-a'], provenance: prov },
      'w-b': { ...response.widgets['w-b'], provenance: prov, window: { from: 'f', to: 't' } },
    },
  };

  it('keeps the last render provenance and window on a rendered result', () => {
    const out = mergeLiveWidgets(projected, withProv, new Map(), new Set(['w-a', 'w-b']));
    expect(out[0].lastRender).toMatchObject({ fetchedAt: '2026-09-04T15:00:00Z', window: { from: 'f', to: 't' }, provenance: prov });
  });

  it('keeps it on a failed result too (stale over last good, or failed outright)', () => {
    const lastGood: LastGood = new Map([[lastGoodKey('w-b', 'incident'), { data: { series: [] }, fetchedAt: '2026-09-04T14:59:00Z' }]]);
    const stale = mergeLiveWidgets(projected, withProv, lastGood, new Set(['w-a', 'w-b']));
    expect(stale[1].refresh).toBe('stale');
    expect(stale[1].lastRender?.provenance).toEqual(prov);
    const failed = mergeLiveWidgets(projected, withProv, new Map(), new Set(['w-a', 'w-b']));
    expect(failed[1].status).toBe('failed');
    expect(failed[1].lastRender?.provenance).toEqual(prov);
  });

  it('a data-only widget and a widget before its first response have no lastRender', () => {
    const out = mergeLiveWidgets(projected, withProv, new Map(), new Set(['w-a', 'w-b']));
    expect(out[2].lastRender).toBeUndefined();
    const none = mergeLiveWidgets(projected, undefined, new Map(), new Set());
    expect(none[0].lastRender).toBeUndefined();
  });
});
