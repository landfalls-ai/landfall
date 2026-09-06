// signals-data-proxy.spec.ts, 20260906-204144-data-source-sdk (T043): the proxy passes a
// provider's answer through RAW. It used to rewrite a `metrics` mapping's CloudWatch
// statistics into `{ Timestamp, Value }` so the host could parse them; that parsing is the
// CloudWatch plugin's `toSeries` now, so the proxy must not touch the payload at all.
import type { PluginRegistry } from '@landfall/signals';
import { SignalsDataProxy, type ResolvedResource } from '../src';

const CTX = { tenantId: 't1', actorId: 'a1' };

function registryAnswering(raw: unknown, seen: Array<{ source: string; operation: string; params: Record<string, unknown> }> = []): PluginRegistry {
  return {
    // eslint-disable-next-line @typescript-eslint/require-await
    invoke: async (source: string, operation: string, params: Record<string, unknown>) => {
      seen.push({ source, operation, params });
      return { source, operation, params, fetchedAt: '2026-01-01T00:00:00.000Z', raw };
    },
  } as unknown as PluginRegistry;
}

describe('SignalsDataProxy (20260906-204144-data-source-sdk, T043)', () => {
  const vendor = { Label: '5xx', Datapoints: [{ Timestamp: '2026-01-01T00:01:00.000Z', Average: 1.9 }, { Timestamp: '2026-01-01T00:00:00.000Z', Average: 0.4 }] };

  it('passes a metrics mapping answer through untouched (no statistic rewrite, no reordering)', async () => {
    const resolver = (): ResolvedResource => ({ kind: 'metrics', operation: 'getMetricStatistics', params: { Namespace: 'AWS/CloudFront' } });
    const proxy = new SignalsDataProxy(registryAnswering(vendor), resolver);
    const res = await proxy.fetch(CTX, { source: 'cloudwatch', operation: 'ignored', params: { resource: 'cloudfront/5xxErrorRate' } });
    expect(res.raw).toBe(vendor);
    expect(res.operation).toBe('getMetricStatistics');
  });

  it('passes a logs mapping and an unmapped read through the same way, with the resource key stripped', async () => {
    const seen: Array<{ source: string; operation: string; params: Record<string, unknown> }> = [];
    const proxy = new SignalsDataProxy(registryAnswering(vendor, seen), () => null);
    const res = await proxy.fetch(CTX, { source: 'fake', operation: 'rangeQuery', params: { resource: 'x', metric: 'fake_latency_ms' } });
    expect(res.raw).toBe(vendor);
    expect(seen[0]).toEqual({ source: 'fake', operation: 'rangeQuery', params: { metric: 'fake_latency_ms' } });
  });
});
