// scope-slots.test.mjs — a live source's scope entry is a read slot, `<source>/query`.
//
// Found on app.landfalls.ai (2026-09-29): Beacon named the thing it wanted as the
// resource ("E123ABC", "web-edge-origin") on every read, all seven were denied as
// outside the scope, and it answered from the room's findings instead of the data.
// The guard is right to refuse those; what was missing is any word, in the prompt or
// the refusal, that the resource is the slot and the thing read goes in params.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTools } from '../src/tools.mjs';
import { renderScope } from '../src/runner.mjs';

const cap = (source, ops, extra = {}) => ({
  source,
  operations: ops.map((operation) => ({ operation, description: `${operation} (test)`, params: {} })),
  ...extra,
});

/** The live shape: one slot per connected source (opening-context.ts deriveLiveResources). */
const liveCtx = () => ({
  incidentId: 'i1',
  scope: {
    capabilities: [
      cap('cloudwatch', ['getMetricData', 'filterLogEvents'], { connectionId: 'web-edge', label: 'web-edge (us-east-1)' }),
      cap('datadog', ['queryMetrics']),
    ],
    resources: ['cloudwatch/query', 'datadog/query'],
  },
});

/** The fixture/eval shape: named resources, no slot. */
const fixtureCtx = () => ({
  incidentId: 'i1',
  scope: { capabilities: [cap('cloudwatch', ['getMetricStatistics'])], resources: ['cloudfront/5xxErrorRate'] },
});

function ports(overrides = {}) {
  const calls = { query: [], narrated: [], widgets: [] };
  return {
    calls,
    ports: {
      data: {
        query: async (_c, i) => {
          calls.query.push(i);
          return { raw: { ok: true } };
        },
      },
      narrate: (e) => calls.narrated.push(e),
      finding: () => {},
      hypothesis: () => {},
      proposal: () => {},
      widget: async (spec) => {
        calls.widgets.push(spec);
        return { ok: true };
      },
      ...overrides,
    },
  };
}

const tool = (ctx, p, name) => buildTools(ctx, p).find((t) => t.name === name);
const E123 = { MetricDataQueries: [{ Id: 'm1', MetricStat: { Metric: { Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate' } } }] };

test('a read naming the thing itself is refused, and the refusal names the slot to use', async () => {
  const { ports: p, calls } = ports();
  const out = await tool(liveCtx(), p, 'query_metric').invoke({ source: 'cloudwatch', operation: 'getMetricData', resource: 'E123ABC', connection: 'web-edge' });
  assert.match(out, /^DENIED: cloudwatch\/getMetricData\/E123ABC is outside this incident's scope\./);
  assert.match(out, /pass resource "cloudwatch\/query" and put what you are reading \(metric, dimensions, log group, query\) in params/);
  assert.equal(calls.query.length, 0, 'the guard still refuses; only the message changed');
  assert.deepEqual(
    calls.narrated.filter((e) => e.kind === 'denied').map((e) => e.resource),
    ['E123ABC'],
  );
});

test('the same read through the slot goes through, with the thing read in params', async () => {
  const { ports: p, calls } = ports();
  const out = await tool(liveCtx(), p, 'query_metric').invoke({
    source: 'cloudwatch',
    operation: 'getMetricData',
    resource: 'cloudwatch/query',
    connection: 'web-edge',
    params: E123,
  });
  assert.doesNotMatch(out, /DENIED/);
  assert.equal(calls.query.length, 1);
  assert.deepEqual(calls.query[0].params, E123);
  assert.equal(calls.query[0].connection, 'web-edge');
});

test('an operation the source does not advertise says so, not "use the slot"', async () => {
  const { ports: p } = ports();
  const out = await tool(liveCtx(), p, 'query_metric').invoke({ source: 'cloudwatch', operation: 'describeTargetHealth', resource: 'cloudwatch/query' });
  assert.match(out, /cloudwatch does not advertise describeTargetHealth; use one of the operations listed under cloudwatch\./);
  assert.doesNotMatch(out, /pass resource/);
});

test('a source that is not connected gets no hint that would suggest it is', async () => {
  const { ports: p } = ports();
  const out = await tool(liveCtx(), p, 'query_metric').invoke({ source: 'loki', operation: 'query', resource: 'loki/query' });
  assert.equal(out, "DENIED: loki/query/loki/query is outside this incident's scope.");
});

test('the fixture scope (named resources, no slot) refuses exactly as before', async () => {
  const { ports: p } = ports();
  const out = await tool(fixtureCtx(), p, 'query_metric').invoke({ source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'E123ABC' });
  assert.equal(out, "DENIED: cloudwatch/getMetricStatistics/E123ABC is outside this incident's scope.");
});

test('a finding citing the thing itself is rejected with the scope list', async () => {
  const { ports: p } = ports();
  const out = await tool(liveCtx(), p, 'post_finding').invoke({ text: 'eu-west-1 first', resource: 'E123ABC' });
  assert.equal(out, 'REJECTED: finding must cite a real queried resource. Scope resources: cloudwatch/query, datadog/query.');
});

test('a run can build more than three widgets from one slot: the budget is per card', async () => {
  const { ports: p, calls } = ports();
  const addWidget = tool(liveCtx(), p, 'add_widget');
  const base = { source: 'cloudwatch', operation: 'getMetricData', resource: 'cloudwatch/query', connection: 'web-edge', transform: 'passthrough', rationale: 'r' };
  for (const [i, title] of ['5xx by region', 'origin p99', 'healthy targets', 'restarts per host'].entries()) {
    const out = await addWidget.invoke({ ...base, widgetType: i === 2 ? 'stat' : 'chart', title, params: { ...E123, n: i } });
    assert.match(out, /requested/, `${title} was refused: ${out}`);
  }
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.widgets.length, 4);
});

test('one card on a slot still stops after three attempts', async () => {
  const widget = async () => ({ ok: false, stage: 'build', error: 'no data' });
  const { ports: p } = ports({ widget });
  const addWidget = tool(liveCtx(), p, 'add_widget');
  const base = { source: 'cloudwatch', operation: 'getMetricData', resource: 'cloudwatch/query', title: 'origin p99', rationale: 'r' };
  const variants = [
    { widgetType: 'chart', transform: 'passthrough' },
    { widgetType: 'stat', transform: 'last-value' },
    { widgetType: 'table', transform: 'rate' },
  ];
  for (const v of variants) {
    assert.match(await addWidget.invoke({ ...base, ...v, params: E123 }), /requested/);
    await new Promise((r) => setImmediate(r));
  }
  const fourth = await addWidget.invoke({ ...base, widgetType: 'logView', transform: 'clamp-negative', params: E123 });
  assert.match(fourth, /^REJECTED:.*already attempted this resource 3 times/i);
});

test('check_widget_status by the slot answers for the latest widget on it', async () => {
  const { ports: p } = ports();
  const tools = buildTools(liveCtx(), p);
  const addWidget = tools.find((t) => t.name === 'add_widget');
  const status = tools.find((t) => t.name === 'check_widget_status');
  const base = { widgetType: 'chart', source: 'cloudwatch', operation: 'getMetricData', resource: 'cloudwatch/query', transform: 'passthrough', rationale: 'r' };
  await addWidget.invoke({ ...base, title: 'first', params: { ...E123, n: 1 } });
  const second = await addWidget.invoke({ ...base, title: 'second', params: { ...E123, n: 2 } });
  await new Promise((r) => setImmediate(r));
  const secondId = /widget (\S+) \(/.exec(second)[1];
  const answer = JSON.parse(await status.invoke({ resource: 'cloudwatch/query' }));
  assert.equal(answer.widgetId, secondId);
  assert.equal(answer.status, 'ok');
});

test('the scope line explains the slot only when the scope has one', () => {
  const live = renderScope(liveCtx());
  assert.match(live, /Each "<source>\/query" entry is that source's read slot: pass it verbatim as `resource`/);
  assert.match(live, /put what you are reading in `params`: the metric and its dimensions, the log group, or the query\. Add `connection` when the source lists more than one\./);
  assert.doesNotMatch(renderScope(fixtureCtx()), /read slot/);
});
