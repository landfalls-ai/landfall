// TimeSeriesChart — feature 20260921-102919 (T012). String-rendered (no jsdom):
// what the chart DECLARES about brushing and hidden series, and that hiding a
// series never recolours the others (colours are by original index).
import { renderToStaticMarkup } from 'react-dom/server';
import { TimeSeriesChart, visibleSeries } from './TimeSeriesChart';
import { seriesColor } from './palette';
import type { ChartSeries } from '@landfall/widget-catalog';

const T0 = Date.parse('2026-09-21T06:00:00Z');
const pts = (base: number): ChartSeries['points'] => Array.from({ length: 6 }, (_, i) => ({ t: new Date(T0 + i * 600_000).toISOString(), v: base + i }));
const series: ChartSeries[] = [
  { label: 'a', points: pts(1) },
  { label: 'b', points: pts(10) },
  { label: 'c', points: pts(100) },
];
const indexSeries: ChartSeries[] = [{ label: 'idx', points: [{ t: '0', v: 1 }, { t: '1', v: 2 }] }];

describe('TimeSeriesChart brush declaration', () => {
  it('is brushable only with a time axis AND an onBrush handler', () => {
    const withHandler = renderToStaticMarkup(<TimeSeriesChart series={series} onBrush={() => undefined} />);
    expect(withHandler).toContain('data-brushable="true"');
    expect(withHandler).toContain('role="group"');
    expect(withHandler).toContain('tabindex="0"');
    expect(withHandler).toContain('Shift+Arrow');
    const noHandler = renderToStaticMarkup(<TimeSeriesChart series={series} />);
    expect(noHandler).toContain('data-brushable="false"');
    expect(noHandler).toContain('role="img"');
    expect(noHandler).not.toContain('tabindex');
    const index = renderToStaticMarkup(<TimeSeriesChart series={indexSeries} onBrush={() => undefined} />);
    expect(index).not.toContain('data-brushable');
    expect(index).toContain('index axis');
  });

  it('renders no selection or keyboard crosshair at rest', () => {
    const html = renderToStaticMarkup(<TimeSeriesChart series={series} onBrush={() => undefined} />);
    expect(html).not.toContain('wg-brush');
    expect(html).not.toContain('wg-crosshair');
  });
});

describe('hidden series keep colours by original index', () => {
  it('visibleSeries pairs each series with its original index before filtering', () => {
    const vis = visibleSeries(series, new Set(['a']));
    expect(vis.map((d) => d.idx)).toEqual([1, 2]);
    expect(vis.map((d) => d.s.label)).toEqual(['b', 'c']);
  });

  it('hiding "a" removes its path and leaves "b" with the same stroke as before', () => {
    const all = renderToStaticMarkup(<TimeSeriesChart series={series} />);
    const hidden = renderToStaticMarkup(<TimeSeriesChart series={series} hiddenSeries={new Set(['a'])} />);
    expect(all).toContain('data-series="a"');
    expect(hidden).not.toContain('data-series="a"');
    const strokeOf = (html: string, label: string): string | undefined => html.match(new RegExp(`stroke="([^"]+)"[^>]*data-series="${label}"`))?.[1];
    expect(strokeOf(hidden, 'b')).toBe(strokeOf(all, 'b'));
    expect(strokeOf(all, 'b')).toBe(seriesColor(1));
  });

  it('every series hidden says so instead of drawing an empty axis', () => {
    const html = renderToStaticMarkup(<TimeSeriesChart series={series} hiddenSeries={new Set(['a', 'b', 'c'])} />);
    expect(html).toContain('Every series is hidden.');
  });

  it('a mirrored hover inside the axis draws the shared crosshair; outside it draws nothing', () => {
    const inside = renderToStaticMarkup(<TimeSeriesChart series={series} sharedHoverMs={T0 + 1_200_000} />);
    expect(inside).toContain('wg-crosshair--shared');
    const outside = renderToStaticMarkup(<TimeSeriesChart series={series} sharedHoverMs={T0 - 3_600_000} />);
    expect(outside).not.toContain('wg-crosshair');
  });
});
