// live-metrics.service.spec.ts, 20260906-204144-data-source-sdk (T047): the live widgets
// keep reading through `invoke()` and shape every answer with the source's own `toSeries`
// (resolved once per call through `SignalsService.pluginFor`); the structural parse is only
// the fallback for a source without an adapter, and an empty answer is honest no-data.
import { CloudWatchPlugin, type SourcePlugin } from '@landfall/signals';
import type { PrismaService } from '@landfall/persistence';
import type { SignalsService } from '../signals/signals.service';
import { LiveMetricsService } from './live-metrics.service';

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  resolveTenantIdBySlug: jest.fn(async (_p: unknown, slug: string) => (slug === 'acme' ? 't1' : undefined)),
}));

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-01-01T00:01:00.000Z';

const cloudwatchLike: SourcePlugin = {
  source: 'cloudwatch',
  operations: () => [],
  invoke: () => Promise.reject(new Error('not used')),
  metrics: { window: { start: 'StartTime', end: 'EndTime', format: 'date' }, list: () => Promise.reject(new Error('x')), range: () => Promise.reject(new Error('x')), toSeries: CloudWatchPlugin.toSeries },
} as unknown as SourcePlugin;

function signalsWith(plugin: SourcePlugin | undefined, answers: (metricName: string) => unknown, resolved: string[] = []): SignalsService {
  return {
    // eslint-disable-next-line @typescript-eslint/require-await
    invoke: async (source: string, operation: string, params: Record<string, unknown>) => ({ source, operation, params, fetchedAt: T1, raw: answers(String(params['MetricName'])) }),
    // eslint-disable-next-line @typescript-eslint/require-await
    pluginFor: async (_ctx: unknown, source: string) => {
      resolved.push(source);
      return plugin ? { plugin } : { reason: 'not-configured' };
    },
  } as unknown as SignalsService;
}

const descending = (metricName: string) =>
  metricName === 'CacheHitRate' ? { Datapoints: [] } : { Datapoints: [{ Timestamp: T1, Average: 6.123 }, { Timestamp: T0, Average: 0.2 }] };

describe('LiveMetricsService shaping (20260906-204144-data-source-sdk, T047)', () => {
  it('shapes every widget through the adapter, resolved once, ascending and rounded; an empty answer is no-data', async () => {
    const resolved: string[] = [];
    const service = new LiveMetricsService(signalsWith(cloudwatchLike, descending, resolved), {} as PrismaService);
    const { widgets } = await service.getWidgets('acme', 'inc-1');
    expect(resolved).toEqual(['cloudwatch']);
    const chart = widgets.find((w) => w.id === 'live-5xx');
    expect(chart).toMatchObject({ status: 'rendered', type: 'chart', data: { series: [{ label: '5xxErrorRate', points: [{ t: T0, v: 0.2 }, { t: T1, v: 6.12 }] }] } });
    const stat = widgets.find((w) => w.id === 'live-healthy');
    expect(stat).toMatchObject({ status: 'rendered', type: 'stat', data: { value: 6.12, trend: 'up' } });
    expect(widgets.find((w) => w.id === 'live-cache')).toMatchObject({ status: 'no-data', data: {} });
  });

  it('falls back to the structural parse for a source without an adapter', async () => {
    const service = new LiveMetricsService(signalsWith(undefined, descending), {} as PrismaService);
    const { widgets } = await service.getWidgets('acme', 'inc-1');
    const chart = widgets.find((w) => w.id === 'live-5xx');
    expect(chart).toMatchObject({ status: 'rendered', data: { series: [{ points: [{ t: T0, v: 0.2 }, { t: T1, v: 6.12 }] }] } });
  });

  it('rejects an unknown organization', async () => {
    const service = new LiveMetricsService(signalsWith(cloudwatchLike, descending), {} as PrismaService);
    await expect(service.getWidgets('nope', 'inc-1')).rejects.toThrow('Organization not found');
  });
});
