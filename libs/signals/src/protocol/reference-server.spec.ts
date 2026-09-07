// reference-server.spec.ts, 20260906-204144-data-source-sdk (T052): the reference server on
// ephemeral ports, hit over BOTH transports through the two real clients. What it proves is
// the contract's observable rules: bearer auth on each transport, capabilities and health,
// invoke, the canonical metrics/logs calls carrying series/entries, and 404 / NOT_FOUND on
// an unknown operation surfacing as `not-found`.
import { FakeSourcePlugin } from '../plugins/fake/fake.plugin';
import { GrpcSourceClient } from '../plugins/remote/grpc-client';
import { HttpSourceClient } from '../plugins/remote/http-client';
import { SourceClientError, type SourceClient } from '../plugins/remote/client';
import { startReferenceServer, type ReferenceServer } from './reference-server';
import { SOURCE_PROTOCOL_VERSION } from './schema';

const START = '2026-01-01T00:00:00.000Z';
const END = '2026-01-01T01:00:00.000Z';
const WINDOW = { fromMs: Date.parse(START), toMs: Date.parse(END) };
const TENANT = { ref: 'conn-ref' };

describe('reference server (20260906-204144-data-source-sdk)', () => {
  let server: ReferenceServer;
  const reference = new FakeSourcePlugin({ seed: 'reference-spec' });

  beforeAll(async () => {
    server = await startReferenceServer({ token: 'spec-token', plugin: new FakeSourcePlugin({ seed: 'reference-spec' }) });
  });

  afterAll(async () => {
    await server.stop();
  });

  const transports: Array<['http' | 'grpc', () => SourceClient]> = [
    ['http', () => new HttpSourceClient({ baseUrl: server.httpUrl!, bearerToken: 'spec-token', insecure: true })],
    ['grpc', () => new GrpcSourceClient({ baseUrl: server.grpcAddress!, bearerToken: 'spec-token', insecure: true })],
  ];

  it('listens on both transports', () => {
    expect(server.httpUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(server.grpcAddress).toMatch(/^127\.0\.0\.1:\d+$/);
  });

  describe.each(transports)('%s transport', (_name, make) => {
    let client: SourceClient;
    beforeAll(() => {
      client = make();
    });
    afterAll(() => client.close());

    it('serves capabilities that mirror the fake plugin', async () => {
      const caps = await client.capabilities();
      expect(caps.protocolVersion).toBe(SOURCE_PROTOCOL_VERSION);
      expect(caps.source).toBe('fake');
      expect(caps.kinds).toEqual(['metrics', 'logs']);
      expect(caps.operations.map((d) => d.operation)).toEqual(reference.operations().map((d) => d.operation));
      const range = caps.operations.find((d) => d.operation === 'rangeQuery')!;
      expect(range.canonical).toBe('range');
      expect(range.window).toEqual(FakeSourcePlugin.WINDOWS['rangeQuery']);
    });

    it('answers health', async () => {
      expect(await client.health()).toMatchObject({ ok: true });
    });

    it('invoke returns the plugin raw payload verbatim in the envelope', async () => {
      const params = { metric: 'fake_latency_ms', start: START, end: END, step: 300 };
      const result = await client.invoke({ operation: 'rangeQuery', params, tenant: TENANT });
      expect(result.source).toBe('fake');
      expect(result.operation).toBe('rangeQuery');
      expect(result.params).toEqual(params);
      expect(result.raw).toEqual(reference.generate('rangeQuery', params));
      expect(result.series).toBeUndefined();
    });

    it('metrics/list and metrics/range, the latter carrying series', async () => {
      const list = await client.metricsList({ match: 'latency', tenant: TENANT });
      expect(list.raw).toEqual({ status: 'success', data: ['fake_latency_ms'] });
      const range = await client.metricsRange({ expr: 'fake_error_rate', window: WINDOW, step: 300, tenant: TENANT });
      expect(range.operation).toBe('rangeQuery');
      expect(range.series?.[0].label).toBe('fake_error_rate');
      expect(range.series?.[0].points.length).toBe(13);
    });

    it('logs/streams and logs/range, the latter carrying entries', async () => {
      const streams = await client.logsStreams({ prefix: 'edge', tenant: TENANT });
      expect((streams.raw as { streams: Array<{ name: string }> }).streams.map((s) => s.name)).toEqual(['edge-proxy']);
      const range = await client.logsRange({ query: 'payments', window: WINDOW, limit: 5, tenant: TENANT });
      expect(range.operation).toBe('queryRange');
      expect(range.entries?.length).toBe(5);
    });

    it('an unknown operation is not-found', async () => {
      await expect(client.invoke({ operation: 'nope', params: {}, tenant: TENANT })).rejects.toMatchObject({ kind: 'not-found' });
    });

    it('a wrong bearer is credentials-rejected', async () => {
      const bad =
        _name === 'http'
          ? new HttpSourceClient({ baseUrl: server.httpUrl!, bearerToken: 'wrong', insecure: true })
          : new GrpcSourceClient({ baseUrl: server.grpcAddress!, bearerToken: 'wrong', insecure: true });
      try {
        await expect(bad.health()).rejects.toBeInstanceOf(SourceClientError);
        await expect(bad.health()).rejects.toMatchObject({ kind: 'credentials-rejected' });
      } finally {
        bad.close();
      }
    });
  });

  it('refuses a plaintext endpoint unless insecure is set', () => {
    expect(() => new HttpSourceClient({ baseUrl: server.httpUrl! })).toThrow(/insecure/);
    expect(() => new GrpcSourceClient({ baseUrl: server.grpcAddress! })).toThrow(/insecure/);
  });
});
