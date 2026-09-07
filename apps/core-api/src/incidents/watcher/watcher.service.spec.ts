// watcher.service.spec.ts, 20260906-204144-data-source-sdk (T046): the timeline watcher
// keeps its reads on `invoke()` (the source's native operation and provider-shaped params)
// but takes the crossing value and the change line from the source's own `toSeries` /
// `toEntries`, resolved through `SignalsService.pluginFor`. The old structural parse is
// only the fallback for a source that offers no adapter.
import { CloudWatchPlugin, type SourcePlugin } from '@landfall/signals';
import type { IncidentsService } from '../incidents.service';
import type { SignalsService } from '../../signals/signals.service';
import { WatcherService } from './watcher.service';

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-01-01T00:01:00.000Z';
const WINDOW = { from: T0, to: T1, startMs: Date.parse(T0), endMs: Date.parse(T1) };
const CTX = { tenantId: 't1', actorId: 'signals' };

/** Average and Maximum deliberately differ so the two parsing paths are told apart. */
const METRICS: Record<string, unknown> = {
  '5xxErrorRate': { Label: '5xxErrorRate', Datapoints: [{ Timestamp: T1, Average: 7.2, Maximum: 9 }, { Timestamp: T0, Average: 0.3, Maximum: 0.5 }] },
  OriginLatencyP99: { Label: 'OriginLatencyP99', Datapoints: [{ Timestamp: T0, Average: 40, Maximum: 45 }] },
  HealthyHostCount: { Label: 'HealthyHostCount', Datapoints: [{ Timestamp: T0, Average: 6, Minimum: 6 }] },
};
const LOGS = { events: [{ logStreamName: 'deploys', timestamp: Date.parse(T0) + 30_000, message: 'Deploy web-edge v2 started' }] };

const cloudwatchLike: SourcePlugin = {
  source: 'cloudwatch',
  operations: () => [],
  invoke: () => Promise.reject(new Error('not used')),
  metrics: { window: { start: 'StartTime', end: 'EndTime', format: 'date' }, list: () => Promise.reject(new Error('x')), range: () => Promise.reject(new Error('x')), toSeries: CloudWatchPlugin.toSeries },
  logs: { window: { start: 'startTime', end: 'endTime', format: 'epoch-ms' }, streams: () => Promise.reject(new Error('x')), range: () => Promise.reject(new Error('x')), toEntries: CloudWatchPlugin.toEntries },
} as unknown as SourcePlugin;

function signalsWith(plugin: SourcePlugin | undefined, invoked: Array<{ source: string; operation: string }> = []): SignalsService {
  return {
    resolveContext: async () => ({ ctx: CTX, entity: { kind: 'cloudfront_distribution', id: 'E123ABC' } }),
    // eslint-disable-next-line @typescript-eslint/require-await
    invoke: async (source: string, operation: string, params: Record<string, unknown>) => {
      invoked.push({ source, operation });
      const raw = operation === 'getMetricStatistics' ? METRICS[String(params['MetricName'])] : LOGS;
      return { source, operation, params, fetchedAt: T1, raw };
    },
    // eslint-disable-next-line @typescript-eslint/require-await
    pluginFor: async () => (plugin ? { plugin } : { reason: 'not-configured' }),
  } as unknown as SignalsService;
}

function incidentsRecording(appended: Array<{ type: string; payload: Record<string, unknown> }>): IncidentsService {
  return {
    getTimeline: async () => [{ seq: 4 }],
    // eslint-disable-next-line @typescript-eslint/require-await
    appendSystemEvent: async (_slug: string, _id: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) => {
      appended.push({ type: dto.type, payload: dto.payload });
      return { id: String(dto.expectedSeq), seq: dto.expectedSeq, type: dto.type, payload: dto.payload };
    },
  } as unknown as IncidentsService;
}

describe('WatcherService parsing through the source adapter (20260906-204144-data-source-sdk, T046)', () => {
  it('reads through invoke() and takes the crossing value and the change line from toSeries / toEntries', async () => {
    const invoked: Array<{ source: string; operation: string }> = [];
    const appended: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const watcher = new WatcherService(signalsWith(cloudwatchLike, invoked), incidentsRecording(appended));
    const outcome = await watcher.evaluate('acme', 'inc-1', WINDOW);
    expect(outcome).toMatchObject({ thresholdsCrossed: 1, changesDetected: 1 });
    expect(invoked.map((c) => `${c.source}:${c.operation}`)).toEqual([
      'cloudwatch:getMetricStatistics',
      'cloudwatch:getMetricStatistics',
      'cloudwatch:getMetricStatistics',
      'cloudwatch:filterLogEvents',
    ]);
    // The adapter reads the first present statistic (Average), so the peak is 7.2, not the Maximum 9.
    expect(appended[0].payload).toMatchObject({ metric: '5xxErrorRate', value: 7.2, threshold: 5, direction: 'above', provenance: { source: 'cloudwatch' } });
    expect(appended[1].payload).toMatchObject({ changeType: 'deploy', at: '2026-01-01T00:00:30.000Z', summary: 'Deploy web-edge v2 started' });
  });

  it('falls back to the structural parse when the source has no adapter', async () => {
    const appended: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const watcher = new WatcherService(signalsWith(undefined), incidentsRecording(appended));
    const outcome = await watcher.evaluate('acme', 'inc-1', WINDOW);
    expect(outcome).toMatchObject({ thresholdsCrossed: 1, changesDetected: 1 });
    expect(appended[0].payload).toMatchObject({ metric: '5xxErrorRate', value: 9 });
    expect(appended[1].payload).toMatchObject({ at: '2026-01-01T00:00:30.000Z', summary: 'Deploy web-edge v2 started' });
  });
});
