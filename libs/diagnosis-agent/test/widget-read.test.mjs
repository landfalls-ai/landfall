// widget-read.test.mjs — a widget re-runs the read it shows, in a window near now.
//
// Found on app.landfalls.ai (2026-09-29), once Beacon could read data: it built two charts
// from getMetricData reads but left `operation` out of add_widget, so each fell to its type's
// default (getMetricStatistics) with getMetricData's params and failed at every render; and,
// knowing the times of day in the findings but not the date, it wrote their windows in 2024.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTools } from '../src/tools.mjs';
import { renderClock } from '../src/runner.mjs';
import { buildDirectedPrompt } from '../src/answer.mjs';

const cap = (source, ops, extra = {}) => ({
  source,
  operations: ops.map((operation) => ({ operation, description: `${operation} (test)`, params: {} })),
  ...extra,
});
const NOW = '2026-09-29T08:09:00.000Z';
// As the live CloudWatch plugin advertises them: getMetricStatistics is the canonical metrics
// range read, which is what a chart defaults to.
const liveCloudwatch = {
  source: 'cloudwatch',
  connectionId: 'web-edge',
  operations: [
    { operation: 'getMetricStatistics', description: 'x', params: {}, kind: 'metrics', canonical: 'range' },
    { operation: 'getMetricData', description: 'x', params: {}, kind: 'metrics' },
  ],
};
const liveCtx = (extra = {}) => ({
  incidentId: 'i1',
  entityHint: 'E123ABC',
  scope: {
    capabilities: [liveCloudwatch],
    resources: ['cloudwatch/query'],
  },
  now: NOW,
  ...extra,
});
const fixtureCtx = () => ({
  incidentId: 'i1',
  entityHint: 'E123ABC',
  scope: { capabilities: [cap('cloudwatch', ['getMetricStatistics'])], resources: ['cloudfront/5xxErrorRate'] },
});

function harness(ctx) {
  const widgets = [];
  const ports = {
    data: { query: async () => ({ raw: { MetricDataResults: [] } }) },
    narrate: () => {},
    finding: () => {},
    hypothesis: () => {},
    proposal: () => {},
    widget: async (spec) => {
      widgets.push(spec);
      return { ok: true };
    },
  };
  const tools = buildTools(ctx, ports);
  const by = (n) => tools.find((t) => t.name === n);
  return { widgets, query: by('query_metric'), addWidget: by('add_widget') };
}

const Q = [{ Id: 'eu_west_1', Label: 'eu-west-1', MetricStat: { Metric: { Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate' }, Period: 60, Stat: 'Average' } }];
const settle = () => new Promise((r) => setImmediate(r));

test('a widget without an operation re-runs the matching read, not its type default', async () => {
  const h = harness(liveCtx());
  await h.query.invoke({ source: 'cloudwatch', operation: 'getMetricData', resource: 'cloudwatch/query', connection: 'web-edge', params: { MetricDataQueries: Q, StartTime: '2026-09-29T05:40:00Z', EndTime: '2026-09-29T06:20:00Z' } });
  const out = await h.addWidget.invoke({
    widgetType: 'chart',
    title: '5xx by region',
    resource: 'cloudwatch/query',
    params: { MetricDataQueries: Q, StartTime: '2026-09-29T05:00:00Z', EndTime: '2026-09-29T08:00:00Z' },
    window: { lookback: '3h' },
    transform: 'passthrough',
    rationale: 'r',
  });
  assert.match(out, /requested/, out);
  await settle();
  assert.equal(h.widgets[0].request.query.operation, 'getMetricData');
  assert.equal(h.widgets[0].request.query.source, 'cloudwatch');
});

test('with no matching read, a widget on a read slot must name its operation', async () => {
  const h = harness(liveCtx());
  const out = await h.addWidget.invoke({ widgetType: 'chart', title: 't', resource: 'cloudwatch/query', params: { MetricDataQueries: Q }, transform: 'passthrough', rationale: 'r' });
  assert.equal(out, 'REJECTED: pass `operation`, the one you read these params with in query_metric, so the widget re-runs the same read.');
  assert.equal(h.widgets.length, 0);
});

test('a named resource (the fixture scope) keeps its type default', async () => {
  const h = harness(fixtureCtx());
  const out = await h.addWidget.invoke({ widgetType: 'chart', title: 't', resource: 'cloudfront/5xxErrorRate', transform: 'passthrough', rationale: 'r' });
  assert.match(out, /requested/);
});

test('a window far from now is refused on the live path, with what to send instead', async () => {
  const h = harness(liveCtx());
  const base = { widgetType: 'chart', title: 't', resource: 'cloudwatch/query', operation: 'getMetricData', params: { MetricDataQueries: Q }, transform: 'passthrough', rationale: 'r' };
  const old = await h.addWidget.invoke({ ...base, window: { from: '2024-01-01T04:45:00Z', to: '2024-01-01T08:00:00Z' } });
  assert.match(old, /^REJECTED: the window 2024-01-01T04:45:00Z to 2024-01-01T08:00:00Z is not near now \(2026-09-29T08:09:00.000Z\)\. Use a lookback/);
  assert.match(await h.addWidget.invoke({ ...base, title: 'near', window: { from: '2026-09-29T05:00:00Z', to: '2026-09-29T08:00:00Z' } }), /requested/);
  assert.match(await h.addWidget.invoke({ ...base, title: 'lookback', window: { lookback: '3h' } }), /requested/);
});

test('without a clock (the fixture path) no window is second-guessed', async () => {
  const h = harness(fixtureCtx());
  const out = await h.addWidget.invoke({ widgetType: 'chart', title: 't', resource: 'cloudfront/5xxErrorRate', window: { from: '2024-01-01T04:45:00Z', to: '2024-01-01T08:00:00Z' }, transform: 'passthrough', rationale: 'r' });
  assert.match(out, /requested/);
});

test('the directed prompt states the date and time when the run has a clock', () => {
  const line = renderClock(liveCtx({ openedAt: '2026-09-29T05:22:00.000Z' }));
  assert.equal(
    line,
    'It is now 2026-09-29T08:09:00.000Z (UTC). The incident opened at 2026-09-29T05:22:00.000Z. Give every widget window either as a lookback (e.g. "3h") or as full UTC timestamps on this date. ',
  );
  assert.match(buildDirectedPrompt(liveCtx(), 'chart restarts per host'), /It is now 2026-09-29T08:09:00\.000Z \(UTC\)\./);
  assert.equal(renderClock(fixtureCtx()), '');
  assert.doesNotMatch(buildDirectedPrompt(fixtureCtx(), 'q'), /It is now/);
});
