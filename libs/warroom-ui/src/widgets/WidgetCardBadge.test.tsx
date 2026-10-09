// Feature 20260812-010632 (US3, T034a) — incident #27's canvas badged a
// rendered widget with no live-refresh subscription "live" for 28+ minutes while
// its data sat frozen. Feature 20260904-130050 (FR-014) makes the badge read the
// REFRESH STATE alone: exactly one of building / live / stale / snapshot / failed
// / no data, and `live` only when the hook put the widget in the batched cycle.
//
// Feature 20260921-092354: the badge became a status DOT whose aria-label and
// title carry the same words (`widgets/status.ts`), and the window chip, the
// refresh button, the versions disclosure and the provenance line left the
// resting face. The honesty cases below read the dot's label; the face cases
// pin what is and is not on the card.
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

/** The dot's accessible name (the words the old badge printed). */
function dotLabel(html: string): string {
  const m = html.match(/class="wg-dot"[^>]*aria-label="([^"]*)"/);
  return m ? m[1] : '';
}

describe('WidgetCard — status honesty (FR-011 / FR-014), now on the dot', () => {
  it('a rendered widget with no refresh state is a snapshot, never "live" (incident #27\'s exact shape)', () => {
    const label = dotLabel(renderToStaticMarkup(<WidgetCard widget={{ ...base }} now={NOW} />));
    expect(label).toMatch(/^snapshot/);
    expect(label).not.toMatch(/^live/);
  });

  it('a moduleId alone does not make a widget live; the hook must put it in the cycle', () => {
    const label = dotLabel(renderToStaticMarkup(<WidgetCard widget={{ ...base, moduleId: 'mod-123' }} now={NOW} />));
    expect(label).toMatch(/^snapshot/);
  });

  it('claims "live · updated Ns ago" only for refresh === live, with the fetch time', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={{ ...base, moduleId: 'mod-123', refresh: 'live', fetchedAt: '2026-09-04T15:00:18Z' }} now={NOW} />);
    expect(dotLabel(html)).toBe('live · updated 12s ago');
    expect(html).toContain('data-state="live"');
  });

  it('a stale widget keeps its last good data and says why', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={{ ...base, moduleId: 'mod-123', refresh: 'stale', error: 'source unavailable' }} now={NOW} />);
    expect(dotLabel(html)).toBe('stale · last good · source unavailable');
    expect(html).toContain('Phase: awaiting approval');
  });

  it('building, failed and no-data are distinct states', () => {
    expect(dotLabel(renderToStaticMarkup(<WidgetCard widget={{ ...base, status: 'pending' }} now={NOW} />))).toBe('building…');
    expect(dotLabel(renderToStaticMarkup(<WidgetCard widget={{ ...base, status: 'failed', error: 'boom' }} now={NOW} />))).toBe('failed');
    expect(dotLabel(renderToStaticMarkup(<WidgetCard widget={{ ...base, status: 'no-data', data: null, refresh: 'live' }} now={NOW} />))).toBe('no data in this window');
  });

  it('a snapshot names its capture time in the label; the window chip is no longer on the face', () => {
    const html = renderToStaticMarkup(
      <WidgetCard widget={{ ...base, refresh: 'snapshot', capturedAt: '2026-09-04T14:38:00Z', window: { from: 'a', to: 'b', label: 'last 15 min' } }} now={NOW} />,
    );
    expect(dotLabel(html)).toMatch(/^snapshot · /);
    expect(html).not.toContain('last 15 min');
    expect(html).not.toContain('wg-window');
  });

  it('a quarantined widget still says "flagged wrong" (existing #1033 behavior unmodified)', () => {
    const html = renderToStaticMarkup(
      <WidgetCard widget={{ ...base, sourceSeqs: [8], refresh: 'live' }} quarantinedSeqs={new Set([8])} now={NOW} />,
    );
    expect(dotLabel(html)).toMatch(/^flagged wrong/);
    expect(html).toContain('data-state="flagged"');
  });

  it('agoLabel formats seconds, minutes, hours', () => {
    expect(agoLabel('2026-09-04T15:00:18Z', NOW)).toBe('12s ago');
    expect(agoLabel('2026-09-04T14:40:30Z', NOW)).toBe('20m ago');
    expect(agoLabel('2026-09-04T12:00:30Z', NOW)).toBe('3h ago');
    expect(agoLabel(undefined, NOW)).toBe('');
  });
});

describe('WidgetCard — the quiet face (feature 20260921-092354, FR-001/FR-002/FR-004)', () => {
  const full: WidgetVM = {
    ...base,
    moduleId: 'mod-123',
    refresh: 'live',
    fetchedAt: '2026-09-04T15:00:18Z',
    resource: 'arn:aws:logs:eu-west-1:1:log-group:/app',
    provenance: { source: 'cloudwatch' },
    pinned: true,
    window: { from: 'a', to: 'b', label: 'last 15 min' },
    versions: [{ ...base, id: 'v1', sourceSeq: 3 }],
  };

  it('the head holds the title, one dot and the menu slot, nothing else', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={full} now={NOW} menu={<button type="button" className="wg-menu">⋯</button>} />);
    const head = html.slice(html.indexOf('class="wg-head"'), html.indexOf('class="wg-body"'));
    expect(head).toContain('wg-title');
    expect((head.match(/class="wg-dot"/g) ?? []).length).toBe(1);
    expect(head).toContain('class="wg-menu"');
    expect(head).not.toContain('wg-refresh');
    expect(head).not.toContain('wg-window');
    expect(head).not.toContain('wg-pinned');
    expect(head).not.toContain('ds-sourcebadge');
    expect(head).not.toContain('wg-status');
  });

  it('versions and provenance are not on the face', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={full} now={NOW} />);
    expect(html).not.toContain('previous version');
    expect(html).not.toContain('wg-versions');
    expect(html).not.toContain('wg-provenance');
    expect(html).not.toContain('executed · from');
  });

  it('the drag handle carries the hover-reveal class and stays keyboard-reachable', () => {
    const html = renderToStaticMarkup(
      <WidgetCard widget={full} now={NOW} chrome={{ handle: { className: 'wg-drag', 'aria-label': 'Drag to reorder' } }} />,
    );
    expect(html).toContain('class="wg-handle wg-drag"');
    expect(html).toContain('aria-label="Drag to reorder"');
    expect(html).not.toContain('tabindex="-1"');
  });

  it('a card with its menu open is raised above its siblings', () => {
    expect(renderToStaticMarkup(<WidgetCard widget={full} now={NOW} menuOpen />)).toContain('wg-card--menu-open');
  });

  it('shows no range chip or back control unless zoomed', () => {
    expect(renderToStaticMarkup(<WidgetCard widget={full} now={NOW} />)).not.toContain('wg-range');
  });
});

describe('WidgetCard — zoomed (feature 20260921-102919)', () => {
  const zoomed: WidgetVM = { ...base, moduleId: 'm', refresh: 'live', fetchedAt: '2026-09-04T15:00:18Z', override: { from: '2026-09-04T14:02:00Z', to: '2026-09-04T14:19:00Z' } };
  it('shows the range chip, the back control and a zoomed dot', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={zoomed} now={NOW} onZoomOut={() => undefined} />);
    expect(html).toContain('class="wg-range"');
    expect(html).toContain('aria-label="Zoom out"');
    expect(html).toContain('wg-card--zoomed');
    expect(html).toMatch(/aria-label="zoomed · /);
  });
  it('omits the back control when nothing can zoom out', () => {
    expect(renderToStaticMarkup(<WidgetCard widget={zoomed} now={NOW} />)).not.toContain('wg-range-back');
  });
});
