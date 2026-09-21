// ChartBody legend toggle + TimelineBody brush helpers — feature 20260921-102919 (T020, R2).
import { renderToStaticMarkup } from 'react-dom/server';
import { ChartBody, TimelineBody, bandRange, rowTimeMs, toggleSeries } from './bodies';

const data = {
  series: [
    { label: 'a', points: [{ t: '2026-09-21T06:00:00Z', v: 1 }, { t: '2026-09-21T06:10:00Z', v: 2 }] },
    { label: 'b', points: [{ t: '2026-09-21T06:00:00Z', v: 3 }, { t: '2026-09-21T06:10:00Z', v: 4 }] },
  ],
};

describe('toggleSeries (FR-011)', () => {
  const labels = ['a', 'b', 'c'];
  it('click hides, click again shows', () => {
    const h1 = toggleSeries(new Set(), labels, 'a', false);
    expect([...h1]).toEqual(['a']);
    expect([...toggleSeries(h1, labels, 'a', false)]).toEqual([]);
  });
  it('shift-click isolates; a plain click on the sole visible series restores all', () => {
    const only = toggleSeries(new Set(), labels, 'b', true);
    expect([...only].sort()).toEqual(['a', 'c']);
    expect([...toggleSeries(only, labels, 'b', false)]).toEqual([]);
  });
  it('clicking the last visible series restores all rather than hiding everything', () => {
    const twoHidden = new Set(['a', 'b']);
    expect([...toggleSeries(twoHidden, labels, 'c', false)]).toEqual([]);
  });
});

describe('<ChartBody> legend', () => {
  it('renders each legend entry as a pressed toggle button with the series colour', () => {
    const html = renderToStaticMarkup(<ChartBody data={data} />);
    expect((html.match(/class="wg-legend-item"/g) ?? []).length).toBe(2);
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('shift-click');
  });
});

describe('timeline brush helpers (R2)', () => {
  it('rowTimeMs refuses a bare index and unparseable text', () => {
    expect(rowTimeMs('3')).toBeNull();
    expect(rowTimeMs('not a time')).toBeNull();
    expect(rowTimeMs('2026-09-21T06:00:00Z')).toBe(Date.parse('2026-09-21T06:00:00Z'));
  });
  it('bandRange takes [min, max] over the selected rows in either drag direction, skipping timeless rows', () => {
    const times = [100, null, 50, 500, 20];
    expect(bandRange(times, 0, 3)).toEqual({ fromMs: 50, toMs: 500 });
    expect(bandRange(times, 3, 0)).toEqual({ fromMs: 50, toMs: 500 });
    expect(bandRange([null, null], 0, 1)).toBeNull();
  });
  it('the list is the focus target only when brushable (a handler and at least one real time)', () => {
    const events = [{ t: '2026-09-21T06:00:00Z', label: 'deploy' }, { t: '4', label: 'index row' }];
    const brushable = renderToStaticMarkup(<TimelineBody data={{ events }} onBrush={() => undefined} />);
    expect(brushable).toContain('data-brushable="true"');
    expect(brushable).toContain('tabindex="0"');
    expect(brushable).toContain(`data-t="${Date.parse('2026-09-21T06:00:00Z')}"`);
    expect(brushable).not.toContain('data-t="4"');
    const inert = renderToStaticMarkup(<TimelineBody data={{ events }} />);
    expect(inert).not.toContain('data-brushable');
  });
});
