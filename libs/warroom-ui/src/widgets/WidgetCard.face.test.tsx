// WidgetCard — what is on the card's face after specs/20261018-ui-overhaul (T040, FR-017).
// String-rendered (no jsdom), like the rest of this library.
//
//  - the flex basis is a CSS variable (`--wg-flex`), never an inline `flex`, so the wall's
//    container queries can size the card;
//  - a flagged or stale card wears a visible tag, not only the dot's tooltip;
//  - an unreadable source reads "Source not read", the reason and ONE button, "Try again"
//    (asking Beacon is in the card's menu); an out-of-scope reason is a quiet row;
//  - a log view sets sentences in the UI font and data in monospace, and reports whether it scrolls.
import { renderToStaticMarkup } from 'react-dom/server';
import { WidgetCard } from './WidgetCard';
import { isOutOfScopeReason, statusOf, tagFor } from './status';
import { scrollFadeState } from './useScrollFade';
import type { WidgetVM } from './types';

const NOW = Date.parse('2026-09-04T15:00:30Z');
const base: WidgetVM = { id: 'w-1', type: 'stat', title: 'Error rate', status: 'rendered', data: { value: 4, unit: '%' } };

describe('WidgetCard: the flex basis is a variable', () => {
  it('writes --wg-flex and no inline flex', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={base} now={NOW} />);
    expect(html).toContain('--wg-flex:1 1 230px');
    expect(html).not.toMatch(/style="[^"]*(^|;|\s)flex:/);
  });

  it('a chart takes the wide basis', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={{ ...base, type: 'chart', data: { series: [] } }} now={NOW} />);
    expect(html).toContain('--wg-flex:2.4 1 460px');
  });
});

describe('WidgetCard: flagged and stale say so on the face (FR-017)', () => {
  it('a flagged widget wears a "Flagged wrong" tag with the full sentence on hover', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={{ ...base, sourceSeqs: [8], refresh: 'live' }} quarantinedSeqs={new Set([8])} now={NOW} />);
    expect(html).toContain('data-testid="widget-tag"');
    expect(html).toContain('>Flagged wrong<');
    expect(html).toContain('wg-tag--danger');
    expect(html).toContain('title="flagged wrong · content may be out of date"');
    expect(html).toContain('wg-card--flagged');
  });

  it('a stale widget wears a "Stale" tag and keeps its data', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={{ ...base, moduleId: 'm', refresh: 'stale', error: 'source unavailable' }} now={NOW} />);
    expect(html).toContain('>Stale<');
    expect(html).toContain('wg-tag--warning');
    expect(html).toContain('title="stale · last good · source unavailable"');
    expect(html).toContain('>4<');
  });

  it('live, snapshot and no-data stay dot-only', () => {
    for (const w of [{ ...base, moduleId: 'm', refresh: 'live' as const, fetchedAt: '2026-09-04T15:00:18Z' }, base, { ...base, status: 'no-data' as const, data: null }]) {
      const html = renderToStaticMarkup(<WidgetCard widget={w} now={NOW} />);
      expect(html).not.toContain('data-testid="widget-tag"');
    }
  });

  it('tagFor reads the status state only', () => {
    expect(tagFor(statusOf({ ...base, sourceSeqs: [1] }, true, NOW))).toMatchObject({ label: 'Flagged wrong', tone: 'danger' });
    expect(tagFor(statusOf({ ...base, refresh: 'stale' }, false, NOW))).toMatchObject({ label: 'Stale', tone: 'warning' });
    expect(tagFor(statusOf(base, false, NOW))).toBeNull();
  });
});

describe('WidgetCard: an unreadable source (T040)', () => {
  const failed: WidgetVM = { ...base, status: 'failed', data: null, error: 'AccessDenied: sts:AssumeRole' };

  it('says "Source not read", the reason and one "Try again" button', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={failed} now={NOW} onRefreshWidget={() => undefined} onAskBeacon={() => undefined} />);
    expect(html).toContain('Source not read');
    expect(html).toContain('AccessDenied: sts:AssumeRole');
    expect((html.match(/class="wg-empty-action"/g) ?? []).length).toBe(1);
    expect(html).toContain('>Try again<');
    // Asking Beacon is in the card's menu (WidgetMenu), not a second button here.
    expect(html).not.toContain('Ask Beacon why');
    // ...and the distinction from "no activity" is an info tip, so it does not print twice.
    expect(html).toContain('aria-label="About an unread source"');
    expect(html).not.toContain('That is not the same as no activity.');
    expect(html).not.toContain('..');
  });

  it('a refused source in an otherwise empty card reads the same way', () => {
    const w = { ...base, status: 'no-data' as const, data: null, error: 'timed out', lastRender: { provenance: { pluginCalls: [{ source: 'aws', operation: 'x', fetchedAt: '', partial: true }] } } } as unknown as WidgetVM;
    const html = renderToStaticMarkup(<WidgetCard widget={w} now={NOW} onRefreshWidget={() => undefined} />);
    expect(html).toContain('Source not read');
    expect(html).toContain('timed out');
    expect(html).toContain('>Try again<');
  });

  it('no retry button where the host wired none', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={failed} now={NOW} />);
    expect(html).toContain('Source not read');
    expect(html).not.toContain('wg-empty-action');
  });

  it('an out-of-scope reason is a quiet row, with no retry', () => {
    const w = { ...failed, error: 'this cluster is not part of this investigation. A person in the room can add it.' };
    const html = renderToStaticMarkup(<WidgetCard widget={w} now={NOW} onRefreshWidget={() => undefined} />);
    expect(html).toContain('Not in scope for this investigation. A person in the room can add it.');
    expect(html).not.toContain('Source not read');
    expect(html).not.toContain('wg-empty-action');
  });

  it('isOutOfScopeReason matches the platform\'s own words and nothing broader', () => {
    expect(isOutOfScopeReason('this database is not part of this investigation')).toBe(true);
    expect(isOutOfScopeReason('outside-room-scope')).toBe(true);
    expect(isOutOfScopeReason('cluster-not-involved')).toBe(true);
    expect(isOutOfScopeReason('AccessDenied')).toBe(false);
    expect(isOutOfScopeReason(undefined)).toBe(false);
  });

  it('an EMPTY window still offers widen and ask, as before', () => {
    const html = renderToStaticMarkup(
      <WidgetCard widget={{ ...base, status: 'no-data', data: null }} now={NOW} onWidenToIncident={() => undefined} wideningWidens onAskBeacon={() => undefined} onRefreshWidget={() => undefined} />,
    );
    expect(html).toContain('No data in this window');
    expect(html).toContain('Widen to the incident window');
    expect(html).toContain('Ask Beacon why');
  });
});

describe('WidgetCard: a log view', () => {
  const log: WidgetVM = {
    id: 'w-status',
    type: 'logView',
    title: 'Remediation',
    status: 'rendered',
    data: {
      lines: [
        { message: 'Root cause: not yet determined' },
        { message: 'GET /pay 502', t: '2026-09-04T14:58:01Z', level: 'error' },
      ],
    },
  };

  it('sets a sentence in the UI font class and a timestamped line as data', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={log} now={NOW} />);
    expect(html).toMatch(/class="wg-log-line wg-log-line--prose"[^>]*><span class="wg-log-msg">Root cause: not yet determined/);
    expect(html).toMatch(/class="wg-log-line"[^>]*>.*GET \/pay 502/);
  });

  it('reports that it does not scroll in a string render, so nothing fades', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={log} now={NOW} />);
    expect(html).toContain('data-scrollable="false"');
    expect(html).toContain('data-at-end="true"');
  });

  it('scrollFadeState: scrollable only when taller than the box, at the end within two pixels', () => {
    expect(scrollFadeState(200, 200, 0)).toEqual({ scrollable: false, atEnd: true });
    expect(scrollFadeState(400, 320, 0)).toEqual({ scrollable: true, atEnd: false });
    expect(scrollFadeState(400, 320, 79)).toEqual({ scrollable: true, atEnd: true });
    expect(scrollFadeState(400, 320, 40)).toEqual({ scrollable: true, atEnd: false });
  });
});
