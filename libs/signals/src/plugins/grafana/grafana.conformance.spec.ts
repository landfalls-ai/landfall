// grafana.conformance.spec.ts, 20260906-204144-data-source-sdk (T033): the kind contract on
// the Grafana plugin with an injected fetch. The conformance factory primes the per-instance
// datasource cache with a Prometheus-type datasource only: `operations()` is a static literal
// whose `queryDatasource` descriptor is kind `metrics`, and the conformance rule "a capability
// needs a descriptor of its kind" cannot also hold for the Loki-backed logs capability that
// proxies through the same operation (T033 keeps the listing static on purpose). The logs
// path is covered by the second block instead. No network.
import { isLogsSource, isMetricsSource } from '../kinds';
import { GrafanaPlugin } from './grafana.plugin';
import { sourceConformance } from '../../testing/conformance';

const CTX = { tenantId: 'conformance', actorId: 'conformance' };
const START = '2026-01-01T00:00:00.000Z';
const END = '2026-01-01T01:00:00.000Z';

const DATASOURCES = [
  { uid: 'prom-uid', name: 'Prometheus', type: 'prometheus' },
  { uid: 'loki-uid', name: 'Loki', type: 'loki' },
];
const DATA_FRAMES = { results: { A: { frames: [{ schema: { fields: [{ name: 'Time' }, { name: 'Value' }] }, data: { values: [[Date.parse(START)], [1]] } }] } } };

interface Sent {
  url: string;
  method: string;
  body?: Record<string, unknown>;
}

function fetchStub(datasources: unknown[], sent: Sent[] = []): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    sent.push({ url, method, ...(init?.body ? { body: JSON.parse(String(init.body)) as Record<string, unknown> } : {}) });
    const body = url.endsWith('/api/datasources') ? datasources : url.endsWith('/api/ds/query') ? DATA_FRAMES : undefined;
    return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => body } as unknown as Response;
  }) as unknown as typeof fetch;
}

function plugin(datasources: unknown[] = DATASOURCES, sent: Sent[] = []): GrafanaPlugin {
  return new GrafanaPlugin({ baseUrl: 'http://grafana:3000', serviceAccountToken: 'glsa_test' }, fetchStub(datasources, sent));
}

async function primed(datasources: unknown[] = DATASOURCES, sent: Sent[] = []): Promise<GrafanaPlugin> {
  const p = plugin(datasources, sent);
  await p.discoverCapabilities(CTX);
  return p;
}

sourceConformance('grafana', () => primed([DATASOURCES[0]]), {
  invoke: {
    listDatasources: { params: {}, raw: [DATASOURCES[0]] },
    queryDatasource: {
      params: { datasourceUid: 'prom-uid', datasourceType: 'prometheus', query: { expr: 'up' }, from: 'now-1h', to: 'now' },
      raw: DATA_FRAMES,
    },
  },
  ctx: CTX,
});

describe('GrafanaPlugin instance-conditional capabilities (20260906-204144-data-source-sdk, T033)', () => {
  const window = { fromMs: Date.parse(START), toMs: Date.parse(END) };

  it('declares neither capability until the datasource list is known (construction stays sync)', () => {
    const p = plugin();
    expect(isMetricsSource(p)).toBe(false);
    expect(isLogsSource(p)).toBe(false);
    // The static listing is unaffected: a prototype-only instance still advertises both operations.
    expect((Object.create(GrafanaPlugin.prototype) as GrafanaPlugin).operations().map((o) => o.operation)).toEqual(['listDatasources', 'queryDatasource']);
  });

  it('declares metrics once a Prometheus-type datasource is listed, logs once a Loki-type one is', async () => {
    const both = await primed();
    expect(isMetricsSource(both)).toBe(true);
    expect(isLogsSource(both)).toBe(true);
    const promOnly = await primed([DATASOURCES[0]]);
    expect(isMetricsSource(promOnly)).toBe(true);
    expect(isLogsSource(promOnly)).toBe(false);
    const none = await primed([{ uid: 'tempo', type: 'tempo' }]);
    expect(isMetricsSource(none)).toBe(false);
    expect(isLogsSource(none)).toBe(false);
  });

  it('a plain invoke("listDatasources") fills the cache too, and the cache is per instance', async () => {
    const sent: Sent[] = [];
    const p = plugin(DATASOURCES, sent);
    await p.invoke('listDatasources', {}, CTX);
    expect(isMetricsSource(p)).toBe(true);
    await p.discoverCapabilities(CTX);
    expect(sent.filter((s) => s.url.endsWith('/api/datasources'))).toHaveLength(1);
    expect(isMetricsSource(plugin())).toBe(false);
  });

  it('metrics.range proxies PromQL to the Prometheus-type datasource over queryDatasource with the Grafana window', async () => {
    const sent: Sent[] = [];
    const p = await primed(DATASOURCES, sent);
    const result = await p.metrics!.range({ expr: 'up', window, step: 60 }, CTX);
    expect(result.operation).toBe('queryDatasource');
    expect(result.params).toMatchObject({ datasourceUid: 'prom-uid', datasourceType: 'prometheus', query: { expr: 'up', intervalMs: 60_000 }, from: String(Date.parse(START)) });
    const posted = sent.find((s) => s.method === 'POST')!;
    expect(posted.body).toMatchObject({ queries: [{ expr: 'up', datasource: { uid: 'prom-uid', type: 'prometheus' }, refId: 'A' }] });
    // A selector can name a different datasource uid explicitly.
    const other = await p.metrics!.range({ expr: 'up', selector: { datasourceUid: 'prom-2' }, window }, CTX);
    expect(other.params).toMatchObject({ datasourceUid: 'prom-2' });
  });

  it('logs.range proxies LogQL to the Loki-type datasource with the limit as maxLines', async () => {
    const sent: Sent[] = [];
    const p = await primed(DATASOURCES, sent);
    const result = await p.logs!.range({ query: '{app="checkout"}', window, limit: 200 }, CTX);
    expect(result.operation).toBe('queryDatasource');
    expect(result.params).toMatchObject({ datasourceUid: 'loki-uid', datasourceType: 'loki', query: { expr: '{app="checkout"}', maxLines: 200 } });
  });
});
