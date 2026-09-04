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
