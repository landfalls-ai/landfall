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

describe('platform-built widgets (20260921-140000)', () => {
  const graphSpec = (request: Record<string, unknown>): AgentWidgetSpec =>
    ({ widgetId: 'w1', type: 'graph', title: 'Topology', request }) as unknown as AgentWidgetSpec;

  it('accepts a subject instead of a query, and parses the entity key', () => {
    const m = mapWidgetRequest(graphSpec({ subject: { entityKey: 'service:checkout' }, transform: 'passthrough' }), 't');
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    expect(m.subject).toEqual({ kind: 'service', id: 'checkout', key: 'service:checkout' });
    expect(m.type).toBe('graph');
  });

  it('refuses a platform-built widget with no subject, naming what is missing', () => {
    const m = mapWidgetRequest(graphSpec({ transform: 'passthrough' }), 't');
    expect(m.ok).toBe(false);
    if (m.ok) return;
    expect(m.error).toContain('must name a subject');
  });

  it('refuses an unparseable entity key rather than passing it to a builder', () => {
    for (const key of ['nokind', ':x', 'service:', 'Bad Kind:x']) {
      const m = mapWidgetRequest(graphSpec({ subject: { entityKey: key }, transform: 'passthrough' }), 't');
      expect(m.ok).toBe(false);
      if (!m.ok) expect(m.error).toContain('not a valid entity key');
    }
  });

  it('carries an id containing colons, so an ARN can be a subject', () => {
    const arn = 'arn:aws:cloudfront::123:distribution/E1';
    const m = mapWidgetRequest(graphSpec({ subject: { entityKey: `unknown:${arn}` }, transform: 'passthrough' }), 't');
    expect(m.ok).toBe(true);
    if (m.ok) expect(m.subject?.id).toBe(arn);
  });

  it('ignores the run scope, because there is no query to scope', () => {
    // A platform-built widget reads Landfall's own tenant-scoped records through a
    // store port. It never touches a credential or an external source, so the
    // capability and resource guards have nothing to check.
    const m = mapWidgetRequest(graphSpec({ subject: { entityKey: 'service:checkout' }, transform: 'passthrough' }), 't', {
      resources: ['something-else'],
      capabilities: [{ source: 'cloudwatch', operations: [{ operation: 'getMetricData' }] }],
    });
    expect(m.ok).toBe(true);
  });

  it('leaves query-backed types on the old path untouched', () => {
    // The branch must not swallow an ordinary request: a query-backed type with a
    // subject and no query is still refused for having no query.
    const m = mapWidgetRequest(
      { widgetId: 'w2', type: 'chart', title: 'c', request: { subject: { entityKey: 'service:x' }, transform: 'passthrough' } } as unknown as AgentWidgetSpec,
      't',
    );
    expect(m.ok).toBe(false);
    if (!m.ok) expect(m.error).toContain('must name a source, operation, and resource');
  });
});
