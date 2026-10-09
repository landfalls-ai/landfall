// loki.conformance.spec.ts, 20260906-204144-data-source-sdk (T031): the kind contract on the
// Loki plugin with an injected fetch answering recorded Loki API shapes. No network is touched.
import { LokiPlugin } from './loki.plugin';
import { sourceConformance } from '../../testing/conformance';

const CTX = { tenantId: 'conformance', actorId: 'conformance' };
const START = '2026-01-01T00:00:00.000Z';
const END = '2026-01-01T01:00:00.000Z';
const START_NS = `${Date.parse(START)}000000`;
const END_NS = `${Date.parse(END)}000000`;

const RESPONSES: Record<string, unknown> = {
  '/loki/api/v1/query_range': {
    status: 'success',
    data: {
      resultType: 'streams',
      result: [{ stream: { app: 'checkout', level: 'error' }, values: [[START_NS, 'origin timeout'], [`${Date.parse(START) + 15_000}000000`, 'retrying']] }],
    },
  },
  '/loki/api/v1/query': { status: 'success', data: { resultType: 'vector', result: [] } },
  '/loki/api/v1/labels': { status: 'success', data: ['app', 'level', 'namespace'] },
};

function fetchStub(seen: URL[] = []): typeof fetch {
  return (async (input: string) => {
    const url = new URL(input);
    seen.push(url);
    const body = RESPONSES[url.pathname];
    return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => body } as unknown as Response;
  }) as unknown as typeof fetch;
}

function plugin(seen: URL[] = []): LokiPlugin {
  return new LokiPlugin({ baseUrl: 'http://loki:3100' }, fetchStub(seen));
}

sourceConformance('loki', () => plugin(), {
  invoke: {
    queryRange: { params: { logql: '{app="checkout"}', start: START_NS, end: END_NS, limit: 100 }, raw: RESPONSES['/loki/api/v1/query_range'] },
    queryInstant: { params: { logql: 'count_over_time({app="checkout"}[5m])' }, raw: RESPONSES['/loki/api/v1/query'] },
    listLabels: { params: {}, raw: RESPONSES['/loki/api/v1/labels'] },
  },
  // T040: the shape adapter runs over the recorded range payload.
  logsRaw: RESPONSES['/loki/api/v1/query_range'],
  ctx: CTX,
});

describe('LokiPlugin shape adapter (20260906-204144-data-source-sdk, T040)', () => {
  it('toEntries flattens streams to ascending lines with the stream labels and nanosecond stamps converted', () => {
    const entries = LokiPlugin.toEntries(RESPONSES['/loki/api/v1/query_range']);
    expect(entries).toEqual([
      { t: START, line: 'origin timeout', labels: { app: 'checkout', level: 'error' }, stream: 'app=checkout,level=error' },
      { t: '2026-01-01T00:00:15.000Z', line: 'retrying', labels: { app: 'checkout', level: 'error' }, stream: 'app=checkout,level=error' },
    ]);
  });

  it('answers undefined for a vector/matrix answer, a label list, and anything else', () => {
    expect(LokiPlugin.toEntries(RESPONSES['/loki/api/v1/query'])).toBeUndefined();
    expect(LokiPlugin.toEntries(RESPONSES['/loki/api/v1/labels'])).toBeUndefined();
    expect(LokiPlugin.toEntries('nope')).toBeUndefined();
  });
});

describe('LokiPlugin canonical calls (20260906-204144-data-source-sdk, T031)', () => {
  const window = { fromMs: Date.parse(START), toMs: Date.parse(END) };

  it('logs.streams delegates to listLabels', async () => {
    const seen: URL[] = [];
    const result = await plugin(seen).logs.streams({ prefix: 'app' }, CTX);
    expect(result.operation).toBe('listLabels');
    expect(result.params).toEqual({});
    expect(seen[0].pathname).toBe('/loki/api/v1/labels');
  });

  it('logs.range delegates to queryRange with nanosecond bounds and the limit', async () => {
    const seen: URL[] = [];
    const result = await plugin(seen).logs.range({ query: '{app="checkout"} |= "timeout"', window, limit: 50 }, CTX);
    expect(result.operation).toBe('queryRange');
    expect(result.params).toEqual({ logql: '{app="checkout"} |= "timeout"', limit: 50, start: START_NS, end: END_NS });
    expect(seen[0].searchParams.get('query')).toBe('{app="checkout"} |= "timeout"');
    expect(seen[0].searchParams.get('start')).toBe(START_NS);
    expect(seen[0].searchParams.get('limit')).toBe('50');
  });
});
