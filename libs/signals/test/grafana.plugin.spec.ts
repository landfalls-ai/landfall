// grafana.plugin.spec.ts — 20260822-124217-grafana, T017. Injected fetch only; never a real
// Grafana call. Mirrors loki.plugin.spec.ts's fetch-injection pattern.
import { GrafanaPlugin, type GrafanaPluginConfig } from '../src';

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function config(overrides: Partial<GrafanaPluginConfig> = {}): GrafanaPluginConfig {
  return {
    baseUrl: 'http://grafana:3000',
    serviceAccountToken: 'glsa_test_token',
    ...overrides,
  };
}

const CTX = { tenantId: 't', actorId: 'a' };

describe('GrafanaPlugin (20260822-124217-grafana)', () => {
  it('advertises exactly listDatasources, queryDatasource', () => {
    const ops = new GrafanaPlugin(config()).operations().map((o) => o.operation);
    expect(ops).toEqual(['listDatasources', 'queryDatasource']);
  });

  it('listDatasources: raw pass-through against GET /api/datasources', async () => {
    let capturedUrl = '';
    let capturedMethod = '';
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      capturedUrl = url;
      capturedMethod = init?.method ?? 'GET';
      return jsonResponse(200, [
        { uid: 'prom-uid', name: 'Prometheus', type: 'prometheus' },
        { uid: 'loki-uid', name: 'Loki', type: 'loki' },
      ]);
    }) as unknown as typeof fetch;
    const plugin = new GrafanaPlugin(config(), fetchImpl);

    const result = await plugin.invoke('listDatasources', {}, CTX);

    expect(result.source).toBe('grafana');
    expect(capturedUrl).toBe('http://grafana:3000/api/datasources');
    expect(capturedMethod).toBe('GET');
    expect(result.raw).toEqual([
      { uid: 'prom-uid', name: 'Prometheus', type: 'prometheus' },
      { uid: 'loki-uid', name: 'Loki', type: 'loki' },
    ]);
  });

  it('queryDatasource: POSTs to /api/ds/query with the datasource uid/type and the query body embedded, returning Grafana\'s Data Frame response verbatim (research.md R1)', async () => {
    let capturedUrl = '';
    let capturedMethod = '';
    let capturedBody: Record<string, unknown> = {};
    const dataFrameResponse = { results: { A: { frames: [{ schema: {}, data: {} }] } } };
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      capturedUrl = url;
      capturedMethod = init?.method ?? '';
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse(200, dataFrameResponse);
    }) as unknown as typeof fetch;
    const plugin = new GrafanaPlugin(config(), fetchImpl);

    const result = await plugin.invoke(
      'queryDatasource',
      {
        datasourceUid: 'prom-uid',
        datasourceType: 'prometheus',
        query: { expr: 'up', instant: true },
        from: 'now-1h',
        to: 'now',
      },
      CTX,
    );

    expect(capturedUrl).toBe('http://grafana:3000/api/ds/query');
    expect(capturedMethod).toBe('POST');
    expect(capturedBody.from).toBe('now-1h');
    expect(capturedBody.to).toBe('now');
    const queries = capturedBody.queries as Array<Record<string, unknown>>;
    expect(queries).toHaveLength(1);
    expect(queries[0].expr).toBe('up');
    expect(queries[0].instant).toBe(true);
    expect(queries[0].datasource).toEqual({ uid: 'prom-uid', type: 'prometheus' });
    // returned verbatim, not reinterpreted — this plugin does not translate Data Frame shape
    expect(result.raw).toEqual(dataFrameResponse);
  });

  it('queryDatasource: defaults from/to to now-1h/now when not supplied', async () => {
    let capturedBody: Record<string, unknown> = {};
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse(200, { results: {} });
    }) as unknown as typeof fetch;
    const plugin = new GrafanaPlugin(config(), fetchImpl);

    await plugin.invoke('queryDatasource', { datasourceUid: 'loki-uid', datasourceType: 'loki', query: { expr: '{}' } }, CTX);

    expect(capturedBody.from).toBe('now-1h');
    expect(capturedBody.to).toBe('now');
  });

  it('sends the bearer token header on every request', async () => {
    let capturedHeaders: Record<string, string> = {};
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      return jsonResponse(200, []);
    }) as unknown as typeof fetch;
    const plugin = new GrafanaPlugin(config({ serviceAccountToken: 'glsa_secret' }), fetchImpl);

    await plugin.invoke('listDatasources', {}, CTX);

    expect(capturedHeaders['Authorization']).toBe('Bearer glsa_secret');
  });

  it('strips a trailing slash from baseUrl so the path never doubles up', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, []);
    }) as unknown as typeof fetch;
    const plugin = new GrafanaPlugin(config({ baseUrl: 'http://grafana:3000/' }), fetchImpl);

    await plugin.invoke('listDatasources', {}, CTX);

    expect(capturedUrl).toBe('http://grafana:3000/api/datasources');
  });

  it('a non-2xx response throws with the status in the message (surfaced verbatim, not swallowed)', async () => {
    const fetchImpl = (async () => jsonResponse(503, {})) as unknown as typeof fetch;
    const plugin = new GrafanaPlugin(config(), fetchImpl);

    await expect(plugin.invoke('listDatasources', {}, CTX)).rejects.toThrow(/Grafana HTTP 503/);
  });

  it('an unknown operation throws — invoke() does NOT swallow it into a healthy-looking result (contracts/grafana-signal-plugin.md)', async () => {
    const plugin = new GrafanaPlugin(config());
    await expect(plugin.invoke('deleteDashboard', {}, CTX)).rejects.toThrow(/Unknown grafana operation/);
  });
});
