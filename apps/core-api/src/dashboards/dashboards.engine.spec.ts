// dashboards.engine.spec.ts, 20260906-204144-data-source-sdk (T045): the render host asks
// the answering source's own shape adapter (resolved through `SignalsService.pluginFor`)
// before its structural fallback. A CloudWatch-shaped payload becomes a chart only through
// the CloudWatch plugin's `toSeries`; without the signals service the raw path stays, and a
// vendor payload no adapter shaped is "no datapoints", never fabricated numbers.
import { CloudWatchPlugin } from '@landfall/signals';
import type { PluginRegistry, SourcePlugin } from '@landfall/signals';
import { DashboardsEngine } from './dashboards.engine';
import type { SignalsService } from '../signals/signals.service';

const TENANT = '11111111-1111-1111-1111-111111111111';
const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-01-01T00:01:00.000Z';
const WINDOW = { fromMs: Date.parse(T0), toMs: Date.parse(T1) };
const VENDOR = { Label: '5xxErrorRate', Datapoints: [{ Timestamp: T1, Average: 6.1 }, { Timestamp: T0, Average: 0.2 }] };

function registryAnswering(raw: unknown): PluginRegistry {
  return {
    // eslint-disable-next-line @typescript-eslint/require-await
    invoke: async (source: string, operation: string, params: Record<string, unknown>) => ({ source, operation, params, fetchedAt: T1, raw }),
  } as unknown as PluginRegistry;
}

/** A metrics-capable stand-in whose `toSeries` is the real CloudWatch adapter. */
const cloudwatchLike: SourcePlugin = {
  source: 'cloudwatch',
  operations: () => [],
  invoke: () => Promise.reject(new Error('not used')),
  metrics: {
    window: { start: 'StartTime', end: 'EndTime', format: 'date' },
    list: () => Promise.reject(new Error('not used')),
    range: () => Promise.reject(new Error('not used')),
    toSeries: (raw: unknown) => CloudWatchPlugin.toSeries(raw),
  },
} as unknown as SourcePlugin;

function signalsResolving(plugin: SourcePlugin | undefined): SignalsService {
  return {
    // eslint-disable-next-line @typescript-eslint/require-await
    pluginFor: async (_ctx: unknown, source: string) => (plugin && source === plugin.source ? { plugin } : { reason: `unknown-source: ${source}` }),
  } as unknown as SignalsService;
}

async function chartFrom(engine: DashboardsEngine) {
  const built = await engine.buildAgentWidget(TENANT, {
    intent: { type: 'chart', title: '5xx', question: '' },
    scope: { tenantId: TENANT, sources: ['cloudwatch'], operations: ['getMetricStatistics'], resources: ['cloudfront/5xxErrorRate'] },
    transform: 'passthrough',
  });
  expect(built.ok).toBe(true);
  return engine.renderWidgetWith(TENANT, 'actor', built.moduleId as string, 'chart', { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 }, WINDOW);
}

describe('DashboardsEngine shape wiring (20260906-204144-data-source-sdk, T045)', () => {
  it('renders a CloudWatch answer as a chart through the plugin toSeries, ascending, with the render window', async () => {
    const rendered = await chartFrom(new DashboardsEngine(registryAnswering(VENDOR), signalsResolving(cloudwatchLike)));
    expect(rendered.error).toBeUndefined();
    const series = (rendered.data as { series: Array<{ label: string; points: Array<{ t: string; v: number }> }> }).series;
    expect(series).toEqual([{ label: '5xxErrorRate', points: [{ t: T0, v: 0.2 }, { t: T1, v: 6.1 }] }]);
    expect(rendered.data?.['window']).toEqual({ from: T0, to: T1 });
  });

  it('without the signals service (or with a source that has no adapter) a vendor payload is no-data, not fabricated numbers', async () => {
    const unwired = await chartFrom(new DashboardsEngine(registryAnswering(VENDOR)));
    expect(unwired.error).toMatchObject({ kind: 'partial-data' });
    const noAdapter = await chartFrom(new DashboardsEngine(registryAnswering(VENDOR), signalsResolving(undefined)));
    expect(noAdapter.error).toMatchObject({ kind: 'partial-data' });
  });
});
