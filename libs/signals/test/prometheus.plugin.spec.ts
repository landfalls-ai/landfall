// prometheus.plugin.spec.ts — 20260824-otel-collector, T023. Injected fetch only; never a real
// Prometheus call. Mirrors sentry.plugin.spec.ts's fetch-injection pattern.
import { PrometheusPlugin, type PrometheusPluginConfig } from '../src';

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function config(overrides: Partial<PrometheusPluginConfig> = {}): PrometheusPluginConfig {
  return {
    baseUrl: 'http://prometheus:9090',
    ...overrides,
  };
}

const CTX = { tenantId: 't', actorId: 'a' };

describe('PrometheusPlugin (20260824-otel-collector)', () => {
  it("advertises exactly listMetrics, instantQuery, rangeQuery, listAlerts — and listMetrics MUST keep that exact name (discover_metrics hardcodes it)", () => {
    const ops = new PrometheusPlugin(config()).operations().map((o) => o.operation);
    expect(ops).toEqual(['listMetrics', 'instantQuery', 'rangeQuery', 'listAlerts']);
  });

  it('listMetrics: raw pass-through against /api/v1/label/__name__/values', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, { status: 'success', data: ['up', 'traces_spanmetrics_calls_total'] });
    }) as unknown as typeof fetch;
    const plugin = new PrometheusPlugin(config(), fetchImpl);

    const result = await plugin.invoke('listMetrics', {}, CTX);

    expect(result.source).toBe('prometheus');
    expect(capturedUrl).toBe('http://prometheus:9090/api/v1/label/__name__/values');
    expect(result.raw).toEqual({ status: 'success', data: ['up', 'traces_spanmetrics_calls_total'] });
  });

  it('listMetrics: forwards an optional match[] series selector', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, { status: 'success', data: [] });
    }) as unknown as typeof fetch;
    const plugin = new PrometheusPlugin(config(), fetchImpl);

    await plugin.invoke('listMetrics', { match: 'up' }, CTX);

    const url = new URL(capturedUrl);
    expect(url.searchParams.get('match[]')).toBe('up');
  });

  it('instantQuery: raw pass-through against /api/v1/query with the promql param', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, { status: 'success', data: { resultType: 'vector', result: [] } });
    }) as unknown as typeof fetch;
    const plugin = new PrometheusPlugin(config(), fetchImpl);

    const result = await plugin.invoke('instantQuery', { promql: 'up{job="core-api"}' }, CTX);

    const url = new URL(capturedUrl);
    expect(url.pathname).toBe('/api/v1/query');
    expect(url.searchParams.get('query')).toBe('up{job="core-api"}');
    expect(result.raw).toEqual({ status: 'success', data: { resultType: 'vector', result: [] } });
  });

  it('rangeQuery: forwards promql/start/end/step against /api/v1/query_range', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, { status: 'success', data: {} });
    }) as unknown as typeof fetch;
    const plugin = new PrometheusPlugin(config(), fetchImpl);

    await plugin.invoke(
      'rangeQuery',
      { promql: 'rate(traces_spanmetrics_calls_total[5m])', start: '2026-08-21T00:00:00Z', end: '2026-08-21T01:00:00Z', step: '30s' },
      CTX,
    );

    const url = new URL(capturedUrl);
    expect(url.pathname).toBe('/api/v1/query_range');
    expect(url.searchParams.get('query')).toBe('rate(traces_spanmetrics_calls_total[5m])');
    expect(url.searchParams.get('start')).toBe('2026-08-21T00:00:00Z');
    expect(url.searchParams.get('end')).toBe('2026-08-21T01:00:00Z');
    expect(url.searchParams.get('step')).toBe('30s');
  });

  it('rangeQuery: defaults start/end to a lookback window and step to 15s when omitted', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, { status: 'success', data: {} });
    }) as unknown as typeof fetch;
    const plugin = new PrometheusPlugin(config(), fetchImpl);

    await plugin.invoke('rangeQuery', { promql: 'up' }, CTX);

    const url = new URL(capturedUrl);
    expect(url.searchParams.get('step')).toBe('15s');
    expect(url.searchParams.get('start')).toBeTruthy();
    expect(url.searchParams.get('end')).toBeTruthy();
  });

  it('listAlerts: raw pass-through against /api/v1/alerts', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, { status: 'success', data: { alerts: [] } });
    }) as unknown as typeof fetch;
    const plugin = new PrometheusPlugin(config(), fetchImpl);

    const result = await plugin.invoke('listAlerts', {}, CTX);

    expect(capturedUrl).toBe('http://prometheus:9090/api/v1/alerts');
    expect(result.raw).toEqual({ status: 'success', data: { alerts: [] } });
  });

  it('sends a bearer token header when configured', async () => {
    let capturedHeaders: Record<string, string> = {};
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      return jsonResponse(200, { status: 'success', data: [] });
    }) as unknown as typeof fetch;
    const plugin = new PrometheusPlugin(config({ bearerToken: 'secret-token' }), fetchImpl);

    await plugin.invoke('listMetrics', {}, CTX);

    expect(capturedHeaders['Authorization']).toBe('Bearer secret-token');
  });

  it('sends a basic auth header when configured and no bearer token is set', async () => {
    let capturedHeaders: Record<string, string> = {};
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      return jsonResponse(200, { status: 'success', data: [] });
    }) as unknown as typeof fetch;
    const plugin = new PrometheusPlugin(config({ basicAuth: { username: 'u', password: 'p' } }), fetchImpl);

    await plugin.invoke('listMetrics', {}, CTX);

    expect(capturedHeaders['Authorization']).toBe(`Basic ${Buffer.from('u:p').toString('base64')}`);
  });

  it('strips a trailing slash from baseUrl so the path never doubles up', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, { status: 'success', data: [] });
    }) as unknown as typeof fetch;
    const plugin = new PrometheusPlugin(config({ baseUrl: 'http://prometheus:9090/' }), fetchImpl);

    await plugin.invoke('listMetrics', {}, CTX);

    expect(capturedUrl).toBe('http://prometheus:9090/api/v1/label/__name__/values');
  });

  it('a non-2xx response throws with the status in the message (surfaced verbatim, not swallowed)', async () => {
    const fetchImpl = (async () => jsonResponse(503, { status: 'error' })) as unknown as typeof fetch;
    const plugin = new PrometheusPlugin(config(), fetchImpl);

    await expect(plugin.invoke('listMetrics', {}, CTX)).rejects.toThrow(/Prometheus HTTP 503/);
  });

  it('an unknown operation throws — invoke() does NOT swallow it into a healthy-looking result (contracts/prometheus-signal-plugin.md)', async () => {
    const plugin = new PrometheusPlugin(config());
    await expect(plugin.invoke('deleteMetric', {}, CTX)).rejects.toThrow(/Unknown prometheus operation/);
  });
});
