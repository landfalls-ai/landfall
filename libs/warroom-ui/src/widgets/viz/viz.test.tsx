// Feature 20260904-130050: the renderers, rendered to static markup (no jsdom),
// with the catalog's own examples — the same payloads the docs page shows.
import { renderToStaticMarkup } from 'react-dom/server';
import { WIDGET_CATALOG, type ChartData } from '@landfall/widget-catalog';
import { TimeSeriesChart, isTimeAxis, niceTicks, timeTicks } from './TimeSeriesChart';
import { WorldMap } from './WorldMap';
import { ChartBody, GeoBody, LogViewBody, StatBody, TableBody, TimelineBody } from '../bodies';
import { toneFromLevel, toneFromValue } from './palette';

const chart = WIDGET_CATALOG.chart.example as unknown as ChartData;

describe('TimeSeriesChart', () => {
  it('draws two series in two fixed-order colors, a legend-free plot, ticks, a threshold and a marker', () => {
    const html = renderToStaticMarkup(<TimeSeriesChart series={chart.series} thresholds={chart.thresholds} markers={chart.markers} />);
    expect(html).toContain('stroke="var(--viz-1)"');
    expect(html).toContain('stroke="var(--viz-2)"');
    expect(html).toContain('alert · 5%');
    expect(html).toContain('deploy #4127');
    expect((html.match(/wg-axis-label/g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(html).not.toContain('index axis');
  });

  it('falls back to an index axis when points carry no timestamps', () => {
    const html = renderToStaticMarkup(<TimeSeriesChart series={[{ label: 's', points: [{ t: '0', v: 1 }, { t: '1', v: 2 }, { t: '2', v: 3 }] }]} />);
    expect(html).toContain('index axis');
    expect(isTimeAxis([{ label: 's', points: [{ t: '0', v: 1 }] }])).toBe(false);
  });

  it('produces nice ticks', () => {
    expect(niceTicks(0, 13.4, 3)).toEqual([0, 5, 10]);
    expect(timeTicks(Date.parse('2026-09-04T14:02:00Z'), Date.parse('2026-09-04T14:47:00Z')).length).toBeGreaterThanOrEqual(3);
  });
});

describe('WorldMap', () => {
  it('places named regions, pulses the critical one, and lists an unplaced place', () => {
    const data = { unit: '%', points: [...(WIDGET_CATALOG.geo.example as { points: never[] }).points, { place: 'atlantis', value: 1 }] };
    const html = renderToStaticMarkup(<WorldMap data={data} />);
    expect(html).toContain('data-place="eu-west-1"');
    expect(html).toContain('data-place="us-east-1"');
    expect(html).toContain('wg-geo-pulse');
    expect(html).toContain('eu-west-1 · 12.4% 5xx');
    expect(html).toContain('unplaced');
    expect(html).toContain('fill="var(--viz-critical)"');
    // healthy places are quiet markers, never a saturated green highlight
    expect(html).not.toContain('fill="var(--viz-good)"');
    expect(html).toContain('fill="var(--viz-map-quiet)"');
    expect(html).toContain('data-affected="true"');
    expect((html.match(/<circle/g) ?? []).length).toBeGreaterThan(300); // land dots
  });
});

describe('bodies render the catalog examples', () => {
  it('stat: tone color, delta pill, baseline, sparkline', () => {
    const html = renderToStaticMarkup(<StatBody data={WIDGET_CATALOG.stat.example} />);
    expect(html).toContain('var(--viz-critical)');
    expect(html).toContain('↑ 22×');
    expect(html).toContain('baseline 0.3%');
    expect(html).toContain('wg-spark');
  });
  it('chart: legend for two series', () => {
    const html = renderToStaticMarkup(<ChartBody data={WIDGET_CATALOG.chart.example} />);
    expect(html).toContain('wg-legend');
    expect(html).toContain('eu-west-1');
  });
  it('table: status pill and share bar', () => {
    const html = renderToStaticMarkup(<TableBody data={WIDGET_CATALOG.table.example} />);
    expect(html).toContain('wg-pill--critical');
    expect(html).toContain('wg-share-fill');
    expect(html).toContain('18.2%');
  });
  it('table: reveals all rows instead of silently truncating', () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ a: i }));
    const html = renderToStaticMarkup(<TableBody data={{ columns: [{ key: 'a', label: 'A', type: 'number' }], rows }} />);
    expect(html).toContain('show all 12 rows');
  });
  it('logView: level dot and timestamp', () => {
    const html = renderToStaticMarkup(<LogViewBody data={WIDGET_CATALOG.logView.example} />);
    expect(html).toContain('wg-log-level');
    expect(html).toContain('wg-log-time');
  });
  it('timeline: kind badge and correlated pill', () => {
    const html = renderToStaticMarkup(<TimelineBody data={WIDGET_CATALOG.timeline.example} />);
    expect(html).toContain('DEPLOY');
    expect(html).toContain('correlated · 0.94');
    expect(html).toContain('wg-timeline-row--correlated');
  });
  it('geo: the map', () => {
    expect(renderToStaticMarkup(<GeoBody data={WIDGET_CATALOG.geo.example} />)).toContain('wg-geo-map');
  });
  it('tones from values and levels', () => {
    expect(toneFromValue(502)).toBe('critical');
    expect(toneFromValue('429')).toBe('warning');
    expect(toneFromValue('healthy')).toBe('good');
    expect(toneFromLevel('ERROR')).toBe('critical');
  });
});

describe('TimeSeriesChart guards (senior review of PR #2180)', () => {
  it('renders an empty state instead of NaN coordinates when every series is empty', () => {
    const html = renderToStaticMarkup(<TimeSeriesChart series={[{ label: 'a', points: [] }]} />);
    expect(html).toContain('No points in this window');
    expect(html).not.toContain('NaN');
  });
  it('a degenerate declared y range still draws', () => {
    const html = renderToStaticMarkup(<TimeSeriesChart series={[{ label: 'a', points: [{ t: '2026-09-04T14:00:00Z', v: 5 }, { t: '2026-09-04T14:05:00Z', v: 5 }] }]} yAxis={{ min: 5, max: 5 }} />);
    expect(html).not.toContain('NaN');
    expect(html).toContain('<path');
  });
});

describe('WorldMap peak rings', () => {
  it('draws a dashed ring, not a highlight, for a recovered place with an elevated peak', () => {
    const html = renderToStaticMarkup(<WorldMap data={{ points: [{ place: 'eu-west-1', value: 0.3, tone: 'good', peakTone: 'critical', detail: 'peak 12.40% at 11:24 UTC' }, { place: 'us-east-1', value: 0.3, tone: 'good' }] }} />);
    expect(html).toContain('data-peak-tone="critical"');
    expect(html).not.toContain('data-affected="true"');
    expect(html).toContain('eu-west-1 · peak 12.40% at 11:24 UTC');
  });
});

describe('WorldMap label priority (review of #2181)', () => {
  it('a place that is still down keeps its label over a recovered neighbor', () => {
    const html = renderToStaticMarkup(
      <WorldMap
        data={{
          points: [
            // Frankfurt recovered (quiet tone with a peak) and Ireland still critical: ~23px apart, inside the crowding box
            { place: 'eu-central-1', value: 0.3, tone: 'good', peakTone: 'critical', detail: 'peak 3.20% at 11:22 UTC' },
            { place: 'eu-west-1', value: 12.4, unit: '%', tone: 'critical' },
          ],
        }}
      />,
    );
    expect(html).toContain('eu-west-1 · 12.4%');
    expect(html).not.toContain('eu-central-1 · peak');
  });

  it('an author-requested pulse on a quiet tone is drawn in the tone color', () => {
    const html = renderToStaticMarkup(<WorldMap data={{ points: [{ place: 'us-east-1', value: 1, tone: 'good', pulse: true }] }} />);
    expect(html).toContain('data-affected="true"');
    expect(html).toContain('fill="var(--viz-good)"');
  });
});
