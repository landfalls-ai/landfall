// fake.conformance.spec.ts, 20260906-204144-data-source-sdk (T015): the fake source runs
// the shared conformance suite (research R9) plus the determinism guarantees that make it
// useful as a fixture generator for every later phase.
import { sourceConformance } from '../../testing/conformance';
import { FakeSourcePlugin } from './fake.plugin';

const CTX = { tenantId: 't', actorId: 'a' };
const START = '2026-01-01T00:00:00.000Z';
const END = '2026-01-01T01:00:00.000Z';

const reference = new FakeSourcePlugin({ seed: 'conformance' });

sourceConformance('fake', () => new FakeSourcePlugin({ seed: 'conformance' }), {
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
  metricsRaw: reference.generate('rangeQuery', { metric: 'fake_requests_total', start: START, end: END }),
  logsRaw: reference.generate('queryRange', { start: START, end: END }),
  ctx: CTX,
});

describe('FakeSourcePlugin determinism (20260906-204144-data-source-sdk)', () => {
  it('the same seed yields byte-identical raw payloads across instances', async () => {
    const a = await new FakeSourcePlugin({ seed: 42 }).invoke('rangeQuery', { start: START, end: END }, CTX);
    const b = await new FakeSourcePlugin({ seed: 42 }).invoke('rangeQuery', { start: START, end: END }, CTX);
    expect(a.raw).toEqual(b.raw);
    const la = await new FakeSourcePlugin({ seed: 42 }).invoke('queryRange', { start: START, end: END }, CTX);
    const lb = await new FakeSourcePlugin({ seed: 42 }).invoke('queryRange', { start: START, end: END }, CTX);
    expect(la.raw).toEqual(lb.raw);
  });

  it('a different seed yields different values on the same timestamps', async () => {
    const a = await new FakeSourcePlugin({ seed: 'one' }).invoke('rangeQuery', { start: START, end: END }, CTX);
    const b = await new FakeSourcePlugin({ seed: 'two' }).invoke('rangeQuery', { start: START, end: END }, CTX);
    const pa = (a.raw as { points: Array<[number, number]> }).points;
    const pb = (b.raw as { points: Array<[number, number]> }).points;
    expect(pa.map((p) => p[0])).toEqual(pb.map((p) => p[0]));
    expect(pa.map((p) => p[1])).not.toEqual(pb.map((p) => p[1]));
  });

  it('a point keeps its value when the window around it moves (values depend on time, not position)', async () => {
    const plugin = new FakeSourcePlugin({ seed: 'stable' });
    const wide = (await plugin.invoke('rangeQuery', { start: START, end: END }, CTX)).raw as { points: Array<[number, number]> };
    const narrow = (await plugin.invoke('rangeQuery', { start: '2026-01-01T00:30:00Z', end: END }, CTX)).raw as { points: Array<[number, number]> };
    const wideByT = new Map(wide.points.map((p) => [p[0], p[1]]));
    for (const [t, v] of narrow.points) expect(wideByT.get(t)).toBe(v);
  });

  it('canonical calls delegate to invoke() and shape through toSeries/toEntries', async () => {
    const plugin = new FakeSourcePlugin({ seed: 'canonical' });
    const window = { fromMs: Date.parse(START), toMs: Date.parse(END) };
    const series = await plugin.metrics.range({ expr: 'fake_error_rate', window, step: 300 }, CTX);
    expect(series.operation).toBe('rangeQuery');
    expect(series.params).toMatchObject({ metric: 'fake_error_rate', step: 300 });
    const shaped = plugin.metrics.toSeries!(series.raw)!;
    expect(shaped[0].label).toBe('fake_error_rate');
    expect(shaped[0].unit).toBe('percent');
    expect(shaped[0].points.length).toBe(13);

    const logs = await plugin.logs.range({ query: 'payments', window, limit: 5 }, CTX);
    expect(logs.operation).toBe('queryRange');
    const entries = plugin.logs.toEntries!(logs.raw)!;
    expect(entries.length).toBe(5);
    expect(entries.every((e) => e.stream === 'payments-worker' || e.line.includes('payments'))).toBe(true);

    const list = await plugin.metrics.list({ match: 'latency' }, CTX);
    expect(list.raw).toEqual({ status: 'success', data: ['fake_latency_ms'] });
    const streams = await plugin.logs.streams({ prefix: 'edge' }, CTX);
    expect((streams.raw as { streams: Array<{ name: string }> }).streams.map((s) => s.name)).toEqual(['edge-proxy']);
  });

  it('toSeries/toEntries return undefined for a payload that is not theirs (raw fallback)', () => {
    expect(FakeSourcePlugin.toSeries({ status: 'success', data: [] })).toBeUndefined();
    expect(FakeSourcePlugin.toEntries('nope')).toBeUndefined();
  });
});
