// remote-source-adapter.spec.ts, 20260906-204144-data-source-sdk (T055). Injected fetch only;
// no network. What matters: the wizard shape (contracts/platform-api.md), the verify sequence
// (health then capabilities), the protocol-major refusal, the capabilities returned in
// `data`, and fail-closed on an empty config and on a gRPC connection with no probe.
import { IntegrationRegistry, RemoteSourceIntegrationAdapter, readRemoteSourceConnection, validateConfig } from '../src';

const CAPS = {
  protocolVersion: '1',
  source: 'acme-metrics',
  kinds: ['metrics'],
  operations: [{ operation: 'rangeQuery', description: 'a range', params: { expr: 'PromQL' }, kind: 'metrics', canonical: 'range' }],
};

function fakeFetch(routes: Record<string, { status?: number; body?: unknown }>, calls: Array<{ url: string; headers: Record<string, string> }> = []) {
  return (async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: (init?.headers as Record<string, string>) ?? {} });
    const path = new URL(url).pathname;
    const route = routes[path];
    if (!route) return { ok: false, status: 404, json: async () => ({}) } as unknown as Response;
    const status = route.status ?? 200;
    return { ok: status >= 200 && status < 300, status, json: async () => route.body } as unknown as Response;
  }) as unknown as typeof fetch;
}

describe('RemoteSourceIntegrationAdapter (20260906-204144-data-source-sdk)', () => {
  const adapter = new RemoteSourceIntegrationAdapter();

  it('is the remote-source telemetry provider with the contract fields', () => {
    expect(adapter.id).toBe('remote-source');
    expect(adapter.capabilities).toEqual(['telemetry']);
    expect(adapter.docsPath).toBe('integrations/remote-source');
    expect(adapter.configSchema.fields.map((f) => [f.key, f.type, f.required ?? false])).toEqual([
      ['baseUrl', 'url', true],
      ['transport', 'select', true],
      ['bearerToken', 'secret', false],
      ['clientCert', 'secret', false],
      ['clientKey', 'secret', false],
      ['allowPlainHttpPrivate', 'boolean', false],
    ]);
    expect(adapter.configSchema.fields.find((f) => f.key === 'transport')?.options).toEqual(['http', 'grpc']);
    expect(new IntegrationRegistry().register(adapter).get('remote-source')?.name).toBe('Remote source');
  });

  it('fails closed on an empty config (framework validation and verify agree)', async () => {
    expect(validateConfig(adapter.configSchema, {}).ok).toBe(false);
    const result = await adapter.verify({}, { tenantId: 't', fetchImpl: jest.fn() as unknown as typeof fetch });
    expect(result).toMatchObject({ ok: false, status: 'failed' });
  });

  it('verify() over http calls health then capabilities with the bearer and returns the capabilities in data', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const fetchImpl = fakeFetch({ '/v1/health': { body: { ok: true, detail: 'fine' } }, '/v1/capabilities': { body: CAPS } }, calls);
    const result = await adapter.verify(
      { baseUrl: 'https://source.example.com/', transport: 'http', bearerToken: 'tok' },
      { tenantId: 't', fetchImpl, nowMs: Date.parse('2026-09-06T12:00:00Z') },
    );
    expect(result).toMatchObject({ ok: true, status: 'connected' });
    expect(result.detail).toContain('acme-metrics');
    expect(result.data).toEqual({
      sourceName: 'acme-metrics',
      capabilities: { kinds: ['metrics'], operations: CAPS.operations, protocolVersion: '1', capturedAt: '2026-09-06T12:00:00.000Z' },
    });
    expect(calls.map((c) => c.url)).toEqual(['https://source.example.com/v1/health', 'https://source.example.com/v1/capabilities']);
    expect(calls[0].headers['authorization']).toBe('Bearer tok');
  });

  it('reports a rejected credential and an unhealthy service as failed', async () => {
    const rejected = await adapter.verify({ baseUrl: 'https://s', transport: 'http' }, { tenantId: 't', fetchImpl: fakeFetch({ '/v1/health': { status: 401 } }) });
    expect(rejected).toMatchObject({ ok: false, status: 'failed' });
    expect(rejected.detail).toContain('credentials rejected');
    const unhealthy = await adapter.verify(
      { baseUrl: 'https://s', transport: 'http' },
      { tenantId: 't', fetchImpl: fakeFetch({ '/v1/health': { body: { ok: false, detail: 'db down' } }, '/v1/capabilities': { body: CAPS } }) },
    );
    expect(unhealthy.detail).toContain('db down');
    expect(unhealthy.data).toBeUndefined();
  });

  it('refuses a foreign protocol major with a clear message', async () => {
    const result = await adapter.verify(
      { baseUrl: 'https://s', transport: 'http' },
      { tenantId: 't', fetchImpl: fakeFetch({ '/v1/health': { body: { ok: true } }, '/v1/capabilities': { body: { ...CAPS, protocolVersion: '2.1' } } }) },
    );
    expect(result).toMatchObject({ ok: false, status: 'failed' });
    expect(result.detail).toMatch(/version "2.1"/);
  });

  it('a gRPC connection needs the platform probe, and uses it when given', async () => {
    const noProbe = await adapter.verify({ baseUrl: 'grpcs://s:443', transport: 'grpc' }, { tenantId: 't' });
    expect(noProbe).toMatchObject({ ok: false, status: 'failed' });
    expect(noProbe.detail).toMatch(/gRPC/);

    const probe = jest.fn(async () => ({ health: { ok: true }, capabilities: CAPS }));
    const withProbe = await new RemoteSourceIntegrationAdapter(probe).verify({ baseUrl: 'grpcs://s:443', transport: 'grpc', bearerToken: 'tok' }, { tenantId: 't' });
    expect(withProbe).toMatchObject({ ok: true, status: 'connected' });
    expect(probe).toHaveBeenCalledWith({ baseUrl: 'grpcs://s:443', transport: 'grpc', bearerToken: 'tok' }, expect.objectContaining({ tenantId: 't' }));
  });

  it('readRemoteSourceConnection strips trailing slashes and requires cert and key together', () => {
    expect(readRemoteSourceConnection({ baseUrl: 'https://s/', transport: 'HTTP' })).toEqual({ ok: true, value: { baseUrl: 'https://s', transport: 'http' } });
    expect(readRemoteSourceConnection({ baseUrl: 'https://s', transport: 'grpc', clientCert: 'c' })).toMatchObject({ ok: false });
    expect(readRemoteSourceConnection({ baseUrl: 'https://s', transport: 'smtp' })).toMatchObject({ ok: false });
    expect(readRemoteSourceConnection({ baseUrl: 'grpcs://s', transport: 'http' })).toMatchObject({ ok: false });
  });
});
