// tools.test.mjs — feature-004 debt: the tool set is READ/PROPOSE-only (T026, no
// write/execute tool — Constitution V) and the widget codegen produces a valid,
// engine-shaped spec (T019). Runs under `node --test` (ESM-native).
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOL_NAMES } from '../src/tools.mjs';
import { buildWidgetSpec } from '../src/codegen.mjs';

test('T026 zero-write: the tool set has NO write/execute tool (agents propose, never execute)', () => {
  // exactly the known capability-scoped set
  assert.deepEqual([...TOOL_NAMES].sort(), [
    'add_widget', 'discover_log_groups', 'discover_metrics', 'post_finding',
    'propose_remediation', 'query_metric', 'raise_hypothesis', 'read_room_activity',
  ]);
  // no tool name implies a state-changing / external write
  const forbidden = /write|execute|exec|delete|remove|put|create|update|mutate|apply|deploy|rollback|scale|restart/i;
  const offenders = TOOL_NAMES.filter((n) => forbidden.test(n));
  assert.deepEqual(offenders, [], `no write/execute tools allowed, found: ${offenders.join(', ')}`);
  // the only action tool is propose-only
  assert.ok(TOOL_NAMES.includes('propose_remediation'));
});

test('T019 codegen-adapter: buildWidgetSpec produces a valid engine-shaped widget request', () => {
  const ctx = { scope: { sources: ['cloudwatch'], operations: ['getMetricData'], resources: ['cloudfront/5xxErrorRate'] } };
  const spec = buildWidgetSpec(ctx, { widgetType: 'chart', title: '5xx', resource: 'cloudfront/5xxErrorRate', transform: 'clamp-negative', rationale: 'spike' });
  assert.equal(spec.type, 'chart');
  assert.ok(spec.widgetId && typeof spec.widgetId === 'string');
  assert.equal(spec.request.query.resource, 'cloudfront/5xxErrorRate');
  assert.equal(spec.request.query.source, 'cloudwatch');
  assert.equal(spec.request.transform, 'clamp-negative');
  // operation is aligned to the engine ABI (feature 005): metric widgets use getMetricData
  assert.equal(spec.request.query.operation, 'getMetricData');
});

test('022: a chart never uses last-value (which would collapse the trend to one point)', () => {
  const ctx = { scope: { sources: ['cloudwatch'], operations: ['getMetricData'], resources: ['cloudfront/5xxErrorRate'] } };
  // the model asking for last-value on a chart is coerced to passthrough (keep the series)
  const chart = buildWidgetSpec(ctx, { widgetType: 'chart', title: '5xx', resource: 'cloudfront/5xxErrorRate', transform: 'last-value' });
  assert.equal(chart.request.transform, 'passthrough');
  // rate is a legitimate trend view — preserved
  const rate = buildWidgetSpec(ctx, { widgetType: 'chart', title: '5xx', resource: 'cloudfront/5xxErrorRate', transform: 'rate' });
  assert.equal(rate.request.transform, 'rate');
  // last-value is still allowed for a single-number stat
  const stat = buildWidgetSpec(ctx, { widgetType: 'stat', title: '5xx now', resource: 'cloudfront/5xxErrorRate', transform: 'last-value' });
  assert.equal(stat.request.transform, 'last-value');
});

test('T019: log/timeline widgets map to filterLogEvents; transform defaults to passthrough', () => {
  const ctx = { scope: { sources: ['cloudwatch'], operations: ['filterLogEvents'], resources: ['eu-west-1/logs'] } };
  const spec = buildWidgetSpec(ctx, { widgetType: 'logView', title: 'logs', resource: 'eu-west-1/logs', rationale: 'errors' });
  assert.equal(spec.request.query.operation, 'filterLogEvents');
  assert.equal(spec.request.transform, 'passthrough');
});
