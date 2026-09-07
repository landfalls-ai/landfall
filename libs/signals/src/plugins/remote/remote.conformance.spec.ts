// remote.conformance.spec.ts, 20260906-204144-data-source-sdk (T054): the generic remote source
// runs the shared conformance suite against the reference server on BOTH transports, with
// the fake plugin's own recorded payloads as fixtures (they round-trip through JSON
// unchanged). Then the plugin's own rules: the stored capabilities are the catalog, an
// unknown operation never reaches the network, `toSeries`/`toEntries` read the wire's
// shaped views from either the envelope or the bare raw payload, and a transport failure
// surfaces as the contract's error strings.
import { sourceConformance } from '../../testing/conformance';
import { FakeSourcePlugin } from '../fake/fake.plugin';
import { startReferenceServer, type ReferenceServer } from '../../protocol/reference-server';
import { isLogsSource, isMetricsSource } from '../kinds';
import { RemoteSourcePlugin, probeRemoteSource, type RemotePluginConfig, type RemoteRawResult } from './remote.plugin';

const CTX = { tenantId: 't', actorId: 'a', connectionId: 'acme' };
const START = '2026-01-01T00:00:00.000Z';
const END = '2026-01-01T01:00:00.000Z';
const WINDOW = { fromMs: Date.parse(START), toMs: Date.parse(END) };

const reference = new FakeSourcePlugin({ seed: 'remote-conformance' });

// One server for the whole file; started lazily by the first factory call so the conformance
// suite's synchronous `describe` registration needs nothing up front.
let server: ReferenceServer | undefined;
async function ensureServer(): Promise<ReferenceServer> {
  if (!server) {
    server = await startReferenceServer({ token: 'conf-token', plugin: new FakeSourcePlugin({ seed: 'remote-conformance' }) });
  }
  return server;
}
afterAll(async () => {
  await server?.stop();
});

async function config(transport: 'http' | 'grpc'): Promise<RemotePluginConfig> {
  const s = await ensureServer();
  return {
    baseUrl: transport === 'http' ? s.httpUrl! : s.grpcAddress!,
    transport,
    bearerToken: 'conf-token',
    capabilities: s.capabilities,
    insecure: true,
    connectionId: 'acme',
  };
}

const fixtures = {
  invoke: {
    listMetrics: { params: {}, raw: reference.generate('listMetrics', {}) },
    rangeQuery: {
      params: { metric: 'fake_latency_ms', start: START, end: END, step: 60 },
      raw: reference.generate('rangeQuery', { metric: 'fake_latency_ms', start: START, end: END, step: 60 }),
    },
    listStreams: { params: { prefix: 'checkout' }, raw: reference.generate('listStreams', { prefix: 'checkout' }) },
    queryRange: {
      params: { query: 'checkout', start: START, end: END, limit: 20 },
      raw: reference.generate('queryRange', { query: 'checkout', start: START, end: END, limit: 20 }),
    },
  },
  ctx: CTX,
};

for (const transport of ['http', 'grpc'] as const) {
  // The shaped-view fixtures are the wire envelopes of a canonical call, which is where a
  // remote source attaches `series`/`entries`.
  sourceConformance(`remote (${transport})`, async () => new RemoteSourcePlugin(await config(transport)), {
    ...fixtures,
    metricsRaw: async () => {
      const plugin = new RemoteSourcePlugin(await config(transport));
      return plugin.metrics!.range({ expr: 'fake_requests_total', window: WINDOW }, CTX);
    },
    logsRaw: async () => {
      const plugin = new RemoteSourcePlugin(await config(transport));
      return plugin.logs!.range({ query: '', window: WINDOW }, CTX);
    },
  });
}

describe('RemoteSourcePlugin (20260906-204144-data-source-sdk)', () => {
  it('advertises the stored capabilities and both capability objects for a metrics+logs service', async () => {
    const plugin = new RemoteSourcePlugin(await config('http'));
    expect(plugin.source).toBe('remote');
    expect(plugin.sourceName).toBe('fake');
    expect(plugin.operations().map((d) => d.operation)).toEqual(['listMetrics', 'rangeQuery', 'listStreams', 'queryRange']);
    expect(isMetricsSource(plugin)).toBe(true);
    expect(isLogsSource(plugin)).toBe(true);
    expect(plugin.metrics!.window).toEqual(FakeSourcePlugin.WINDOWS['rangeQuery']);
  });

  it('omits a capability object for a kind the service did not declare', async () => {
    const base = await config('http');
    const plugin = new RemoteSourcePlugin({
      ...base,
      capabilities: { ...base.capabilities, kinds: ['logs'], operations: base.capabilities.operations.filter((d) => d.kind === 'logs') },
    });
    expect(isMetricsSource(plugin)).toBe(false);
    expect(isLogsSource(plugin)).toBe(true);
  });

  it('refuses an operation absent from the stored capabilities before touching the network', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(url);
      throw new Error('network must not be reached');
    }) as unknown as typeof fetch;
    const plugin = new RemoteSourcePlugin({ ...(await config('http')), fetchImpl });
    await expect(plugin.invoke('listAlarms', {}, CTX)).rejects.toThrow(/unknown operation "listAlarms"/);
    expect(calls).toEqual([]);
  });

  it('keeps the wire series on the envelope and serves them from the bare raw payload too', async () => {
    const plugin = new RemoteSourcePlugin(await config('grpc'));
    const result = (await plugin.metrics!.range({ expr: 'fake_error_rate', window: WINDOW, step: 300 }, CTX)) as RemoteRawResult;
    expect(result.source).toBe('remote');
    expect(result.series?.[0].label).toBe('fake_error_rate');
    expect(plugin.metrics!.toSeries!(result)).toEqual(result.series);
    expect(plugin.metrics!.toSeries!(result.raw)).toEqual(result.series);
    const logs = (await plugin.logs!.range({ query: 'payments', window: WINDOW, limit: 3 }, CTX)) as RemoteRawResult;
    expect(plugin.logs!.toEntries!(logs.raw)).toEqual(logs.entries);
    expect(logs.entries?.length).toBe(3);
  });

  it('sends an opaque tenant ref, never the tenant id', async () => {
    let seen: string | undefined;
    const s = await ensureServer();
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      seen = typeof init?.body === 'string' ? (JSON.parse(init.body) as { tenant: { ref: string } }).tenant.ref : undefined;
      return globalThis.fetch(url, init);
    }) as unknown as typeof fetch;
    const plugin = new RemoteSourcePlugin({ ...(await config('http')), fetchImpl });
    await plugin.invoke('listMetrics', {}, { tenantId: '11111111-1111-4111-8111-111111111111', actorId: 'a', connectionId: 'acme' });
    expect(seen).toMatch(/^[0-9a-f]{32}$/);
    expect(seen).not.toContain('1111');
    void s;
  });

  it('a rejected credential surfaces as the contract error string', async () => {
    const plugin = new RemoteSourcePlugin({ ...(await config('http')), bearerToken: 'wrong' });
    await expect(plugin.invoke('listMetrics', {}, CTX)).rejects.toThrow('credentials rejected');
    const grpc = new RemoteSourcePlugin({ ...(await config('grpc')), bearerToken: 'wrong' });
    await expect(grpc.invoke('listMetrics', {}, CTX)).rejects.toThrow('credentials rejected');
    grpc.close();
  });

  it('a response above the cap is refused as response too large (HTTP)', async () => {
    const big = JSON.stringify({ source: 'x', operation: 'listMetrics', params: {}, fetchedAt: new Date().toISOString(), raw: 'a'.repeat(5 * 1024 * 1024) });
    const fetchImpl = (async () => new Response(big, { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
    const plugin = new RemoteSourcePlugin({ ...(await config('http')), fetchImpl });
    await expect(plugin.invoke('listMetrics', {}, CTX)).rejects.toThrow('response too large');
  });

  it('a response above the cap is refused as response too large (gRPC)', async () => {
    const huge = new FakeSourcePlugin({ seed: 'huge' });
    const original = huge.generate.bind(huge);
    huge.generate = (operation, params) => (operation === 'listMetrics' ? { pad: 'a'.repeat(5 * 1024 * 1024) } : original(operation, params));
    const s = await startReferenceServer({ token: 'huge', plugin: huge, httpPort: undefined });
    try {
      const plugin = new RemoteSourcePlugin({ baseUrl: s.grpcAddress!, transport: 'grpc', bearerToken: 'huge', capabilities: s.capabilities, insecure: true });
      await expect(plugin.invoke('listMetrics', {}, CTX)).rejects.toThrow('response too large');
      plugin.close();
    } finally {
      await s.stop();
    }
  });

  it('probeRemoteSource runs health then capabilities on either transport and refuses a foreign major', async () => {
    const http = await probeRemoteSource({ ...(await config('http')) });
    expect(http.health.ok).toBe(true);
    expect(http.capabilities.source).toBe('fake');
    const grpc = await probeRemoteSource({ ...(await config('grpc')) });
    expect(grpc.capabilities.operations.length).toBe(4);

    const s = await ensureServer();
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      const res = await globalThis.fetch(url, init);
      if (!String(url).endsWith('/v1/capabilities')) return res;
      const body = (await res.json()) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...body, protocolVersion: '2.0' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    await expect(probeRemoteSource({ baseUrl: s.httpUrl!, transport: 'http', bearerToken: 'conf-token', insecure: true, fetchImpl })).rejects.toThrow(/protocol version "2.0"/);
  });
});
