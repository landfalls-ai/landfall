// coralogix.conformance.spec.ts, 20260906-204144-data-source-sdk (T032): the kind contract on
// the Coralogix plugin with an injected fetch answering a recorded DataPrime response shape.
// No network is touched.
import { CoralogixPlugin } from './coralogix.plugin';
import { sourceConformance } from '../../testing/conformance';

const CTX = { tenantId: 'conformance', actorId: 'conformance' };
const START = '2026-01-01T00:00:00.000Z';
const END = '2026-01-01T01:00:00.000Z';

/** Coralogix streams NDJSON-ish result batches; a recorded batch is a plain object. */
const DATAPRIME_RESPONSE = {
  result: {
    results: [
      { metadata: [{ key: 'timestamp', value: START }], labels: [{ key: 'applicationname', value: 'checkout' }], userData: '{"message":"origin timeout"}' },
    ],
  },
};

interface Sent {
  url: string;
  body: Record<string, unknown>;
}

function fetchStub(sent: Sent[] = []): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
    return { ok: true, status: 200, json: async () => DATAPRIME_RESPONSE } as unknown as Response;
  }) as unknown as typeof fetch;
}

function plugin(sent: Sent[] = []): CoralogixPlugin {
  return new CoralogixPlugin({ apiBase: 'https://api.eu2.coralogix.com', apiKey: 'cx-key' }, fetchStub(sent));
}

sourceConformance('coralogix', () => plugin(), {
  invoke: {
    discover: { params: { lookbackMinutes: 30 }, raw: DATAPRIME_RESPONSE },
    query: { params: { query: 'source logs | limit 10', startDate: START, endDate: END }, raw: DATAPRIME_RESPONSE },
  },
  // T040: the shape adapter runs over the recorded range payload.
  logsRaw: DATAPRIME_RESPONSE,
  ctx: CTX,
});

describe('CoralogixPlugin shape adapter (20260906-204144-data-source-sdk, T040)', () => {
  it('toEntries reads a DataPrime batch: timestamp metadata, the user data message, and the labels', () => {
    expect(CoralogixPlugin.toEntries(DATAPRIME_RESPONSE)).toEqual([
      { t: START, line: 'origin timeout', labels: { applicationname: 'checkout' }, stream: 'checkout' },
    ]);
    const unparsable = CoralogixPlugin.toEntries({ result: { results: [{ metadata: [{ key: 'timestamp', value: END }], userData: 'plain text line' }] } });
    expect(unparsable).toEqual([{ t: END, line: 'plain text line' }]);
  });

  it('answers undefined for a payload it does not recognize (best effort, never a guess)', () => {
    expect(CoralogixPlugin.toEntries({ hits: [] })).toBeUndefined();
    expect(CoralogixPlugin.toEntries([])).toBeUndefined();
  });
});

describe('CoralogixPlugin canonical calls (20260906-204144-data-source-sdk, T032)', () => {
  const window = { fromMs: Date.parse(START), toMs: Date.parse(END) };

  it('logs.streams delegates to discover (the platform-built activity query)', async () => {
    const sent: Sent[] = [];
    const result = await plugin(sent).logs.streams({}, CTX);
    expect(result.operation).toBe('discover');
    expect(sent[0].url).toBe('https://api.eu2.coralogix.com/api/v1/dataprime/query');
    expect(String(sent[0].body['query'])).toContain('groupby $l.applicationname');
  });

  it('logs.range delegates to query with ISO bounds in Coralogix vocabulary', async () => {
    const sent: Sent[] = [];
    const result = await plugin(sent).logs.range({ query: 'source logs | filter $d.status >= 500', window }, CTX);
    expect(result.operation).toBe('query');
    expect(result.params).toEqual({ query: 'source logs | filter $d.status >= 500', startDate: START, endDate: END });
    expect(sent[0].body).toMatchObject({ query: 'source logs | filter $d.status >= 500', metadata: { startDate: START, endDate: END } });
  });

  it('declares no metrics capability (query surface only)', () => {
    expect((plugin() as unknown as { metrics?: unknown }).metrics).toBeUndefined();
  });
});
