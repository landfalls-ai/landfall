// tools.test.mjs — feature-004 debt: the tool set is READ/PROPOSE-only (T026, no
// write/execute tool — Constitution V) and the widget codegen produces a valid,
// engine-shaped spec (T019). Runs under `node --test` (ESM-native).
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOL_NAMES, buildTools } from '../src/tools.mjs';
import { buildWidgetSpec } from '../src/codegen.mjs';

/** Any tool name or description implying a state-changing / external write. */
const FORBIDDEN = /write|execute|exec|delete|remove|put|create|update|mutate|apply|deploy|rollback|scale|restart/i;

/** One capability-catalog entry (079 scope shape), descriptor docs included. */
const cap = (source, ops, extra = {}) => ({
  source,
  operations: ops.map((operation) => ({ operation, description: `${operation} (test)`, params: {} })),
  ...extra,
});

/**
 * The tools as the MODEL actually receives them. Ports are inert stubs — nothing
 * here calls a callback; the assertions below are about which tools exist at all.
 */
function actualTools() {
  const ctx = {
    scope: {
      capabilities: [cap('cloudwatch', ['getMetricStatistics', 'filterLogEvents'])],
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
    orgMemory: { query: async () => ({ entries: [] }) },
  };
  return buildTools(ctx, ports);
}

test('T026 zero-write: the tool set has NO write/execute tool (agents propose, never execute)', () => {
  // exactly the known capability-scoped set
  assert.deepEqual([...TOOL_NAMES].sort(), [
    'add_widget', 'discover_log_groups', 'discover_metrics', 'post_finding',
    'propose_remediation', 'query_metric', 'query_org_memory', 'raise_hypothesis', 'read_room_activity',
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
  const ctx = { scope: { capabilities: [cap('cloudwatch', ['getMetricData'])], resources: ['cloudfront/5xxErrorRate'] } };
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
  const ctx = { scope: { capabilities: [cap('cloudwatch', ['getMetricData'])], resources: ['cloudfront/5xxErrorRate'] } };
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
  const ctx = { scope: { capabilities: [cap('cloudwatch', ['filterLogEvents'])], resources: ['eu-west-1/logs'] } };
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
  return { scope: { capabilities: [cap('cloudwatch', ['getMetricStatistics'])], resources: [resource] } };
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
  return { scope: { capabilities: [cap(source, ['query'])], resources: [resource] } };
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

// ---------------------------------------------------------------------------
// 079 (T007, issue #1156) — connection/account addressing, full denial
// narration, and provider-neutral tool guidance.
// ---------------------------------------------------------------------------

test('079: query_metric forwards optional connection/account to the data port (and omits them when absent)', async () => {
  let received;
  const ports = {
    data: { query: async (_ctx, i) => { received = i; return { source: 'cloudwatch', operation: 'getMetricStatistics', params: {}, fetchedAt: 'now', raw: {} }; } },
    narrate: () => {}, finding: () => {}, hypothesis: () => {}, widget: () => {}, proposal: () => {},
  };
  const [, , queryMetric] = buildTools(ctxWithScope('cloudfront/5xxErrorRate'), ports);

  await queryMetric.invoke({
    source: 'cloudwatch',
    operation: 'getMetricStatistics',
    resource: 'cloudfront/5xxErrorRate',
    connection: 'landfall-aws',
    account: '111122223333',
  });
  assert.equal(received.connection, 'landfall-aws');
  assert.equal(received.account, '111122223333');

  await queryMetric.invoke({ source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'cloudfront/5xxErrorRate' });
  assert.equal(received.connection, undefined);
  assert.equal(received.account, undefined);
});

test('079 (#1156): a DENIED query narrates the FULL attempted triple — source, operation and resource', async () => {
  const narrated = [];
  const ports = {
    data: { query: async () => ({}) },
    narrate: (e) => narrated.push(e),
    finding: () => {}, hypothesis: () => {}, widget: () => {}, proposal: () => {},
  };
  const [, , queryMetric] = buildTools(ctxWithGenericResource('coralogix/query'), ports);
  await queryMetric.invoke({
    source: 'coralogix',
    operation: 'listMetrics', // another source's verb — the live #1156 false-allow shape
    resource: 'coralogix/query',
  });

  assert.equal(narrated.length, 1);
  assert.equal(narrated[0].kind, 'denied');
  assert.equal(narrated[0].source, 'coralogix');
  assert.equal(narrated[0].operation, 'listMetrics');
  assert.equal(narrated[0].resource, 'coralogix/query');
});

test('079 pairing at the tool layer: one source\'s operation aimed at another source is DENIED and the port is never called', async () => {
  let queried = false;
  const ports = {
    data: { query: async () => { queried = true; return {}; } },
    narrate: () => {}, finding: () => {}, hypothesis: () => {}, widget: () => {}, proposal: () => {},
  };
  const ctx = {
    scope: {
      capabilities: [cap('cloudwatch', ['getMetricStatistics']), cap('coralogix', ['query'])],
      resources: ['cloudfront/5xxErrorRate', 'coralogix/query'],
    },
  };
  const [, , queryMetric] = buildTools(ctx, ports);

  // Every FIELD is in the catalog somewhere — only the pairing is wrong. The old
  // flat union allowed exactly this, and the plugin then threw unknown-operation.
  const result = await queryMetric.invoke({
    source: 'coralogix',
    operation: 'getMetricStatistics',
    resource: 'coralogix/query',
  });
  assert.match(result, /^DENIED:/);
  assert.equal(queried, false);
});

test('079 (FR-004): query_metric\'s schema text names no concrete provider operation as the general example', () => {
  const queryMetric = actualTools().find((t) => t.name === 'query_metric');
  const text = JSON.stringify(queryMetric.toolSpec ?? queryMetric);
  // The old description steered every model toward CloudWatch's vocabulary
  // ('e.g. getMetricStatistics | filterLogEvents') — provider examples belong in
  // each capability's own description in the opening prompt, never in the
  // general tool schema.
  assert.doesNotMatch(text, /getMetricStatistics/);
  assert.doesNotMatch(text, /filterLogEvents/);
  assert.doesNotMatch(text, /datadog|coralogix|cloudwatch/i);
});

// ---------------------------------------------------------------------------
// Grandbo epic (research.md R4): query_org_memory — fixes the previously-dead
// ports.orgMemory.query wiring. Read-only, best-effort, never a new failure
// mode (FR-008).
// ---------------------------------------------------------------------------

test('Grandbo/R4: query_org_memory passes ctx + topic through to ports.orgMemory.query and returns its result verbatim', async () => {
  let received;
  const entries = [{ subjectKey: 'checkout', title: 'Checkout flakiness', summary: 'x', confidence: 'established', sourceIncidentIds: ['inc-1'] }];
  const ports = {
    data: { query: async () => ({}) },
    narrate: () => {}, finding: () => {}, hypothesis: () => {}, widget: () => {}, proposal: () => {},
    orgMemory: { query: async (c, topic) => { received = { c, topic }; return { entries }; } },
  };
  const ctx = ctxWithScope('cloudfront/5xxErrorRate');
  const queryOrgMemory = buildTools(ctx, ports).find((t) => t.name === 'query_org_memory');

  const result = await queryOrgMemory.invoke({ topic: 'checkout timeouts' });

  assert.equal(received.c, ctx);
  assert.equal(received.topic, 'checkout timeouts');
  assert.deepEqual(JSON.parse(result), { entries });
});

test('Grandbo/R4: query_org_memory degrades to an empty result, never a thrown error, when ports.orgMemory is absent', async () => {
  const ports = {
    data: { query: async () => ({}) },
    narrate: () => {}, finding: () => {}, hypothesis: () => {}, widget: () => {}, proposal: () => {},
    // no `orgMemory` key at all — the fixture/eval scenario path, or any
    // caller that predates this port (mirrors ports.room's own `if
    // (!ports.room)` guard in read_room_activity above).
  };
  const queryOrgMemory = buildTools(ctxWithScope('cloudfront/5xxErrorRate'), ports).find((t) => t.name === 'query_org_memory');

  const result = await queryOrgMemory.invoke({ topic: 'anything' });

  assert.deepEqual(JSON.parse(result), { entries: [] });
});

test('Grandbo/R4: query_org_memory is appended last — every existing positional destructure (index 2 = query_metric) is unaffected', () => {
  const names = actualTools().map((t) => t.name);
  assert.equal(names[2], 'query_metric');
  assert.equal(names[names.length - 1], 'query_org_memory');
});

// ---------------------------------------------------------------------------
// Feature 20260819 follow-up (closes research.md D4's documented gap):
// post_finding's optional codeRef + snippet fields — lets the live agent
// (both a full investigation and a directed chat reply, since both share
// buildTools verbatim) produce a codeFinding canvas widget itself, instead
// of a code-level finding only ever being describable as chat prose.
// ---------------------------------------------------------------------------

const CODE_REF_INPUT = { owner: 'acme', repo: 'checkout', ref: 'a1b2c3d', path: 'src/checkout.ts', lineStart: 41, lineEnd: 43 };
const SNIPPET_INPUT = { lines: ['const x = 1;', 'const y = 2;', 'return x + y;'], startLine: 41 };

test('post_finding with codeRef + snippet: ports.finding receives a real, provider-stamped codeRef with a server-computed permalink', async () => {
  let received;
  const ports = {
    data: { query: async () => ({}) },
    narrate: () => {}, finding: (f) => { received = f; }, hypothesis: () => {}, widget: () => {}, proposal: () => {},
  };
  const postFinding = buildTools(ctxWithScope('github/query'), ports).find((t) => t.name === 'post_finding');

  const result = await postFinding.invoke({ text: 'missing expiration check', resource: 'github/query', codeRef: CODE_REF_INPUT, snippet: SNIPPET_INPUT });

  assert.match(result, /code-finding widget/);
  assert.equal(received.text, 'missing expiration check');
  assert.deepEqual(received.snippet, SNIPPET_INPUT);
  assert.equal(received.codeRef.provider, 'github');
  assert.equal(received.codeRef.owner, 'acme');
  assert.equal(received.codeRef.permalink, 'https://github.com/acme/checkout/blob/a1b2c3d/src/checkout.ts#L41-L43');
});

test('post_finding without codeRef/snippet: unchanged text-only finding, no codeRef/snippet field at all', async () => {
  let received;
  const ports = {
    data: { query: async () => ({}) },
    narrate: () => {}, finding: (f) => { received = f; }, hypothesis: () => {}, widget: () => {}, proposal: () => {},
  };
  const postFinding = buildTools(ctxWithScope('cloudfront/5xxErrorRate'), ports).find((t) => t.name === 'post_finding');

  const result = await postFinding.invoke({ text: 'error rate spiked', resource: 'cloudfront/5xxErrorRate' });

  assert.equal(result, 'ok');
  assert.deepEqual(received, { text: 'error rate spiked', resource: 'cloudfront/5xxErrorRate' });
  assert.ok(!('codeRef' in received));
  assert.ok(!('snippet' in received));
});

test('post_finding rejects codeRef given without snippet (and vice versa) rather than posting a finding the model thinks became a widget', async () => {
  let called = false;
  const ports = {
    data: { query: async () => ({}) },
    narrate: () => {}, finding: () => { called = true; }, hypothesis: () => {}, widget: () => {}, proposal: () => {},
  };
  const postFinding = buildTools(ctxWithScope('github/query'), ports).find((t) => t.name === 'post_finding');

  const onlyCodeRef = await postFinding.invoke({ text: 'x', resource: 'github/query', codeRef: CODE_REF_INPUT });
  const onlySnippet = await postFinding.invoke({ text: 'x', resource: 'github/query', snippet: SNIPPET_INPUT });

  assert.match(onlyCodeRef, /^REJECTED:/);
  assert.match(onlySnippet, /^REJECTED:/);
  assert.equal(called, false);
});

test('post_finding still enforces the pre-existing scoped-resource guard for a codeRef finding', async () => {
  let called = false;
  const ports = {
    data: { query: async () => ({}) },
    narrate: () => {}, finding: () => { called = true; }, hypothesis: () => {}, widget: () => {}, proposal: () => {},
  };
  const postFinding = buildTools(ctxWithScope('github/query'), ports).find((t) => t.name === 'post_finding');

  const result = await postFinding.invoke({ text: 'x', resource: 'not-in-scope', codeRef: CODE_REF_INPUT, snippet: SNIPPET_INPUT });

  assert.match(result, /^REJECTED:/);
  assert.equal(called, false);
});
