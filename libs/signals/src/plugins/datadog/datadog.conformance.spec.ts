// datadog.conformance.spec.ts, 20260906-204144-data-source-sdk (T029): the kind contract on
// the Datadog plugin, run against recorded-shape fixtures. The official client's API
// objects are swapped for stubs after construction (they are private fields), so no
// network is touched and no key is real.
import { DatadogPlugin } from './datadog.plugin';
import { sourceConformance } from '../../testing/conformance';

const CTX = { tenantId: 'conformance', actorId: 'conformance' };
const FROM_S = Math.floor(Date.parse('2026-01-01T00:00:00.000Z') / 1000);
const TO_S = Math.floor(Date.parse('2026-01-01T01:00:00.000Z') / 1000);

/** Recorded response shapes per Datadog API call. */
const RESPONSES = {
  queryMetrics: {
    status: 'ok',
    resType: 'time_series',
    fromDate: FROM_S * 1000,
    toDate: TO_S * 1000,
    series: [{ metric: 'aws.cloudfront.5xx_error_rate', pointlist: [[FROM_S * 1000, 0.4], [FROM_S * 1000 + 60_000, 1.9]], unit: [{ name: 'percent' }] }],
  },
  listLogs: {
    logs: [{ id: 'AAA', content: { timestamp: new Date(FROM_S * 1000), message: 'origin timeout', service: 'edge' } }],
    status: 'done',
  },
  listActiveMetrics: { from: String(FROM_S), metrics: ['aws.cloudfront.5xx_error_rate', 'system.cpu.user'] },
  listLogIndexes: { indexes: [{ name: 'main', filter: { query: '*' } }] },
};

interface Call {
  api: string;
  args: unknown[];
}

function stubbedPlugin(calls: Call[] = []): DatadogPlugin {
  const plugin = new DatadogPlugin({ apiBase: 'http://datadog.local', apiKey: 'k', appKey: 'a' });
  const record = (api: string, response: unknown) => async (...args: unknown[]) => {
    calls.push({ api, args });
    return response;
  };
  Object.assign(plugin, {
    metricsApi: {
      queryMetrics: record('queryMetrics', RESPONSES.queryMetrics),
      listActiveMetrics: record('listActiveMetrics', RESPONSES.listActiveMetrics),
    },
    logsApi: { listLogs: record('listLogs', RESPONSES.listLogs) },
    logsIndexesApi: { listLogIndexes: record('listLogIndexes', RESPONSES.listLogIndexes) },
  });
  return plugin;
}

sourceConformance('datadog', () => stubbedPlugin(), {
  invoke: {
    queryMetrics: { params: { from: FROM_S, to: TO_S, query: 'avg:aws.cloudfront.5xx_error_rate{*}' }, raw: RESPONSES.queryMetrics },
    listLogs: { params: { query: 'service:edge', from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T01:00:00.000Z', limit: 10 }, raw: RESPONSES.listLogs },
    listMetrics: { params: { from: FROM_S }, raw: RESPONSES.listActiveMetrics },
    listLogIndexes: { params: {}, raw: RESPONSES.listLogIndexes },
  },
  // T040: the shape adapters run over the recorded range payloads.
  metricsRaw: RESPONSES.queryMetrics,
  logsRaw: RESPONSES.listLogs,
  ctx: CTX,
});

describe('DatadogPlugin shape adapters (20260906-204144-data-source-sdk, T040)', () => {
  it('toSeries reads pointlists in ms, skips null gaps, and names the series by scope, metric or expression', () => {
    const series = DatadogPlugin.toSeries({ series: [{ scope: 'region:eu', pointlist: [[1788522060000, null], [1788522000000, 1.5]], unit: '%' }] });
    expect(series).toEqual([{ label: 'region:eu', unit: '%', points: [{ t: '2026-09-04T11:40:00.000Z', v: 1.5 }] }]);
    expect(DatadogPlugin.toSeries(RESPONSES.queryMetrics)?.[0]).toMatchObject({ label: 'aws.cloudfront.5xx_error_rate', unit: 'percent' });
  });

  it('toEntries reads the v1 client shape and the v2 wire shape; both adapters answer undefined otherwise', () => {
    expect(DatadogPlugin.toEntries(RESPONSES.listLogs)).toEqual([{ t: new Date(FROM_S * 1000).toISOString(), line: 'origin timeout', labels: { service: 'edge' }, stream: 'edge' }]);
    const v2 = DatadogPlugin.toEntries({ data: [{ id: 'x', attributes: { timestamp: '2026-01-01T00:00:00.000Z', message: 'hello', status: 'error' } }] });
    expect(v2).toEqual([{ t: '2026-01-01T00:00:00.000Z', line: 'hello', labels: { status: 'error' } }]);
    expect(DatadogPlugin.toSeries({ series: [1, 2, 3] })).toBeUndefined();
    expect(DatadogPlugin.toSeries(RESPONSES.listLogs)).toBeUndefined();
    expect(DatadogPlugin.toEntries(RESPONSES.queryMetrics)).toBeUndefined();
  });
});

describe('DatadogPlugin canonical calls (20260906-204144-data-source-sdk, T029)', () => {
  const window = { fromMs: FROM_S * 1000, toMs: TO_S * 1000 };

  it('metrics.list delegates to listMetrics (GET /api/v1/metrics) with a default one-hour lookback', async () => {
    const calls: Call[] = [];
    const result = await stubbedPlugin(calls).metrics.list({ match: 'env:prod' }, CTX);
    expect(result.operation).toBe('listMetrics');
    expect(result.params).toEqual({ tagFilter: 'env:prod' });
    expect(calls[0].api).toBe('listActiveMetrics');
    const request = calls[0].args[0] as { from: number; tagFilter?: string };
    expect(request.tagFilter).toBe('env:prod');
    expect(request.from).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) - 3600);
  });

  it('metrics.range delegates to queryMetrics with the window as epoch seconds', async () => {
    const calls: Call[] = [];
    const result = await stubbedPlugin(calls).metrics.range({ expr: 'avg:aws.cloudfront.5xx_error_rate{*}', window }, CTX);
    expect(result.operation).toBe('queryMetrics');
    expect(calls[0].args[0]).toEqual({ from: FROM_S, to: TO_S, query: 'avg:aws.cloudfront.5xx_error_rate{*}' });
  });

  it('logs.streams delegates to listLogIndexes; logs.range to listLogs with ISO bounds and the limit', async () => {
    const calls: Call[] = [];
    const plugin = stubbedPlugin(calls);
    expect((await plugin.logs.streams({}, CTX)).operation).toBe('listLogIndexes');
    const result = await plugin.logs.range({ query: 'service:edge status:error', window, limit: 25 }, CTX);
    expect(result.operation).toBe('listLogs');
    expect(result.params).toEqual({ query: 'service:edge status:error', limit: 25, from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T01:00:00.000Z' });
    expect(calls[1].args[0]).toEqual({
      body: { query: 'service:edge status:error', time: { from: new Date(FROM_S * 1000), to: new Date(TO_S * 1000) }, limit: 25 },
    });
  });
});
