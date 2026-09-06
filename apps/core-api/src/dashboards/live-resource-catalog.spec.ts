// live-resource-catalog.spec.ts, 20260906-204144-data-source-sdk (T043): the demo catalog's
// resolved resources carry the `SourceKind` vocabulary (`metrics` / `logs`) for provenance;
// the proxy no longer keys any payload rewrite off the kind.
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
