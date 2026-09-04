import { DEFAULT_VIEW, loadView, requestWindowFor, resolveChoice, viewKey, windowKeyFor, withLive, withWindow } from './canvasView';

const NOW = Date.parse('2026-09-04T15:00:00Z');

describe('canvasView (feature 20260904-130050)', () => {
  it('keys per viewer per room and defaults to the incident window, live at 15s', () => {
    expect(viewKey('acme', 'inc-1')).toBe('landfall.warroom.canvasView.acme.inc-1');
    expect(loadView('nope')).toEqual(DEFAULT_VIEW);
    expect(DEFAULT_VIEW).toMatchObject({ window: 'incident', live: true, intervalMs: 15000 });
  });

  it('turns a choice into the request window the batched call sends', () => {
    expect(requestWindowFor('15m', undefined, NOW)).toEqual({ lookback: '15m' });
    expect(requestWindowFor('incident', '2026-09-04T14:32:00Z', NOW)).toEqual({ from: '2026-09-04T14:02:00.000Z', to: '2026-09-04T15:00:00.000Z' });
    expect(requestWindowFor({ from: 'a', to: 'b' }, undefined, NOW)).toEqual({ from: 'a', to: 'b' });
    expect(windowKeyFor('1h')).toBe('1h');
    expect(windowKeyFor({ from: 'a', to: 'b' })).toBe('a..b');
  });

  it('labels the choice for the toolbar', () => {
    const r = resolveChoice('incident', '2026-09-04T14:32:00Z', NOW);
    expect('error' in r ? r.error : r.label).toBe('incident window');
    const c = resolveChoice({ from: '2026-09-04T13:00:00Z', to: '2026-09-04T14:00:00Z' }, undefined, NOW);
    expect('error' in c ? c.error : c.label).toBe('13:00 → 14:00 UTC');
  });

  it('updates immutably', () => {
    const v = withLive(withWindow(DEFAULT_VIEW, '3h'), false);
    expect(v).toEqual({ v: 1, window: '3h', live: false, intervalMs: 15000 });
    expect(DEFAULT_VIEW.window).toBe('incident');
  });
});
