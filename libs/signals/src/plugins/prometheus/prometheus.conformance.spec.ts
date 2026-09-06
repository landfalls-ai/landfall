// prometheus.conformance.spec.ts, 20260906-204144-data-source-sdk (T030): the kind contract
// on the Prometheus plugin with an injected fetch answering recorded Prometheus API shapes.
// No network is touched.
import { PrometheusPlugin } from './prometheus.plugin';
import { sourceConformance } from '../../testing/conformance';

const CTX = { tenantId: 'conformance', actorId: 'conformance' };
const START = '2026-01-01T00:00:00.000Z';
const END = '2026-01-01T01:00:00.000Z';
const START_S = Date.parse(START) / 1000;

const RESPONSES: Record<string, unknown> = {
  '/api/v1/label/__name__/values': { status: 'success', data: ['up', 'http_requests_total'] },
  '/api/v1/query': { status: 'success', data: { resultType: 'vector', result: [{ metric: { __name__: 'up' }, value: [START_S, '1'] }] } },
  '/api/v1/query_range': {
    status: 'success',
    data: { resultType: 'matrix', result: [{ metric: { __name__: 'up', job: 'api' }, values: [[START_S, '1'], [START_S + 60, '1']] }] },
  },
  '/api/v1/alerts': { status: 'success', data: { alerts: [] } },
};

function fetchStub(seen: URL[] = []): typeof fetch {
  return (async (input: string) => {
    const url = new URL(input);
    seen.push(url);
    const body = RESPONSES[url.pathname];
    return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => body } as unknown as Response;
  }) as unknown as typeof fetch;
}

function plugin(seen: URL[] = []): PrometheusPlugin {
  return new PrometheusPlugin({ baseUrl: 'http://prometheus:9090' }, fetchStub(seen));
}

sourceConformance('prometheus', () => plugin(), {
  invoke: {
    listMetrics: { params: { match: 'up' }, raw: RESPONSES['/api/v1/label/__name__/values'] },
    instantQuery: { params: { promql: 'up', time: START }, raw: RESPONSES['/api/v1/query'] },
    rangeQuery: { params: { promql: 'up', start: START, end: END, step: '60s' }, raw: RESPONSES['/api/v1/query_range'] },
    listAlerts: { params: {}, raw: RESPONSES['/api/v1/alerts'] },
  },
  ctx: CTX,
});

describe('PrometheusPlugin canonical calls (20260906-204144-data-source-sdk, T030)', () => {
  const window = { fromMs: Date.parse(START), toMs: Date.parse(END) };

  it('metrics.list delegates to listMetrics with the match selector', async () => {
    const seen: URL[] = [];
    const result = await plugin(seen).metrics.list({ match: '{job="api"}' }, CTX);
    expect(result.operation).toBe('listMetrics');
    expect(seen[0].pathname).toBe('/api/v1/label/__name__/values');
    expect(seen[0].searchParams.get('match[]')).toBe('{job="api"}');
  });

  it('metrics.range delegates to rangeQuery with ISO bounds and the step as a duration', async () => {
    const seen: URL[] = [];
    const result = await plugin(seen).metrics.range({ expr: 'rate(http_requests_total[5m])', window, step: 30 }, CTX);
    expect(result.operation).toBe('rangeQuery');
    expect(result.params).toEqual({ promql: 'rate(http_requests_total[5m])', start: START, end: END, step: '30s' });
    expect(seen[0].searchParams.get('query')).toBe('rate(http_requests_total[5m])');
    expect(seen[0].searchParams.get('step')).toBe('30s');
  });

  it('metrics.instant delegates to instantQuery at the given instant', async () => {
    const seen: URL[] = [];
    const result = await plugin(seen).metrics.instant!({ expr: 'up', atMs: Date.parse(END) }, CTX);
    expect(result.operation).toBe('instantQuery');
    expect(seen[0].pathname).toBe('/api/v1/query');
    expect(seen[0].searchParams.get('time')).toBe(END);
  });
});
