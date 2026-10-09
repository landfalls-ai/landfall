// widget-plan.spec.ts — feature-013 eval: the widget is planned from the ACTUAL
// raw shape, never assuming a fixed structure. Different provider payloads →
// correct shape → widget type from the pool → data extracted from that shape.
import {
  classifyRaw,
  extractForWidget,
  planWidget,
  suggestWidgetType,
  validateWidgetData,
  WIDGET_POOL,
} from '../src';

describe('raw-shape widget planning (feature 013, no fixed structure)', () => {
  // 20260906-204144-data-source-sdk: a CloudWatch envelope is still RECOGNIZED as a metric
  // shape by the raw fallback, but its values are the CloudWatch plugin's `toSeries` to
  // read (its conformance spec covers that); without that shaped view the planner
  // fabricates nothing.
  it('CloudWatch metric series → chart, with the points coming from the source adapter, never the planner', () => {
    const raw = { Datapoints: [{ Value: 0.2 }, { Value: 6.1 }, { Value: 0.3 }] };
    expect(classifyRaw(raw)).toBe('metric-series');
    const unshaped = planWidget(raw);
    expect(unshaped.type).toBe('chart');
    expect((unshaped.data.series as Array<{ points: unknown[] }>)[0].points).toHaveLength(0);
    const shaped = planWidget(raw, undefined, { series: [{ label: '5xx', points: [{ t: '2026-01-01T00:00:00.000Z', v: 0.2 }, { t: '2026-01-01T00:01:00.000Z', v: 6.1 }, { t: '2026-01-01T00:02:00.000Z', v: 0.3 }] }] });
    expect(shaped.type).toBe('chart');
    expect((shaped.data.series as Array<{ label: string; points: unknown[] }>)[0]).toMatchObject({ label: '5xx' });
    expect((shaped.data.series as Array<{ points: unknown[] }>)[0].points).toHaveLength(3);
    expect(validateWidgetData('chart', shaped.data).ok).toBe(true);
  });

  it('GetMetricData results → recognized as a metric shape; a forced type is honored and reads the shaped view', () => {
    const raw = { MetricDataResults: [{ Id: 'm1', Values: [1, 2, 3] }] };
    expect(classifyRaw(raw)).toBe('metric-series');
    expect(planWidget(raw, 'stat').data).toEqual({ value: 0 }); // no adapter, no fabricated value
    const series = [{ label: 'm1', points: [{ t: '2026-01-01T00:00:00.000Z', v: 1 }, { t: '2026-01-01T00:01:00.000Z', v: 3 }] }];
    expect(planWidget(raw, 'stat', { series }).data).toEqual({ value: 3 }); // forced type still honored
  });

  it('CloudWatch Logs events → logView with the real messages (not numbers)', () => {
    const raw = { events: [{ message: 'origin 502 Bad Gateway', timestamp: 1 }, { message: 'origin 502', timestamp: 2 }] };
    expect(classifyRaw(raw)).toBe('log-events');
    const plan = planWidget(raw);
    expect(plan.type).toBe('logView');
    expect((plan.data.lines as Array<{ message: string }>)[0].message).toContain('502 Bad Gateway');
    expect(validateWidgetData('logView', plan.data).ok).toBe(true);
  });

  // 20260921-140000: this used to assert `timeline`, and the change is DELIBERATE.
  // `timeline` kept a control-plane event's time and operation name and dropped the
  // principal, the target, the outcome and the source address, all of which were
  // already on the wire. The `events` type keeps them.
  it('CloudTrail events → events, keeping the actor and the target', () => {
    const raw = {
      Events: [
        {
          EventName: 'UpdateDistribution',
          EventTime: '2026-07-23T10:00:00Z',
          Username: 'deploy-ci',
          EventSource: 'cloudfront.amazonaws.com',
          Resources: [{ ResourceType: 'AWS::CloudFront::Distribution', ResourceName: 'E123ABC' }],
          CloudTrailEvent: JSON.stringify({ userIdentity: { type: 'AssumedRole', userName: 'deploy-ci' }, sourceIPAddress: '203.0.113.42' }),
        },
      ],
    };
    expect(classifyRaw(raw)).toBe('trail-events');
    const plan = planWidget(raw);
    expect(plan.type).toBe('events');
    const [e] = plan.data.events as Array<Record<string, unknown>>;
    expect(e.action).toBe('UpdateDistribution');
    expect(e.actor).toEqual({ kind: 'role', id: 'deploy-ci' });
    expect(e.target).toEqual({ kind: 'distribution', id: 'E123ABC' });
    expect(e.sourceIp).toBe('203.0.113.42');
    expect(e.outcome).toBe('success');
    expect(validateWidgetData('events', plan.data).ok).toBe(true);
  });

  it('omits what a sparse CloudTrail event does not carry, rather than inventing it', () => {
    // There is no captured CloudTrail body anywhere in this repository, so the
    // extraction must degrade to exactly what is present.
    const plan = planWidget({ Events: [{ EventName: 'X', EventTime: 't' }] });
    const [e] = plan.data.events as Array<Record<string, unknown>>;
    expect(e.target).toBeUndefined();
    expect(e.sourceIp).toBeUndefined();
    expect(e.actor).toEqual({ kind: 'unknown', id: 'unknown' });
    // The outcome is UNKNOWN, not success. Only a CloudTrailEvent blob we actually
    // parsed can say a call succeeded, and this event carries none. Defaulting to
    // success put a green badge on the rows Landfall knew least about.
    expect(e.outcome).toBe('unknown');
    expect(validateWidgetData('events', plan.data).ok).toBe(true);
  });

  it('never claims success from a blob it could not read', () => {
    const plan = planWidget({ Events: [{ EventName: 'X', EventTime: 't', CloudTrailEvent: 'not json {' }] });
    expect((plan.data.events as Array<Record<string, unknown>>)[0].outcome).toBe('unknown');
  });

  it('separates a refusal from a failure, because they are different questions', () => {
    const denied = planWidget({ Events: [{ EventName: 'PutBucketPolicy', EventTime: 't', CloudTrailEvent: JSON.stringify({ errorCode: 'AccessDenied' }) }] });
    expect((denied.data.events as Array<Record<string, unknown>>)[0].outcome).toBe('denied');
    const broke = planWidget({ Events: [{ EventName: 'PutBucketPolicy', EventTime: 't', CloudTrailEvent: JSON.stringify({ errorCode: 'ThrottlingException' }) }] });
    expect((broke.data.events as Array<Record<string, unknown>>)[0].outcome).toBe('failure');
  });

  it('reads a failed call as a failure and keeps the error code', () => {
    const plan = planWidget({
      Events: [{ EventName: 'PutBucketPolicy', EventTime: 't', CloudTrailEvent: JSON.stringify({ errorCode: 'AccessDenied' }) }],
    });
    const [e] = plan.data.events as Array<Record<string, unknown>>;
    expect(e.outcome).toBe('denied');
    expect(e.errorCode).toBe('AccessDenied');
  });

  it('survives a malformed CloudTrailEvent blob without throwing', () => {
    const plan = planWidget({ Events: [{ EventName: 'X', EventTime: 't', CloudTrailEvent: 'not json {' }] });
    expect((plan.data.events as unknown[]).length).toBe(1);
    expect(validateWidgetData('events', plan.data).ok).toBe(true);
  });

  it('ListMetrics discovery list → table of whatever fields exist', () => {
    const raw = { Metrics: [{ Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate' }, { Namespace: 'AWS/ELB', MetricName: 'Latency' }] };
    expect(classifyRaw(raw)).toBe('metric-list');
    const plan = planWidget(raw);
    expect(plan.type).toBe('table');
    expect((plan.data.rows as unknown[])).toHaveLength(2);
    expect(validateWidgetData('table', plan.data).ok).toBe(true);
  });

  it('epic #275: Azure Monitor metrics and Log Analytics payloads classify distinctly, never as each other (fallback only — SC-005)', () => {
    const metrics = { value: [{ id: 'x', name: { value: '5xx' }, timeseries: [{ data: [{ timeStamp: '2026-01-01T00:00:00Z', average: 1 }] }] }] };
    const logs = { tables: [{ name: 't', columns: [{ name: 'TimeGenerated' }, { name: 'Message' }], rows: [['2026-01-01T00:00:00Z', 'boom']] }] };
    expect(classifyRaw(metrics)).toBe('metric-series');
    expect(classifyRaw(logs)).toBe('log-events');
    expect(classifyRaw(metrics)).not.toBe(classifyRaw(logs));
  });

  it('epic #275: GCP Cloud Monitoring and Cloud Logging payloads classify distinctly, never as each other (fallback only)', () => {
    const metrics = { timeSeries: [{ metric: { type: 'custom.googleapis.com/x' }, points: [{ interval: { endTime: '2026-01-01T00:00:00Z' }, value: { doubleValue: 1 } }] }] };
    const logs = { entries: [{ timestamp: '2026-01-01T00:00:00Z', textPayload: 'boom', severity: 'ERROR' }] };
    expect(classifyRaw(metrics)).toBe('metric-series');
    expect(classifyRaw(logs)).toBe('log-events');
    expect(classifyRaw(metrics)).not.toBe(classifyRaw(logs));
  });

  it('a scalar → stat; unknown → table; the pool is the widget-contract types', () => {
    expect(suggestWidgetType(classifyRaw(42))).toBe('stat');
    expect(suggestWidgetType(classifyRaw({ weird: true }))).toBe('table');
    // 20260904-130050: the pool is the widget catalog (geo and codeFinding included).
    expect([...WIDGET_POOL].sort()).toEqual(['chart', 'codeFinding', 'events', 'geo', 'graph', 'logView', 'stat', 'table', 'timeline']);
  });

  it('does not assume a numeric series: a log payload does NOT become fake numbers', () => {
    const raw = { events: [{ message: 'x' }] };
    const asChart = extractForWidget(raw, 'chart'); // even if mis-forced to chart
    expect((asChart.series as Array<{ points: unknown[] }>)[0].points).toHaveLength(0); // no fabricated points
  });
});

// ---------------------------------------------------------------------------
// 20260904-130050 (canvas widgets v3): timestamped multi-series extraction and
// per-type shaping — the cases the senior review of PR #2180 named.
// ---------------------------------------------------------------------------
import { extractEntries, extractSeriesSet, foldSeries, shapeSeriesSet, toneByRank } from '../src/widget-plan/widget-plan';

// 20260906-204144-data-source-sdk (research R3): the per-vendor branches (CloudWatch
// GetMetricData, Datadog pointlists, Prometheus matrices, Loki streams) moved into those
// plugins' `toSeries`/`toEntries`, covered by their conformance specs. What stays here is
// the contract the planner keeps: a shaped view wins, and a vendor payload no adapter
// shaped yields nothing rather than a guess.
describe('extractSeriesSet and extractEntries (feature 20260904-130050, reduced by 20260906-204144-data-source-sdk)', () => {
  it('returns the shaped series when the source produced any, untouched', () => {
    const shaped = [{ label: 'eu-west-1', points: [{ t: '2026-09-04T14:00:00Z', v: 0.3 }, { t: '2026-09-04T14:01:00Z', v: 12.4 }] }];
    expect(extractSeriesSet({ anything: true }, shaped)).toBe(shaped);
    expect(extractSeriesSet({ anything: true }, [])).toEqual([]);
  });

  it('keeps only the structural fallbacks: a bare number, a numeric array, the legacy numeric series envelope', () => {
    expect(extractSeriesSet(7)[0].points.map((p) => p.v)).toEqual([7]);
    expect(extractSeriesSet([1, 2, 3])[0].points.map((p) => p.t)).toEqual(['0', '1', '2']);
    expect(extractSeriesSet({ series: [4, 5] })[0]).toEqual({ label: 'series', points: [{ t: '0', v: 4 }, { t: '1', v: 5 }] });
  });

  it('yields nothing for a vendor payload no adapter shaped, and never throws on a Loki stream', () => {
    expect(extractSeriesSet({ series: [{ scope: 'region:eu', pointlist: [[1788522000000, 1.5]] }] })).toEqual([]);
    expect(extractSeriesSet({ data: { resultType: 'matrix', result: [{ metric: { __name__: 'up' }, values: [[1788522000, '1']] }] } })).toEqual([]);
    expect(extractSeriesSet({ data: { resultType: 'streams', result: [{ stream: { app: 'web' }, values: [['1788522000123456789', 'GET /api 502']] }] } })).toEqual([]);
  });

  it('extractEntries returns the shaped entries when given, else the structural events fallback', () => {
    const shaped = [{ t: '2026-09-04T14:00:00.000Z', line: 'origin timeout' }];
    expect(extractEntries({ events: [{ message: 'ignored' }] }, shaped)).toBe(shaped);
    expect(extractEntries({ events: [{ timestamp: 1788522000000, message: 'GET /api 502' }, { other: 1 }, 'plain'] })).toEqual([
      { t: '2026-09-04T11:40:00.000Z', line: 'GET /api 502' },
      { t: '', line: '{"other":1}' },
      { t: '', line: 'plain' },
    ]);
    expect(extractEntries({ data: { resultType: 'streams', result: [] } })).toEqual([]);
    expect(extractEntries(42)).toEqual([]);
  });
});

describe('shapeSeriesSet caps and tones (feature 20260904-130050)', () => {
  const series = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `s${i}`, points: [{ t: '2026-09-04T14:00:00Z', v: i }] }));

  it('folds beyond eight series for a chart only; a map keeps up to sixty places; rows keep hundreds', () => {
    expect(foldSeries(series(15)).series).toHaveLength(8);
    const chart = shapeSeriesSet('chart', series(15)) as { series: unknown[]; folded: number };
    expect(chart.series).toHaveLength(8);
    expect(chart.folded).toBe(8);
    const geo = shapeSeriesSet('geo', series(15)) as { points: unknown[]; legend?: string };
    expect(geo.points).toHaveLength(15);
    expect(geo.legend).toBeUndefined();
    const bigGeo = shapeSeriesSet('geo', series(70)) as { points: Array<{ value: number }>; legend?: string };
    expect(bigGeo.points).toHaveLength(60);
    expect(bigGeo.points[0].value).toBe(69); // largest first
    expect(bigGeo.legend).toContain('10 more places');
    const table = shapeSeriesSet('table', series(15)) as { rows: unknown[] };
    expect(table.rows).toHaveLength(15);
  });

  it('tones rank against the smallest member; a negative floor cannot mark everything critical; one member is always good', () => {
    expect(toneByRank(12.4, [12.4, 3.2, 0.4, 0.3])).toBe('critical');
    expect(toneByRank(3.2, [12.4, 3.2, 0.4, 0.3])).toBe('critical');
    expect(toneByRank(0.4, [12.4, 3.2, 0.4, 0.3])).toBe('good');
    expect(toneByRank(3, [-2, 3, 4, 5])).toBe('warning');
    expect(toneByRank(5, [-2, 3, 4, 5])).toBe('critical');
    expect(toneByRank(-2, [-2, 3, 4, 5])).toBe('good');
    expect(toneByRank(99, [99])).toBe('good');
  });
});

describe('geo peaks (operator review 2026-09-04)', () => {
  it('a recovered place keeps a peakTone ring when its window peak was elevated', () => {
    const t = (i: number) => `2026-09-04T14:${String(i).padStart(2, '0')}:00Z`;
    const set = [
      { label: 'eu-west-1', points: [{ t: t(0), v: 0.3 }, { t: t(5), v: 12.4 }, { t: t(10), v: 0.3 }] },
      { label: 'us-east-1', points: [{ t: t(0), v: 0.3 }, { t: t(5), v: 0.4 }, { t: t(10), v: 0.3 }] },
    ];
    const geo = shapeSeriesSet('geo', set) as { points: Array<{ place: string; tone: string; peakTone?: string; detail?: string }> };
    const eu = geo.points.find((p) => p.place === 'eu-west-1')!;
    const us = geo.points.find((p) => p.place === 'us-east-1')!;
    expect(eu.tone).toBe('good');
    expect(eu.peakTone).toBe('critical');
    expect(eu.detail).toContain('peak 12.40');
    expect(us.peakTone).toBeUndefined();
  });
});
