// widget-detail.spec.ts — specs/20260921-092354-widget-menu-info-view T011.
// The contract example (contracts/widget-detail-api.md) parses; the top level is
// strict; `executor.kind` is the executor selector's vocabulary.
import { WIDGET_ID_PARAM, WidgetDetailSchema } from '../src/dto/widget-detail';

const example = {
  widgetId: 'w-5xx-eu',
  type: 'chart',
  title: '5xx rate · eu-west-1',
  rationale: 'The alert names CloudFront 5xx in eu-west-1; chart it against the deploy marker.',
  query: {
    source: 'cloudwatch',
    operation: 'getMetricData',
    resource: 'arn:aws:cloudfront::123456789012:distribution/E1ABC',
    params: { namespace: 'AWS/CloudFront', metricName: '5xxErrorRate', stat: 'Average' },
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
    provenance: { source: 'cloudwatch', operation: 'getMetricData', resource: 'arn:x', moduleId: 'mod_9f2', sha256: '3b1c', connectionId: 'conn_01H' },
  },
};

describe('WidgetDetailSchema', () => {
  it('parses the contract example', () => {
    const parsed = WidgetDetailSchema.parse(example);
    expect(parsed).toEqual(example);
  });

  it('parses the minimal shape (a failed build: no query, no module, a failure)', () => {
    const minimal = { widgetId: 'w-1', type: 'table', title: 't', executor: { kind: 'inprocess' }, seqs: { requested: 1, failed: 2 }, failure: { stage: 'scope', error: 'no such source' } };
    expect(WidgetDetailSchema.parse(minimal)).toEqual(minimal);
  });

  it('rejects an unknown top-level key (never `data`, never `sourceSeqs`)', () => {
    expect(WidgetDetailSchema.safeParse({ ...example, data: { series: [] } }).success).toBe(false);
    expect(WidgetDetailSchema.safeParse({ ...example, sourceSeqs: [1, 2] }).success).toBe(false);
  });

  it('enforces the executor.kind enum', () => {
    for (const kind of ['inprocess', 'sandbox-worker', 'memory']) {
      expect(WidgetDetailSchema.safeParse({ ...example, executor: { kind } }).success).toBe(true);
    }
    expect(WidgetDetailSchema.safeParse({ ...example, executor: { kind: 'docker' } }).success).toBe(false);
    expect(WidgetDetailSchema.safeParse({ ...example, executor: {} }).success).toBe(false);
  });

  it('WIDGET_ID_PARAM accepts the id vocabulary and refuses path tricks', () => {
    expect(WIDGET_ID_PARAM.test('w-5xx-eu')).toBe(true);
    expect(WIDGET_ID_PARAM.test('inc_1:w.0')).toBe(true);
    expect(WIDGET_ID_PARAM.test('')).toBe(false);
    expect(WIDGET_ID_PARAM.test('a/b')).toBe(false);
    expect(WIDGET_ID_PARAM.test('x'.repeat(129))).toBe(false);
  });
});
