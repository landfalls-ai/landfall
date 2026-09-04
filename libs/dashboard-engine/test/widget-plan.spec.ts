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
  it('CloudWatch metric series → chart', () => {
    const raw = { Datapoints: [{ Value: 0.2 }, { Value: 6.1 }, { Value: 0.3 }] };
    expect(classifyRaw(raw)).toBe('metric-series');
    const plan = planWidget(raw);
    expect(plan.type).toBe('chart');
    const points = (plan.data.series as Array<{ points: unknown[] }>)[0].points;
    expect(points).toHaveLength(3);
    expect(validateWidgetData('chart', plan.data).ok).toBe(true);
  });

  it('GetMetricData results → chart series', () => {
    const raw = { MetricDataResults: [{ Id: 'm1', Values: [1, 2, 3] }] };
    expect(classifyRaw(raw)).toBe('metric-series');
    expect(planWidget(raw, 'stat').data).toEqual({ value: 3 }); // forced type still honored
  });

  it('CloudWatch Logs events → logView with the real messages (not numbers)', () => {
    const raw = { events: [{ message: 'origin 502 Bad Gateway', timestamp: 1 }, { message: 'origin 502', timestamp: 2 }] };
    expect(classifyRaw(raw)).toBe('log-events');
    const plan = planWidget(raw);
    expect(plan.type).toBe('logView');
    expect((plan.data.lines as Array<{ message: string }>)[0].message).toContain('502 Bad Gateway');
    expect(validateWidgetData('logView', plan.data).ok).toBe(true);
  });

  it('CloudTrail events → timeline', () => {
    const raw = { Events: [{ EventName: 'UpdateDistribution', EventTime: '2026-07-23T10:00:00Z' }] };
    expect(classifyRaw(raw)).toBe('trail-events');
    const plan = planWidget(raw);
    expect(plan.type).toBe('timeline');
    expect((plan.data.events as Array<{ label: string }>)[0].label).toBe('UpdateDistribution');
  });

  it('ListMetrics discovery list → table of whatever fields exist', () => {
    const raw = { Metrics: [{ Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate' }, { Namespace: 'AWS/ELB', MetricName: 'Latency' }] };
    expect(classifyRaw(raw)).toBe('metric-list');
    const plan = planWidget(raw);
    expect(plan.type).toBe('table');
    expect((plan.data.rows as unknown[])).toHaveLength(2);
    expect(validateWidgetData('table', plan.data).ok).toBe(true);
  });

  it('a scalar → stat; unknown → table; the pool is the widget-contract types', () => {
    expect(suggestWidgetType(classifyRaw(42))).toBe('stat');
    expect(suggestWidgetType(classifyRaw({ weird: true }))).toBe('table');
    // 20260904-130050: the pool is the widget catalog (geo and codeFinding included).
    expect([...WIDGET_POOL].sort()).toEqual(['chart', 'codeFinding', 'geo', 'logView', 'stat', 'table', 'timeline']);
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
import { extractSeriesSet, foldSeries, shapeSeriesSet, toneByRank } from '../src/widget-plan/widget-plan';

describe('extractSeriesSet (feature 20260904-130050)', () => {
  it('reads CloudWatch GetMetricData as one labeled series per query, sorted by time', () => {
    const raw = { MetricDataResults: [{ Id: 'r0', Label: 'eu-west-1', Timestamps: ['2026-09-04T14:01:00Z', '2026-09-04T14:00:00Z'], Values: [12.4, 0.3] }, { Id: 'r1', Label: 'us-east-1', Timestamps: ['2026-09-04T14:00:00Z'], Values: [0.4] }] };
    const set = extractSeriesSet(raw);
    expect(set.map((s) => s.label)).toEqual(['eu-west-1', 'us-east-1']);
    expect(set[0].points.map((p) => p.v)).toEqual([0.3, 12.4]);
  });

  it('reads Datadog pointlists (ms) and Prometheus matrices (s) with real timestamps', () => {
    const dd = extractSeriesSet({ series: [{ scope: 'region:eu', pointlist: [[1788522000000, 1.5], [1788522060000, null]], unit: '%' }] });
    expect(dd[0]).toMatchObject({ label: 'region:eu', unit: '%', points: [{ t: '2026-09-04T11:40:00.000Z', v: 1.5 }] });
    const prom = extractSeriesSet({ data: { resultType: 'matrix', result: [{ metric: { __name__: 'up', job: 'api' }, values: [[1788522000, '1'], [1788522060, '0']] }] } });
    expect(prom[0].label).toBe('up{job=api}');
    expect(prom[0].points).toHaveLength(2);
  });

  it('treats a Loki log-stream result as logs, not as a series, and never throws on nanosecond stamps', () => {
    const streams = { data: { resultType: 'streams', result: [{ stream: { app: 'web' }, values: [['1788522000123456789', 'GET /api 502']] }] } };
    expect(extractSeriesSet(streams)).toEqual([]);
    const lokiMetric = { data: { resultType: 'matrix', result: [{ metric: { app: 'web' }, values: [['1788522000123456789', '3']] }] } };
    const set = extractSeriesSet(lokiMetric);
    expect(set[0].points[0]).toEqual({ t: '2026-09-04T11:40:00.123Z', v: 3 });
    const mixed = { data: { resultType: 'matrix', result: [{ metric: {}, values: [[1788522000, 'not a number']] }] } };
    expect(extractSeriesSet(mixed)).toEqual([]);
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
