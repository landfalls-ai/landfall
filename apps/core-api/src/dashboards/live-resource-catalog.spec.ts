// live-resource-catalog.spec.ts, 20260906-204144-data-source-sdk (T043): the demo catalog's
// resolved resources carry the `SourceKind` vocabulary (`metrics` / `logs`) for provenance;
// the proxy no longer keys any payload rewrite off the kind.
import { stepSecondsFor } from '@landfall/signals';
import { buildLiveResourceResolver, DEMO_REGIONS } from './live-resource-catalog';

describe('buildLiveResourceResolver (20260906-204144-data-source-sdk, T043)', () => {
  const now = () => Date.parse('2026-01-01T01:00:00.000Z');
  const resolve = buildLiveResourceResolver(now);

  it('maps a metric resource, the per-region split and a log resource with SourceKind kinds', () => {
    const metric = resolve({ source: 'cloudwatch', operation: 'x', params: { resource: 'cloudfront/5xxErrorRate' } });
    expect(metric).toMatchObject({ kind: 'metrics', operation: 'getMetricStatistics', params: { Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate' } });
    const split = resolve({ source: 'cloudwatch', operation: 'x', params: { resource: 'cloudfront/5xxErrorRateByRegion' } });
    expect(split).toMatchObject({ kind: 'metrics', operation: 'getMetricData' });
    expect((split?.params['MetricDataQueries'] as unknown[]).length).toBe(DEMO_REGIONS.length);
    const log = resolve({ source: 'cloudwatch', operation: 'x', params: { resource: 'deploy/changes' } });
    expect(log).toMatchObject({ kind: 'logs', operation: 'filterLogEvents', params: { logGroupName: '/landfall/deployments/web-edge' } });
  });

  it('honors the host window and answers null for an unknown resource', () => {
    const window = { fromMs: Date.parse('2026-01-01T00:00:00.000Z'), toMs: Date.parse('2026-01-01T00:30:00.000Z') };
    const metric = resolve({ source: 'cloudwatch', operation: 'x', params: { resource: 'origin/p99' }, window });
    expect(metric?.params['StartTime']).toEqual(new Date(window.fromMs));
    expect(metric?.params['EndTime']).toEqual(new Date(window.toMs));
    expect(resolve({ source: 'cloudwatch', operation: 'x', params: { resource: 'nope' } })).toBeNull();
  });
});

// specs/20260921-102919-widget-brush-zoom (T009, research R9): the mapped route derives
// `Period` from the requested span (floored at CloudWatch's 60s) instead of a fixed 60.
describe('buildLiveResourceResolver — Period follows the window (20260921-102919, R9)', () => {
  const now = () => Date.parse('2026-01-01T12:00:00.000Z');
  const resolve = buildLiveResourceResolver(now);
  const windowOf = (spanMs: number) => ({ fromMs: now() - spanMs, toMs: now() });
  const periodsFor = (window: { fromMs: number; toMs: number }) => {
    const metric = resolve({ source: 'cloudwatch', operation: 'x', params: { resource: 'cloudfront/5xxErrorRate' }, window });
    const split = resolve({ source: 'cloudwatch', operation: 'x', params: { resource: 'cloudfront/5xxErrorRateByRegion' }, window });
    const stats = (split?.params['MetricDataQueries'] as Array<{ MetricStat: { Period: number } }>).map((q) => q.MetricStat.Period);
    return { statistics: metric?.params['Period'], split: stats };
  };

  it('a 3h window keeps Period 60 at both sites', () => {
    const p = periodsFor(windowOf(3 * 60 * 60_000));
    expect(p.statistics).toBe(60);
    expect(p.split).toEqual(DEMO_REGIONS.map(() => 60));
  });

  it('a 17-minute zoom stays on the CloudWatch 60s floor (never finer)', () => {
    const p = periodsFor(windowOf(17 * 60_000));
    expect(p.statistics).toBe(60);
    expect(p.split).toEqual(DEMO_REGIONS.map(() => 60));
  });

  it('a 7-day window widens the period to what stepSecondsFor yields', () => {
    const window = windowOf(7 * 24 * 60 * 60_000);
    const expected = stepSecondsFor(window, 60);
    expect(expected).toBeGreaterThan(60);
    const p = periodsFor(window);
    expect(p.statistics).toBe(expected);
    expect(p.split).toEqual(DEMO_REGIONS.map(() => expected));
  });
});
