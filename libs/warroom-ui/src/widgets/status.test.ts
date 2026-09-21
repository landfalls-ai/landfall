import { clockOf, statusOf } from './status';
import { rangeChipLabel } from './viz/brush';
import type { WidgetVM } from './types';

const base: WidgetVM = { id: 'w1', type: 'stat', title: 'Errors', status: 'rendered', data: { value: 1 } };
const NOW = Date.parse('2026-09-21T10:00:12Z');

describe('statusOf (widget menu + info view, R3)', () => {
  it('live: success tone, pulse, "updated Ns ago"', () => {
    const s = statusOf({ ...base, refresh: 'live', fetchedAt: '2026-09-21T10:00:00Z' }, false, NOW);
    expect(s).toEqual({ state: 'live', label: 'live · updated 12s ago', tone: 'success', pulse: true });
  });
  it('live without a fetch time is just "live"', () => {
    expect(statusOf({ ...base, refresh: 'live' }, false, NOW).label).toBe('live');
  });
  it('snapshot: neutral, clock of the capture time', () => {
    const iso = '2026-09-21T10:00:00Z';
    const s = statusOf({ ...base, capturedAt: iso }, false, NOW);
    expect(s.state).toBe('snapshot');
    expect(s.tone).toBe('neutral');
    expect(s.pulse).toBe(false);
    expect(s.label).toBe(`snapshot · ${clockOf(iso)}`);
    expect(statusOf(base, false, NOW).label).toBe('snapshot');
  });
  it('stale: warning, carries the last error', () => {
    expect(statusOf({ ...base, refresh: 'stale', error: 'timeout' }, false, NOW)).toEqual({
      state: 'stale',
      label: 'stale · last good · timeout',
      tone: 'warning',
      pulse: false,
    });
    expect(statusOf({ ...base, stale: true }, false, NOW).label).toBe('stale · last good');
  });
  it('building: neutral with pulse, for pending status or a building refresh', () => {
    expect(statusOf({ ...base, status: 'pending', data: null }, false, NOW)).toEqual({ state: 'building', label: 'building…', tone: 'neutral', pulse: true });
    expect(statusOf({ ...base, refresh: 'building' }, false, NOW).state).toBe('building');
  });
  it('failed: danger', () => {
    expect(statusOf({ ...base, status: 'failed', error: 'boom' }, false, NOW)).toEqual({ state: 'failed', label: 'failed', tone: 'danger', pulse: false });
  });
  it('no-data: neutral', () => {
    expect(statusOf({ ...base, status: 'no-data', data: null }, false, NOW)).toEqual({
      state: 'no-data',
      label: 'no data in this window',
      tone: 'neutral',
      pulse: false,
    });
  });
  it('flagged: quarantine wins over live (quarantine-first rule)', () => {
    const s = statusOf({ ...base, refresh: 'live', fetchedAt: '2026-09-21T10:00:00Z' }, true, NOW);
    expect(s).toEqual({ state: 'flagged', label: 'flagged wrong · content may be out of date', tone: 'danger', pulse: false });
  });
  it('quarantine only applies to a rendered widget', () => {
    expect(statusOf({ ...base, status: 'failed' }, true, NOW).state).toBe('failed');
    expect(statusOf({ ...base, status: 'pending', data: null }, true, NOW).state).toBe('building');
  });
  describe('zoomed (brush zoom, R5)', () => {
    const override = { from: '2026-09-21T09:40:00Z', to: '2026-09-21T09:55:00Z' };
    it('a live widget under an override is zoomed: accent, no pulse, local range then updated', () => {
      const s = statusOf({ ...base, refresh: 'live', fetchedAt: '2026-09-21T10:00:00Z', override }, false, NOW);
      expect(s).toEqual({ state: 'zoomed', label: `zoomed · ${rangeChipLabel(override.from, override.to, NOW)} · updated 12s ago`, tone: 'accent', pulse: false });
      expect(s.label).toMatch(/^zoomed · \d\d:\d\d → \d\d:\d\d · updated 12s ago$/);
    });
    it('without a fetch time the label is just the range', () => {
      expect(statusOf({ ...base, override }, false, NOW).label).toBe(`zoomed · ${rangeChipLabel(override.from, override.to, NOW)}`);
    });
    it('a stale refresh keeps stale', () => {
      expect(statusOf({ ...base, refresh: 'stale', override }, false, NOW).state).toBe('stale');
      expect(statusOf({ ...base, stale: true, override }, false, NOW).state).toBe('stale');
    });
    it('no data keeps no-data', () => {
      expect(statusOf({ ...base, status: 'no-data', data: null, override }, false, NOW).state).toBe('no-data');
    });
    it('flagged, building and failed keep precedence', () => {
      expect(statusOf({ ...base, override }, true, NOW).state).toBe('flagged');
      expect(statusOf({ ...base, refresh: 'building', override }, false, NOW).state).toBe('building');
      expect(statusOf({ ...base, status: 'failed', override }, false, NOW).state).toBe('failed');
    });
  });
  it('every label starts with its state word', () => {
    const cases: Array<[WidgetVM, boolean]> = [
      [{ ...base, refresh: 'live' }, false],
      [{ ...base, refresh: 'live', override: { from: '2026-09-21T09:40:00Z', to: '2026-09-21T09:55:00Z' } }, false],
      [base, false],
      [{ ...base, stale: true }, false],
      [{ ...base, status: 'pending', data: null }, false],
      [{ ...base, status: 'failed' }, false],
      [{ ...base, status: 'no-data', data: null }, false],
      [base, true],
    ];
    const words: Record<string, string> = { 'no-data': 'no data', flagged: 'flagged wrong' };
    for (const [w, q] of cases) {
      const s = statusOf(w, q, NOW);
      expect(s.label.startsWith(words[s.state] ?? s.state)).toBe(true);
    }
  });
});
