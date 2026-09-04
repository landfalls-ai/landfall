// Feature 20260812-010632 (US3, T034a) — incident #27's canvas badged a
// rendered widget with no live-refresh subscription "live" for 28+ minutes while
// its data sat frozen. Feature 20260904-130050 (FR-014) makes the badge read the
// REFRESH STATE alone: exactly one of building / live / stale / snapshot / failed
// / no data, and `live` only when the hook put the widget in the batched cycle.
import { renderToStaticMarkup } from 'react-dom/server';
import { WidgetCard, agoLabel } from './WidgetCard';
import type { WidgetVM } from './types';

const NOW = Date.parse('2026-09-04T15:00:30Z');
const base: WidgetVM = {
  id: 'w-status',
  type: 'logView',
  title: 'Investigation status',
  status: 'rendered',
  data: { lines: [{ message: 'Phase: awaiting approval' }] },
};

describe('WidgetCard — status badge honesty (FR-011 / FR-014)', () => {
  it('a rendered widget with no refresh state is a snapshot, never "live" (incident #27\'s exact shape)', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={{ ...base }} now={NOW} />);
    expect(html).toContain('snapshot');
    expect(html).not.toContain('>live');
  });

  it('a moduleId alone does not make a widget live; the hook must put it in the cycle', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={{ ...base, moduleId: 'mod-123' }} now={NOW} />);
    expect(html).toContain('snapshot');
    expect(html).not.toContain('>live');
  });

  it('claims "live · updated Ns ago" only for refresh === live, with the fetch time', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={{ ...base, moduleId: 'mod-123', refresh: 'live', fetchedAt: '2026-09-04T15:00:18Z' }} now={NOW} />);
    expect(html).toContain('live · updated 12s ago');
  });

  it('a stale widget keeps its last good data and says why', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={{ ...base, moduleId: 'mod-123', refresh: 'stale', error: 'source unavailable' }} now={NOW} />);
    expect(html).toContain('stale · last good · source unavailable');
    expect(html).toContain('Phase: awaiting approval');
  });

  it('building, failed and no-data are distinct states', () => {
    expect(renderToStaticMarkup(<WidgetCard widget={{ ...base, status: 'pending' }} now={NOW} />)).toContain('building…');
    expect(renderToStaticMarkup(<WidgetCard widget={{ ...base, status: 'failed', error: 'boom' }} now={NOW} />)).toContain('>failed<');
    expect(renderToStaticMarkup(<WidgetCard widget={{ ...base, status: 'no-data', data: null, refresh: 'live' }} now={NOW} />)).toContain('no data in this window');
  });

  it('a snapshot names its capture time and a windowed card names its window', () => {
    const html = renderToStaticMarkup(
      <WidgetCard widget={{ ...base, refresh: 'snapshot', capturedAt: '2026-09-04T14:38:00Z', window: { from: 'a', to: 'b', label: 'last 15 min' } }} now={NOW} />,
    );
    expect(html).toContain('snapshot · ');
    expect(html).toContain('last 15 min');
  });

  it('a quarantined widget still shows "flagged wrong" (existing #1033 behavior unmodified)', () => {
    const html = renderToStaticMarkup(
      <WidgetCard widget={{ ...base, sourceSeqs: [8], refresh: 'live' }} quarantinedSeqs={new Set([8])} now={NOW} />,
    );
    expect(html).toContain('flagged wrong');
    expect(html).not.toContain('>live');
  });

  it('offers a refresh action only for query-backed cards with a handler', () => {
    expect(renderToStaticMarkup(<WidgetCard widget={{ ...base, moduleId: 'm' }} onRefresh={() => undefined} now={NOW} />)).toContain('wg-refresh');
    expect(renderToStaticMarkup(<WidgetCard widget={{ ...base }} onRefresh={() => undefined} now={NOW} />)).not.toContain('wg-refresh');
  });

  it('agoLabel formats seconds, minutes, hours', () => {
    expect(agoLabel('2026-09-04T15:00:18Z', NOW)).toBe('12s ago');
    expect(agoLabel('2026-09-04T14:40:30Z', NOW)).toBe('20m ago');
    expect(agoLabel('2026-09-04T12:00:30Z', NOW)).toBe('3h ago');
    expect(agoLabel(undefined, NOW)).toBe('');
  });
});
