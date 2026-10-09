import { DEFAULT_VIEW, loadView, requestWindowFor, resolveChoice, viewKey, widensToIncident, windowKeyFor, withLive, withWindow } from './canvasView';

const NOW = Date.parse('2026-09-04T15:00:00Z');

describe('canvasView (feature 20260904-130050)', () => {
  it('keys per viewer per room and defaults to the incident window, live at 15s', () => {
    expect(viewKey('acme', 'inc-1')).toBe('landfall.warroom.canvasView.acme.inc-1');
    expect(loadView('nope')).toEqual(DEFAULT_VIEW);
    expect(DEFAULT_VIEW).toMatchObject({ window: 'incident', live: true, intervalMs: 15000 });
  });

  it('turns a choice into the request window the batched call sends', () => {
    expect(requestWindowFor('15m', undefined, NOW)).toEqual({ lookback: '15m' });
    expect(requestWindowFor('incident', '2026-09-04T14:32:00Z', NOW)).toBeUndefined(); // the server computes and labels it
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
  // 20260921-180000, corrected after review: the empty-card "widen to the incident
  // window" offer used to be gated on `window === 'incident'`, preset IDENTITY. The
  // incident window is not the widest window available — it runs from 30 minutes
  // before the incident opened until now — so identity is the wrong question.
  describe('widensToIncident', () => {
    // Opened ten minutes ago, so the incident window is about forty minutes long.
    const YOUNG = new Date(NOW - 10 * 60_000).toISOString();
    // Opened three days ago.
    const OLD = new Date(NOW - 3 * 86_400_000).toISOString();

    it('never offers a widen to somebody already on the incident window', () => {
      expect(widensToIncident('incident', YOUNG, NOW)).toBe(false);
      expect(widensToIncident('incident', OLD, NOW)).toBe(false);
    });

    it('offers it when the viewer genuinely narrowed the canvas', () => {
      expect(widensToIncident('15m', YOUNG, NOW)).toBe(true);
      expect(widensToIncident('1h', OLD, NOW)).toBe(true);
      expect(widensToIncident({ from: new Date(NOW - 5 * 60_000).toISOString(), to: new Date(NOW).toISOString() }, OLD, NOW)).toBe(true);
    });

    it('does NOT offer it when taking it would NARROW the canvas', () => {
      // This is the bug: "Last 24 hours" on a ten-minute-old incident is not the
      // incident window either, and widening to a forty-minute window is the exact
      // opposite of what the button promises.
      expect(widensToIncident('24h', YOUNG, NOW)).toBe(false);
      expect(widensToIncident('6h', YOUNG, NOW)).toBe(false);
    });

    it('does not offer a SHIFT dressed up as a widen', () => {
      // An absolute window reaching back before the incident window starts: widening
      // would gain the recent minutes and lose the early ones.
      const from = new Date(NOW - 4 * 86_400_000).toISOString();
      const to = new Date(NOW - 2 * 86_400_000).toISOString();
      expect(widensToIncident({ from, to }, OLD, NOW)).toBe(false);
    });

    it('claims nothing about a window it cannot resolve', () => {
      expect(widensToIncident({ from: 'not-a-date', to: 'nor-this' }, OLD, NOW)).toBe(false);
    });
  });
});
