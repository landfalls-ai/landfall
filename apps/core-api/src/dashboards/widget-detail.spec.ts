// widget-detail.spec.ts — specs/20260921-092354-widget-menu-info-view T012.
// The fold over the events `WidgetBuildService.buildAndRender` appends, checked
// against the published contract schema in every case.
import { WidgetDetailSchema } from '@landfall/contracts';
import { foldWidgetDetail, type DetailEvent } from './widget-detail';

const scope = {
  tenantId: 't-1',
  sources: ['cloudwatch'],
  operations: ['getMetricData'],
  resources: ['arn:aws:cloudfront::123456789012:distribution/E1ABC'],
  connectionId: 'conn_01H',
  connectionEvidence: 'named by the agent',
  query: { params: { namespace: 'AWS/CloudFront', metricName: '5xxErrorRate' }, account: '123456789012', window: { lookback: '3h' }, groupBy: 'Region' },
};

const requested = (widgetId: string, seq = 41, extra: Record<string, unknown> = {}): DetailEvent => ({
  seq,
  type: 'agent.widget.requested',
  occurredAt: new Date('2026-09-21T09:01:12.000Z'),
  payload: { widgetId, widgetType: 'chart', title: '5xx rate', source: 'cloudwatch', resource: 'arn', rationale: 'chart it against the deploy marker', window: { lookback: '3h' }, groupBy: 'Region', ...extra },
});
const validated = (widgetId: string, seq = 44): DetailEvent => ({
  seq,
  type: 'agent.widget.validated',
  occurredAt: '2026-09-21T09:01:14.200Z',
  payload: { widgetId, moduleId: 'mod_9f2', sha256: '3b1c', type: 'chart', descriptor: { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 }, build: { intent: { type: 'chart', question: '' }, scope, transform: 'passthrough' }, window: { lookback: '3h' } },
});
const executed = (widgetId: string, seq = 46, status = 'rendered'): DetailEvent => ({
  seq,
  type: 'agent.widget.executed',
  occurredAt: '2026-09-21T09:01:15.900Z',
  payload: {
    widgetId,
    moduleId: 'mod_9f2',
    type: 'chart',
    status,
    data: { series: [{ name: 'x', points: [] }] },
    provenance: { source: 'cloudwatch', operation: 'getMetricData', resource: 'arn', moduleId: 'mod_9f2', sha256: '3b1c', connectionId: 'conn_01H' },
    fetchedAt: '2026-09-21T09:01:15.900Z',
    window: { from: '2026-09-21T06:01:15.000Z', to: '2026-09-21T09:01:15.000Z' },
  },
});
const failed = (widgetId: string, seq: number, stage: string, error: string): DetailEvent => ({ seq, type: 'agent.widget.failed', occurredAt: '2026-09-21T09:01:13.000Z', payload: { widgetId, stage, error } });

describe('foldWidgetDetail', () => {
  it('folds a full lifecycle into every field', () => {
    const noise: DetailEvent = { seq: 42, type: 'agent.widget.codegen', occurredAt: 'x', payload: { widgetId: 'w-1', transform: 'passthrough' } };
    const other = requested('w-other', 40);
    const out = foldWidgetDetail([other, requested('w-1'), noise, validated('w-1'), executed('w-1')], 'w-1', 'sandbox-worker');
    expect(out).toEqual({
      widgetId: 'w-1',
      type: 'chart',
      title: '5xx rate',
      rationale: 'chart it against the deploy marker',
      query: {
        source: 'cloudwatch',
        operation: 'getMetricData',
        resource: 'arn:aws:cloudfront::123456789012:distribution/E1ABC',
        params: { namespace: 'AWS/CloudFront', metricName: '5xxErrorRate' },
        connection: 'conn_01H',
        account: '123456789012',
        window: { lookback: '3h' },
        groupBy: 'Region',
      },
      window: { lookback: '3h' },
      moduleId: 'mod_9f2',
      sha256: '3b1c',
      executor: { kind: 'sandbox-worker' },
      seqs: { requested: 41, validated: 44, executed: 46 },
      requestedAt: '2026-09-21T09:01:12.000Z',
      validatedAt: '2026-09-21T09:01:14.200Z',
      executedAt: '2026-09-21T09:01:15.900Z',
      firstRender: {
        status: 'rendered',
        fetchedAt: '2026-09-21T09:01:15.900Z',
        window: { from: '2026-09-21T06:01:15.000Z', to: '2026-09-21T09:01:15.000Z' },
        provenance: { source: 'cloudwatch', operation: 'getMetricData', resource: 'arn', moduleId: 'mod_9f2', sha256: '3b1c', connectionId: 'conn_01H' },
      },
    });
    expect(WidgetDetailSchema.safeParse(out).success).toBe(true);
    // never `data`, never `sourceSeqs`
    expect(out).not.toHaveProperty('data');
    expect(out).not.toHaveProperty('sourceSeqs');
  });

  it('only the first executed event is the first render; the latest failed wins', () => {
    const out = foldWidgetDetail(
      [requested('w-1'), validated('w-1'), executed('w-1', 46, 'no-data'), failed('w-1', 47, 'execute', 'first'), executed('w-1', 50, 'rendered'), failed('w-1', 51, 'execute', 'second')],
      'w-1',
      'inprocess',
    );
    expect(out?.firstRender).toMatchObject({ status: 'no-data' });
    expect(out?.seqs).toEqual({ requested: 41, validated: 44, executed: 46, failed: 51 });
    expect(out?.failure).toEqual({ stage: 'execute', error: 'second' });
    expect(WidgetDetailSchema.safeParse(out).success).toBe(true);
  });

  it('reports a failed build as a failure with no module and no query', () => {
    const out = foldWidgetDetail([requested('w-1'), failed('w-1', 42, 'scope', 'source "datadog" is not in this run')], 'w-1', 'memory');
    expect(out).toEqual({
      widgetId: 'w-1',
      type: 'chart',
      title: '5xx rate',
      rationale: 'chart it against the deploy marker',
      window: { lookback: '3h' },
      executor: { kind: 'memory' },
      seqs: { requested: 41, failed: 42 },
      requestedAt: '2026-09-21T09:01:12.000Z',
      failure: { stage: 'scope', error: 'source "datadog" is not in this run' },
    });
    expect(out).not.toHaveProperty('moduleId');
    expect(out).not.toHaveProperty('query');
    expect(WidgetDetailSchema.safeParse(out).success).toBe(true);
  });

  it('a status widget with requested + executed but no validated has no query and no moduleId, and a first render', () => {
    const req: DetailEvent = { seq: 3, type: 'agent.widget.requested', occurredAt: '2026-09-21T09:00:00.000Z', payload: { widgetId: 'w-status', widgetType: 'stat', title: 'Incident status' } };
    const exec: DetailEvent = { seq: 4, type: 'agent.widget.executed', occurredAt: '2026-09-21T09:00:01.000Z', payload: { widgetId: 'w-status', status: 'rendered', fetchedAt: '2026-09-21T09:00:01.000Z', data: { value: 1 } } };
    const out = foldWidgetDetail([req, exec], 'w-status', 'inprocess');
    expect(out).toEqual({
      widgetId: 'w-status',
      type: 'stat',
      title: 'Incident status',
      executor: { kind: 'inprocess' },
      seqs: { requested: 3, executed: 4 },
      requestedAt: '2026-09-21T09:00:00.000Z',
      executedAt: '2026-09-21T09:00:01.000Z',
      firstRender: { status: 'rendered', fetchedAt: '2026-09-21T09:00:01.000Z' },
    });
    expect(WidgetDetailSchema.safeParse(out).success).toBe(true);
  });

  // 20260921-112107 (T007): `entity` folds from `validated` when it passes the strict
  // schema; absent when not recorded or invalid, so the strict `WidgetDetailSchema` holds.
  it('folds the entity recorded on validated', () => {
    const v = validated('w-1');
    const withEntity: DetailEvent = { ...v, payload: { ...v.payload, entity: { kind: 'cloudfront_distribution', id: 'E1ABC' }, entityKey: 'cloudfront_distribution:E1ABC' } };
    const out = foldWidgetDetail([requested('w-1'), withEntity, executed('w-1')], 'w-1', 'inprocess');
    expect(out?.entity).toEqual({ kind: 'cloudfront_distribution', id: 'E1ABC' });
    expect(WidgetDetailSchema.safeParse(out).success).toBe(true);
  });

  it('has no entity when validated recorded none or an invalid one', () => {
    expect(foldWidgetDetail([requested('w-1'), validated('w-1'), executed('w-1')], 'w-1', 'inprocess')).not.toHaveProperty('entity');
    const v = validated('w-1');
    const bad: DetailEvent = { ...v, payload: { ...v.payload, entity: { kind: 'Not A Token', id: '' } } };
    const out = foldWidgetDetail([requested('w-1'), bad], 'w-1', 'inprocess');
    expect(out).not.toHaveProperty('entity');
    expect(WidgetDetailSchema.safeParse(out).success).toBe(true);
  });

  it('returns null for an id no event names', () => {
    expect(foldWidgetDetail([requested('w-1'), validated('w-1')], 'w-nope', 'inprocess')).toBeNull();
    expect(foldWidgetDetail([], 'w-1', 'inprocess')).toBeNull();
  });
});
