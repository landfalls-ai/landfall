// Feature 20260904-130050: the trusted mapping's fail-closed rules (review finding 6).
import { mapWidgetRequest, type AgentWidgetSpec } from './widget-request';

const spec = (over: Partial<AgentWidgetSpec['request']> = {}, type = 'chart'): AgentWidgetSpec => ({
  widgetId: 'w-1',
  type,
  title: '5xx by region',
  request: { query: { source: 'cloudwatch', operation: 'getMetricData', resource: 'cloudwatch/query', params: { MetricDataQueries: [] } }, transform: 'passthrough', ...over },
});
const caps = [{ source: 'cloudwatch', operations: [{ operation: 'getMetricData' }, { operation: 'getMetricStatistics' }] }];

describe('mapWidgetRequest', () => {
  it('signs the query, window and groupBy into the scope and names the module after the widget id', () => {
    const m = mapWidgetRequest(spec({ window: { lookback: '30m' }, groupBy: 'Region' }), 't1', { resources: ['cloudwatch/query'], capabilities: caps });
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    expect(m.scope).toMatchObject({ tenantId: 't1', sources: ['cloudwatch'], operations: ['getMetricData'], resources: ['cloudwatch/query'], query: { params: { MetricDataQueries: [] }, window: { lookback: '30m' }, groupBy: 'Region' } });
    expect(m.intent.name).toBe('w-1');
    expect(m.window).toEqual({ lookback: '30m' });
  });

  it('refuses a resource outside the run scope, including when the scope lists none', () => {
    expect(mapWidgetRequest(spec(), 't1', { resources: ['other/query'] })).toMatchObject({ ok: false, stage: 'scope' });
    expect(mapWidgetRequest(spec(), 't1', { resources: [] })).toMatchObject({ ok: false, stage: 'scope' });
  });

  it('refuses a source the run has not connected and an operation the source does not advertise', () => {
    expect(mapWidgetRequest(spec({ query: { source: 'datadog', operation: 'queryMetrics', resource: 'cloudwatch/query' } }), 't1', { resources: ['cloudwatch/query'], capabilities: caps })).toMatchObject({ ok: false, error: expect.stringContaining('not connected') });
    expect(mapWidgetRequest(spec({ query: { source: 'cloudwatch', operation: 'DeleteLogGroup', resource: 'cloudwatch/query' } }), 't1', { resources: ['cloudwatch/query'], capabilities: caps })).toMatchObject({ ok: false, error: expect.stringContaining('advertises') });
  });

  it('refuses a type outside the catalog, a non-query-backed type, and an invalid window', () => {
    expect(mapWidgetRequest(spec({}, 'gauge'), 't1')).toMatchObject({ ok: false, error: expect.stringContaining('unknown widget type') });
    expect(mapWidgetRequest(spec({}, 'codeFinding'), 't1')).toMatchObject({ ok: false, error: expect.stringContaining('cannot be backed') });
    expect(mapWidgetRequest(spec({ window: { lookback: '9d' } }), 't1')).toMatchObject({ ok: false, error: expect.stringContaining('7-day') });
    expect(mapWidgetRequest(spec({ window: { from: 'b', to: 'a' } }), 't1')).toMatchObject({ ok: false });
  });

  it('pins an explicitly named connection and carries the member account', () => {
    const m = mapWidgetRequest(spec({ query: { source: 'cloudwatch', operation: 'getMetricData', resource: 'cloudwatch/query', connection: 'aws-org', account: '222233334444' } }), 't1');
    expect(m.ok && m.scope.connectionId).toBe('aws-org');
    expect(m.ok && m.scope.query?.account).toBe('222233334444');
  });
});
