// WidgetInfoBody — feature 20260921-092354 (US2, T022). String-rendered (no
// jsdom): the sections that appear, the sections that do not, and the words
// each carries. Interactions (copy, download, jump) are wired to handlers whose
// presence is asserted; the browser side is covered by the Playwright walk.
import { renderToStaticMarkup } from 'react-dom/server';
import { WidgetInfoBody } from './WidgetInfoPanel';
import type { WidgetVM } from './types';
import type { WidgetDetail } from '../api/warroom';

const NOW = Date.parse('2026-09-21T09:05:00Z');

const chart: WidgetVM = {
  id: 'w-5xx',
  type: 'chart',
  title: '5xx rate · eu-west-1',
  status: 'rendered',
  moduleId: 'mod_9f2',
  refresh: 'live',
  fetchedAt: '2026-09-21T09:04:48Z',
  resource: 'arn:aws:cloudfront::1:distribution/E1',
  provenance: { source: 'cloudwatch', operation: 'getMetricData' },
  window: { from: '2026-09-21T06:00:00Z', to: '2026-09-21T09:00:00Z', label: 'last 3h' },
  data: { series: [{ label: 'eu-west-1', points: [{ t: '2026-09-21T08:00:00Z', v: 1.2 }, { t: '2026-09-21T08:30:00Z', v: 4.5 }] }] },
  lastRender: {
    fetchedAt: '2026-09-21T09:04:48Z',
    window: { from: '2026-09-21T06:00:00Z', to: '2026-09-21T09:00:00Z' },
    provenance: { moduleId: 'mod_9f2', hash: 'h', pluginCalls: [{ source: 'cloudwatch', operation: 'getMetricData', fetchedAt: '2026-09-21T09:04:48Z', partial: true }] },
  },
};

const detail: WidgetDetail = {
  widgetId: 'w-5xx',
  type: 'chart',
  title: '5xx rate · eu-west-1',
  rationale: 'The alert names CloudFront 5xx in eu-west-1.',
  query: { source: 'cloudwatch', operation: 'getMetricData', resource: 'arn:aws:cloudfront::1:distribution/E1', params: { metricName: '5xxErrorRate' }, account: '123', window: { lookback: '3h' }, groupBy: 'Region' },
  moduleId: 'mod_9f2',
  sha256: '3b1c',
  executor: { kind: 'sandbox-worker' },
  seqs: { requested: 41, validated: 44, executed: 46 },
  firstRender: { status: 'rendered', fetchedAt: '2026-09-21T09:01:15Z' },
};

const edge: WidgetVM = {
  id: 'edge-widget-12',
  type: 'stat',
  title: 'Pods restarting',
  status: 'rendered',
  refresh: 'snapshot',
  capturedAt: '2026-09-21T09:00:00Z',
  resource: 'shared by Dana (Claude Code)',
  attribution: { displayName: 'Dana', edgeAgentLabel: 'Claude Code', kind: 'member' },
  sourceSeq: 12,
  data: { value: 3, unit: 'pods' },
  versions: [{ id: 'edge-widget-9', type: 'stat', title: 'Pods restarting', status: 'rendered', data: { value: 2 }, sourceSeq: 9, attribution: { displayName: 'Dana' } }],
};

const sections = (html: string): string[] => [...html.matchAll(/data-info-section="([^"]+)"/g)].map((m) => m[1]);

describe('WidgetInfoBody (US2)', () => {
  it('an agent widget with its detail shows every section', () => {
    const html = renderToStaticMarkup(<WidgetInfoBody widget={chart} detail={detail} detailState="ok" now={NOW} />);
    expect(sections(html)).toEqual(['what', 'resource', 'query', 'trust', 'data', 'build']);
    expect(html).toContain('The alert names CloudFront 5xx');
    expect(html).toContain('getMetricData');
    expect(html).toContain('5xxErrorRate');
    expect(html).toContain('Group by');
    expect(html).toContain('Copy as JSON');
    expect(html).toContain('live · updated 12s ago');
    expect(html).toContain('sliding');
    expect(html).toContain('Beacon (the investigating agent)');
    expect(html).toContain('Download CSV');
    expect(html).toContain('sandbox-worker');
    expect(html).toContain('⚠ partial');
    expect(html).toContain('2 rows');
  });

  it('an edge widget shows attribution, capture time, data and versions but no query or build', () => {
    const html = renderToStaticMarkup(<WidgetInfoBody widget={edge} detailState="n/a" now={NOW} />);
    expect(sections(html)).toEqual(['what', 'trust', 'data', 'versions']);
    expect(html).toContain('Dana');
    expect(html).toContain('Captured');
    expect(html).toContain('Versions (1 previous)');
    expect(html).not.toContain('Build details');
  });

  it('unavailable build details leave every other section in place with an explanatory line', () => {
    const html = renderToStaticMarkup(<WidgetInfoBody widget={chart} detailState="unavailable" now={NOW} />);
    expect(sections(html)).toEqual(['what', 'resource', 'query', 'trust', 'data', 'build']);
    expect((html.match(/Build details are not available for this widget\./g) ?? []).length).toBe(2);
    expect(html).toContain('Download CSV');
  });

  it('a dependency seq is a jump button unless quarantined, in which case it is struck text', () => {
    const w: WidgetVM = { ...chart, sourceSeqs: [8, 9] };
    const html = renderToStaticMarkup(<WidgetInfoBody widget={w} detail={detail} detailState="ok" quarantinedSeqs={new Set([9])} now={NOW} />);
    expect(html).toContain('<button type="button" class="wg-info-seq"');
    expect(html).toContain('timeline #8');
    expect(html).toContain('timeline #9 (quarantined)');
    expect(html).toContain('flagged wrong');
  });

  it('shows the entity as a chip when one was derived (feature 20260921-112107)', () => {
    const withEntity = { ...chart, entity: { kind: 'cloudfront_distribution', id: 'E123ABC' } };
    const html = renderToStaticMarkup(<WidgetInfoBody widget={withEntity} detail={detail} detailState="ok" slug="acme" now={NOW} />);
    expect(html).toContain('data-entity-key="cloudfront_distribution:E123ABC"');
    expect(html).toContain('distribution');
    expect(html).not.toContain('No single entity for this read');
  });

  it('says so when no single entity could be derived', () => {
    const html = renderToStaticMarkup(<WidgetInfoBody widget={chart} detail={detail} detailState="ok" slug="acme" now={NOW} />);
    expect(html).toContain('No single entity for this read');
    expect(html).not.toContain('data-entity-key');
  });

  it('caps the visible table at 500 rows and says so', () => {
    const many: WidgetVM = { ...chart, data: { series: [{ label: 'a', points: Array.from({ length: 700 }, (_, i) => ({ t: new Date(i * 60000).toISOString(), v: i })) }] } };
    const html = renderToStaticMarkup(<WidgetInfoBody widget={many} detail={detail} detailState="ok" now={NOW} />);
    expect(html).toContain('showing 500 of 700 rows');
    expect(html).toContain('Show all');
    expect((html.match(/<tr>/g) ?? []).length).toBe(501);
  });
});
