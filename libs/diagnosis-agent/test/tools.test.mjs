// tools.test.mjs — feature-004 debt: the tool set is READ/PROPOSE-only (T026, no
// write/execute tool — Constitution V) and the widget codegen produces a valid,
// engine-shaped spec (T019). Runs under `node --test` (ESM-native).
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOL_NAMES, buildTools } from '../src/tools.mjs';
import { buildWidgetSpec } from '../src/codegen.mjs';

/** Any tool name or description implying a state-changing / external write. */
const FORBIDDEN = /write|execute|exec|delete|remove|put|create|update|mutate|apply|deploy|rollback|scale|restart/i;

/**
 * The tools as the MODEL actually receives them. Ports are inert stubs — nothing
 * here calls a callback; the assertions below are about which tools exist at all.
 */
function actualTools() {
  const ctx = {
    scope: {
      sources: ['cloudwatch'],
      operations: ['getMetricStatistics', 'filterLogEvents'],
      resources: ['cloudfront/5xxErrorRate'],
    },
  };
  const noop = () => {};
  const ports = {
    data: { query: async () => ({}) },
    narrate: noop,
    finding: noop,
    hypothesis: noop,
    widget: noop,
    proposal: noop,
  };
  return buildTools(ctx, ports);
}

test('T026 zero-write: the tool set has NO write/execute tool (agents propose, never execute)', () => {
  // exactly the known capability-scoped set
  assert.deepEqual([...TOOL_NAMES].sort(), [
    'add_widget', 'discover_log_groups', 'discover_metrics', 'post_finding',
    'propose_remediation', 'query_metric', 'raise_hypothesis', 'read_room_activity',
  ]);
  // no tool name implies a state-changing / external write
  const offenders = TOOL_NAMES.filter((n) => FORBIDDEN.test(n));
  assert.deepEqual(offenders, [], `no write/execute tools allowed, found: ${offenders.join(', ')}`);
  // the only action tool is propose-only
  assert.ok(TOOL_NAMES.includes('propose_remediation'));
});

// ---------------------------------------------------------------------------
// feature 051 (T013 / FR-010): the read-only invariant must still hold after this
// feature widened ctx.scope from a fixed AWS-only constant to whatever the
// ORGANIZATION has connected. It does — and the two cases below close the gap
// that made the assertion above weaker than it looked.
//
// TOOL_NAMES is a hand-maintained inventory, declared separately from the array
// `buildTools` actually returns. The T026 case compares that inventory against a
// THIRD hardcoded list here in the test, so all it really proves is that two
// hand-written lists agree. A write tool added to `buildTools`' return array and
// not mirrored into TOOL_NAMES would reach the model with every assertion above
// still green. So assert against the tools the model is really handed.
// ---------------------------------------------------------------------------

test('T013/FR-010: the tools actually handed to the model ARE the declared inventory (no drift)', () => {
  const actual = actualTools().map((t) => t.name);

  // Same members and same count — a duplicate registration is drift too.
  assert.deepEqual([...actual].sort(), [...TOOL_NAMES].sort());
  assert.equal(actual.length, TOOL_NAMES.length);
});

test('T013/FR-010: no tool reaching the model is write/execute-shaped, by name or description', () => {
  const offenders = actualTools()
    // The description is the part the model reads when deciding what a tool is
    // for; a read-named tool described as "apply a rollback" is the same defect.
    .map((t) => ({ name: t.name, description: t.toolSpec?.description ?? '' }))
    .filter(
      (t) =>
        FORBIDDEN.test(t.name) ||
        // propose_remediation's description necessarily says what it does NOT do
        // ("you cannot execute anything") — the disclaimer is the invariant being
        // stated, not broken, so match only outside that documented exception.
        (t.name !== 'propose_remediation' && FORBIDDEN.test(t.description)),
    )
    .map((t) => t.name);

  assert.deepEqual(offenders, [], `write/execute-shaped tool(s) reached the model: ${offenders.join(', ')}`);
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

// ---------------------------------------------------------------------------
// #1103: a permitted query can still come back a failure — the registry's own
// `RawResult.partial`+`.error` graceful-degradation envelope, or the live-data
// port's earlier bare `{ error }` refusal (not-configured / no-such-resource).
// `query_metric` must narrate that distinctly from a real read so the app
// layer (diagnosis.service.ts) can track which resource's last read failed,
// the same way it already tracks denied resources.
// ---------------------------------------------------------------------------

function ctxWithScope(resource) {
  return { scope: { sources: ['cloudwatch'], operations: ['getMetricStatistics'], resources: [resource] } };
}

test('#1103: a query returning RawResult.partial+error narrates kind:query-failed, not kind:query', async () => {
  const narrated = [];
  const ports = {
    data: { query: async () => ({ source: 'cloudwatch', operation: 'getMetricStatistics', params: {}, fetchedAt: 'now', raw: undefined, partial: true, error: 'deserialization error and non-existent log group' }) },
    narrate: (e) => narrated.push(e),
    finding: () => {}, hypothesis: () => {}, widget: () => {}, proposal: () => {},
  };
  const [, , queryMetric] = buildTools(ctxWithScope('cloudfront/errorlogs'), ports);
  await queryMetric.invoke({ source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'cloudfront/errorlogs' });

  assert.equal(narrated.length, 1);
  assert.equal(narrated[0].kind, 'query-failed');
  assert.equal(narrated[0].resource, 'cloudfront/errorlogs');
  assert.equal(narrated[0].error, 'deserialization error and non-existent log group');
});

test('#1103: a query returning the bare { error } refusal shape also narrates kind:query-failed', async () => {
  const narrated = [];
  const ports = {
    data: { query: async () => ({ error: 'not-configured: this organization has no "cloudwatch" connection' }) },
    narrate: (e) => narrated.push(e),
    finding: () => {}, hypothesis: () => {}, widget: () => {}, proposal: () => {},
  };
  const [, , queryMetric] = buildTools(ctxWithScope('cloudfront/errorlogs'), ports);
  await queryMetric.invoke({ source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'cloudfront/errorlogs' });

  assert.equal(narrated[0].kind, 'query-failed');
});

test('#1103: a genuinely successful query still narrates plain kind:query (no regression)', async () => {
  const narrated = [];
  const ports = {
    data: { query: async () => ({ source: 'cloudwatch', operation: 'getMetricStatistics', params: {}, fetchedAt: 'now', raw: { Datapoints: [{ Average: 1 }] } }) },
    narrate: (e) => narrated.push(e),
    finding: () => {}, hypothesis: () => {}, widget: () => {}, proposal: () => {},
  };
  const [, , queryMetric] = buildTools(ctxWithScope('cloudfront/5xxErrorRate'), ports);
  await queryMetric.invoke({ source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'cloudfront/5xxErrorRate' });

  assert.equal(narrated.length, 1);
  assert.equal(narrated[0].kind, 'query');
  assert.equal(narrated[0].error, undefined);
});

// ---------------------------------------------------------------------------
// #1102: query_metric gains an optional generic `params` field, so a
// non-canonical configured source (e.g. `coralogix/query`) is actually
// queryable — the model has somewhere to put a free-form request (a DataPrime
// query string, a time range, ...) instead of only ever naming a fixed
// resource key. `params` is passed straight through to `ports.data.query`,
// which live-data.ts's ALREADY-BUILT generic route consumes; nothing here
// changes what counts as in-scope.
// ---------------------------------------------------------------------------

function ctxWithGenericResource(resource, source = 'coralogix') {
  return { scope: { sources: [source], operations: ['query'], resources: [resource] } };
}

test('#1102: query_metric accepts a request with no params (schema is backward compatible)', async () => {
  let received;
  const ports = {
    data: { query: async (_ctx, i) => { received = i; return { source: 'cloudwatch', operation: 'getMetricStatistics', params: {}, fetchedAt: 'now', raw: {} }; } },
    narrate: () => {}, finding: () => {}, hypothesis: () => {}, widget: () => {}, proposal: () => {},
  };
  const [, , queryMetric] = buildTools(ctxWithScope('cloudfront/5xxErrorRate'), ports);
  await queryMetric.invoke({ source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'cloudfront/5xxErrorRate' });

  assert.equal(received.params, undefined);
});

test('#1102: query_metric passes a supplied `params` object through to ports.data.query verbatim', async () => {
  let received;
  const ports = {
    data: { query: async (_ctx, i) => { received = i; return { source: 'coralogix', operation: 'query', params: {}, fetchedAt: 'now', raw: {} }; } },
    narrate: () => {}, finding: () => {}, hypothesis: () => {}, widget: () => {}, proposal: () => {},
  };
  const [, , queryMetric] = buildTools(ctxWithGenericResource('coralogix/query'), ports);
  await queryMetric.invoke({
    source: 'coralogix',
    operation: 'query',
    resource: 'coralogix/query',
    params: { query: 'source logs | limit 5', syntax: 'dataprime' },
  });

  assert.deepEqual(received.params, { query: 'source logs | limit 5', syntax: 'dataprime' });
});

test('#1102 (security): supplying `params` cannot bypass the scope check — an out-of-scope resource is still DENIED and ports.data.query is never called', async () => {
  let queried = false;
  const ports = {
    data: { query: async () => { queried = true; return {}; } },
    narrate: () => {}, finding: () => {}, hypothesis: () => {}, widget: () => {}, proposal: () => {},
  };
  const [, , queryMetric] = buildTools(ctxWithGenericResource('coralogix/query'), ports);
  const result = await queryMetric.invoke({
    source: 'datadog', // not the scoped 'coralogix' source
    operation: 'query',
    resource: 'datadog/query',
    params: { query: 'avg:x{*}' },
  });

  assert.match(result, /^DENIED:/);
  assert.equal(queried, false);
});
