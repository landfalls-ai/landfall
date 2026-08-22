// loki.plugin.spec.ts — 20260821-160438-loki, T016. Injected fetch only; never a real Loki call.
// Mirrors prometheus.plugin.spec.ts's fetch-injection pattern.
import { LokiPlugin, type LokiPluginConfig } from '../src';

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function config(overrides: Partial<LokiPluginConfig> = {}): LokiPluginConfig {
  return {
    baseUrl: 'http://loki:3100',
    ...overrides,
  };
}

const CTX = { tenantId: 't', actorId: 'a' };

describe('LokiPlugin (20260821-160438-loki)', () => {
  it('advertises exactly describeLogGroups, queryRange, queryInstant, listLabels — and describeLogGroups MUST keep that exact name (discover_log_groups hardcodes it)', () => {
    const ops = new LokiPlugin(config()).operations().map((o) => o.operation);
    expect(ops).toEqual(['describeLogGroups', 'queryRange', 'queryInstant', 'listLabels']);
  });

  it('describeLogGroups: raw pass-through against /loki/api/v1/label/container/values by default', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, { status: 'success', data: ['landfall-core-api-1', 'landfall-otel-collector-1'] });
    }) as unknown as typeof fetch;
    const plugin = new LokiPlugin(config(), fetchImpl);

    const result = await plugin.invoke('describeLogGroups', {}, CTX);

    expect(result.source).toBe('loki');
    expect(capturedUrl).toBe('http://loki:3100/loki/api/v1/label/container/values');
    expect(result.raw).toEqual({ status: 'success', data: ['landfall-core-api-1', 'landfall-otel-collector-1'] });
  });

  it('describeLogGroups: reads logGroupNamePrefix (research.md R5 — NOT label, the param discover_log_groups actually sends) and filters by it', async () => {
    const fetchImpl = (async () =>
      jsonResponse(200, { status: 'success', data: ['landfall-core-api-1', 'landfall-otel-collector-1', 'landfall-prometheus-1'] })) as unknown as typeof fetch;
    const plugin = new LokiPlugin(config(), fetchImpl);

    const result = await plugin.invoke('describeLogGroups', { logGroupNamePrefix: 'landfall-core' }, CTX);

    expect(result.raw).toEqual({ status: 'success', data: ['landfall-core-api-1'] });
  });

  it('describeLogGroups: accepts an explicit label for a query_metric caller wanting a label other than container', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, { status: 'success', data: ['landfall'] });
    }) as unknown as typeof fetch;
    const plugin = new LokiPlugin(config(), fetchImpl);

    await plugin.invoke('describeLogGroups', { label: 'job' }, CTX);

    expect(capturedUrl).toBe('http://loki:3100/loki/api/v1/label/job/values');
  });

  it('queryRange: forwards logql/start/end/limit/direction against /loki/api/v1/query_range', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, { status: 'success', data: { resultType: 'streams', result: [] } });
    }) as unknown as typeof fetch;
    const plugin = new LokiPlugin(config(), fetchImpl);

    await plugin.invoke(
      'queryRange',
      {
        logql: '{container="landfall-core-api-1"}',
        start: '2026-08-21T00:00:00Z',
        end: '2026-08-21T01:00:00Z',
        limit: 5,
        direction: 'backward',
      },
      CTX,
    );

    const url = new URL(capturedUrl);
    expect(url.pathname).toBe('/loki/api/v1/query_range');
    expect(url.searchParams.get('query')).toBe('{container="landfall-core-api-1"}');
    expect(url.searchParams.get('start')).toBe('2026-08-21T00:00:00Z');
    expect(url.searchParams.get('end')).toBe('2026-08-21T01:00:00Z');
    expect(url.searchParams.get('limit')).toBe('5');
    expect(url.searchParams.get('direction')).toBe('backward');
  });

  it('queryInstant: raw pass-through against /loki/api/v1/query with the logql param', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, { status: 'success', data: { resultType: 'vector', result: [] } });
    }) as unknown as typeof fetch;
    const plugin = new LokiPlugin(config(), fetchImpl);

    const result = await plugin.invoke('queryInstant', { logql: 'count_over_time({container="landfall-core-api-1"}[5m])' }, CTX);

    const url = new URL(capturedUrl);
    expect(url.pathname).toBe('/loki/api/v1/query');
    expect(url.searchParams.get('query')).toBe('count_over_time({container="landfall-core-api-1"}[5m])');
    expect(result.raw).toEqual({ status: 'success', data: { resultType: 'vector', result: [] } });
  });

  it('listLabels: raw pass-through against /loki/api/v1/labels', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, { status: 'success', data: ['container', 'job'] });
    }) as unknown as typeof fetch;
    const plugin = new LokiPlugin(config(), fetchImpl);

    const result = await plugin.invoke('listLabels', {}, CTX);

    expect(capturedUrl).toBe('http://loki:3100/loki/api/v1/labels');
    expect(result.raw).toEqual({ status: 'success', data: ['container', 'job'] });
  });

  it('sends X-Scope-OrgID when tenantId is configured (research.md R11)', async () => {
    let capturedHeaders: Record<string, string> = {};
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      return jsonResponse(200, { status: 'success', data: [] });
    }) as unknown as typeof fetch;
    const plugin = new LokiPlugin(config({ tenantId: 'acme' }), fetchImpl);

    await plugin.invoke('listLabels', {}, CTX);

    expect(capturedHeaders['X-Scope-OrgID']).toBe('acme');
  });

  it('sends no X-Scope-OrgID when tenantId is absent', async () => {
    let capturedHeaders: Record<string, string> = {};
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      return jsonResponse(200, { status: 'success', data: [] });
    }) as unknown as typeof fetch;
    const plugin = new LokiPlugin(config(), fetchImpl);

    await plugin.invoke('listLabels', {}, CTX);

    expect(capturedHeaders['X-Scope-OrgID']).toBeUndefined();
  });

  it('sends a bearer token header when configured', async () => {
    let capturedHeaders: Record<string, string> = {};
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      return jsonResponse(200, { status: 'success', data: [] });
    }) as unknown as typeof fetch;
    const plugin = new LokiPlugin(config({ bearerToken: 'secret-token' }), fetchImpl);

    await plugin.invoke('listLabels', {}, CTX);

    expect(capturedHeaders['Authorization']).toBe('Bearer secret-token');
  });

  it('sends a basic auth header when configured and no bearer token is set', async () => {
    let capturedHeaders: Record<string, string> = {};
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      return jsonResponse(200, { status: 'success', data: [] });
    }) as unknown as typeof fetch;
    const plugin = new LokiPlugin(config({ basicAuth: { username: 'u', password: 'p' } }), fetchImpl);

    await plugin.invoke('listLabels', {}, CTX);

    expect(capturedHeaders['Authorization']).toBe(`Basic ${Buffer.from('u:p').toString('base64')}`);
  });

  it('strips a trailing slash from baseUrl so the path never doubles up', async () => {
    let capturedUrl = '';
    const fetchImpl = (async (url: string) => {
      capturedUrl = url;
      return jsonResponse(200, { status: 'success', data: [] });
    }) as unknown as typeof fetch;
    const plugin = new LokiPlugin(config({ baseUrl: 'http://loki:3100/' }), fetchImpl);

    await plugin.invoke('listLabels', {}, CTX);

    expect(capturedUrl).toBe('http://loki:3100/loki/api/v1/labels');
  });

  it('a non-2xx response throws with the status in the message (surfaced verbatim, not swallowed)', async () => {
    const fetchImpl = (async () => jsonResponse(503, { status: 'error' })) as unknown as typeof fetch;
    const plugin = new LokiPlugin(config(), fetchImpl);

    await expect(plugin.invoke('listLabels', {}, CTX)).rejects.toThrow(/Loki HTTP 503/);
  });

  it('an unknown operation throws — invoke() does NOT swallow it into a healthy-looking result (contracts/loki-signal-plugin.md)', async () => {
    const plugin = new LokiPlugin(config());
    await expect(plugin.invoke('deleteStream', {}, CTX)).rejects.toThrow(/Unknown loki operation/);
  });
});
