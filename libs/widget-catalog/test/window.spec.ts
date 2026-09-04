import { MAX_WINDOW_MS, incidentWindow, parseLookback, parseWindow, stepForWindow } from '../src';

const NOW = Date.parse('2026-09-04T15:00:00Z');

describe('time windows', () => {
  it('parses lookbacks', () => {
    expect(parseLookback('15m')).toBe(15 * 60_000);
    expect(parseLookback('1h')).toBe(3_600_000);
    expect(parseLookback('7d')).toBe(MAX_WINDOW_MS);
    expect(parseLookback('yesterday')).toBeUndefined();
  });

  it('resolves a relative window ending now, labeled and sliding', () => {
    const w = parseWindow({ lookback: '45m' }, NOW);
    expect('error' in w).toBe(false);
    if ('error' in w) return;
    expect(w.toMs).toBe(NOW);
    expect(w.fromMs).toBe(NOW - 45 * 60_000);
    expect(w.label).toBe('last 45 min');
    expect(w.sliding).toBe(true);
  });

  it('refuses reversed, future and over-long windows with a reason', () => {
    expect(parseWindow({ from: '2026-09-04T14:00:00Z', to: '2026-09-04T13:00:00Z' }, NOW)).toEqual({ error: expect.stringContaining('reversed') });
    expect(parseWindow({ from: '2026-09-04T14:00:00Z', to: '2026-09-05T13:00:00Z' }, NOW)).toEqual({ error: expect.stringContaining('future') });
    expect(parseWindow({ lookback: '8d' }, NOW)).toEqual({ error: expect.stringContaining('7-day') });
    expect(parseWindow({ from: '2026-08-01T00:00:00Z', to: '2026-09-04T00:00:00Z' }, NOW)).toEqual({ error: expect.stringContaining('7-day') });
    expect(parseWindow('1h', NOW)).toEqual({ error: expect.any(String) });
  });

  it('resolves an absolute window, not sliding', () => {
    const w = parseWindow({ from: '2026-09-04T14:00:00Z', to: '2026-09-04T14:45:00Z' }, NOW);
    if ('error' in w) throw new Error(w.error);
    expect(w.sliding).toBe(false);
    expect(w.label).toBe('14:00 → 14:45 UTC');
  });

  it('incident window leads the open time by 30 minutes and caps at 7 days', () => {
    const w = incidentWindow('2026-09-04T14:32:00Z', NOW);
    expect(w.fromMs).toBe(Date.parse('2026-09-04T14:02:00Z'));
    expect(w.label).toBe('incident window');
    const old = incidentWindow('2026-08-01T00:00:00Z', NOW);
    expect(NOW - old.fromMs).toBe(MAX_WINDOW_MS);
    expect(old.label).toContain('capped');
    expect(incidentWindow(undefined, NOW).fromMs).toBe(NOW - 3 * 3_600_000);
  });

  it('picks a step that keeps a series to at most 360 points', () => {
    expect(stepForWindow(NOW - 15 * 60_000, NOW)).toBe(10);
    expect(stepForWindow(NOW - 3_600_000, NOW)).toBe(10);
    expect(stepForWindow(NOW - 24 * 3_600_000, NOW)).toBe(300);
    expect(stepForWindow(NOW - MAX_WINDOW_MS, NOW)).toBe(1800);
  });
});
