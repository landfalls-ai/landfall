// tools.test.mjs — feature-004 debt: the tool set is READ/PROPOSE-only (T026, no
// write/execute tool — Constitution V) and the widget codegen produces a valid,
// engine-shaped spec (T019). Runs under `node --test` (ESM-native).
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOL_NAMES, STEP_TEXT_MAX, buildTools, stepTextFor } from '../src/tools.mjs';
import { buildWidgetSpec } from '../src/codegen.mjs';

/**
 * specs/20260921-101054-war-room-chat-context (T024): every working tool now
 * narrates one `{ kind: 'step' }` line BEFORE its read narration. The read-side
 * assertions below are about the read kinds (query / query-failed / denied), so
 * they look at the narrated stream with the step lines filtered out.
 */
const reads = (narrated) => narrated.filter((e) => e.kind !== 'step');
const steps = (narrated) => narrated.filter((e) => e.kind === 'step');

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
    'add_widget', 'check_widget_status', 'describe_widget_types', 'discover_log_groups', 'discover_metrics', 'post_finding',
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

  assert.equal(reads(narrated).length, 1);
  assert.equal(reads(narrated)[0].kind, 'query-failed');
  assert.equal(reads(narrated)[0].resource, 'cloudfront/errorlogs');
  assert.equal(reads(narrated)[0].error, 'deserialization error and non-existent log group');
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

  assert.equal(reads(narrated)[0].kind, 'query-failed');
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

  assert.equal(reads(narrated).length, 1);
  assert.equal(reads(narrated)[0].kind, 'query');
  assert.equal(reads(narrated)[0].error, undefined);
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

  assert.equal(reads(narrated).length, 1);
  assert.equal(reads(narrated)[0].kind, 'denied');
  assert.equal(reads(narrated)[0].source, 'coralogix');
  assert.equal(reads(narrated)[0].operation, 'listMetrics');
  assert.equal(reads(narrated)[0].resource, 'coralogix/query');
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

test('Grandbo/R4: query_org_memory is appended after the original 8 — every existing positional destructure (index 2 = query_metric) is unaffected', () => {
  const names = actualTools().map((t) => t.name);
  assert.equal(names[2], 'query_metric');
  assert.equal(names[8], 'query_org_memory');
});

// 20260822-beacon-core-loop-hardening (Story 2/S8): check_widget_status is appended
// AFTER query_org_memory (index 9) for the same positional-stability reason — it does
// not shift any existing index, including query_org_memory's own (still 8).
test('20260822-beacon-core-loop-hardening: check_widget_status is appended last, after query_org_memory, without shifting any existing index', () => {
  const names = actualTools().map((t) => t.name);
  assert.equal(names[2], 'query_metric');
  assert.equal(names[8], 'query_org_memory');
  assert.equal(names[9], 'check_widget_status');
  // 20260904-130050: describe_widget_types is appended after it, same rule.
  assert.equal(names[names.length - 1], 'describe_widget_types');
  assert.equal(names.length, 11);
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

  assert.match(result, /^ok/);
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

// ---------------------------------------------------------------------------
// 20260822-beacon-core-loop-hardening — Story 2 (research.md R2/R2a): add_widget
// no longer reports "created" unconditionally; check_widget_status reports the
// real, tracked outcome; bounded retry varies its approach and stops on a
// structurally-unresolvable (stage:'scope') failure.
// ---------------------------------------------------------------------------

const WIDGET_INPUT = { widgetType: 'chart', title: 't', resource: 'cloudfront/5xxErrorRate', transform: 'passthrough', rationale: 'r' };

function widgetPorts(widgetImpl) {
  return {
    data: { query: async () => ({}) },
    narrate: () => {}, finding: () => {}, hypothesis: () => {}, proposal: () => {},
    widget: widgetImpl,
  };
}

test('add_widget: reports an honest "requested" message, never the old unconditional "created", and never blocks on the real build', async () => {
  let resolveWidget;
  const widget = () => new Promise((resolve) => { resolveWidget = resolve; }); // never resolves during this test
  const addWidget = buildTools(ctxWithScope('cloudfront/5xxErrorRate'), widgetPorts(widget)).find((t) => t.name === 'add_widget');

  const result = await addWidget.invoke(WIDGET_INPUT);

  assert.doesNotMatch(result, /created/i);
  assert.match(result, /requested/i);
  assert.match(result, /check_widget_status/);
  void resolveWidget; // never called — proves the tool call itself didn't await it
});

test('check_widget_status: never-attempted, then pending, then the real recorded outcome once the build settles', async () => {
  let settle;
  const widget = () => new Promise((resolve) => { settle = resolve; });
  const tools = buildTools(ctxWithScope('cloudfront/5xxErrorRate'), widgetPorts(widget));
  const addWidget = tools.find((t) => t.name === 'add_widget');
  const checkStatus = tools.find((t) => t.name === 'check_widget_status');

  const never = JSON.parse(await checkStatus.invoke({ resource: 'cloudfront/5xxErrorRate' }));
  assert.equal(never.status, 'never-attempted');

  await addWidget.invoke(WIDGET_INPUT);
  const pending = JSON.parse(await checkStatus.invoke({ resource: 'cloudfront/5xxErrorRate' }));
  assert.equal(pending.status, 'pending');

  settle({ ok: true });
  await Promise.resolve().then(() => Promise.resolve()); // let the .then() microtask land
  const ok = JSON.parse(await checkStatus.invoke({ resource: 'cloudfront/5xxErrorRate' }));
  assert.equal(ok.status, 'ok');
});

test('add_widget: a stage:"scope" failure is never retried — rejected immediately on the next attempt, no attempt spent', async () => {
  const widget = async () => ({ ok: false, stage: 'scope', error: 'no such resource' });
  const tools = buildTools(ctxWithScope('cloudfront/5xxErrorRate'), widgetPorts(widget));
  const addWidget = tools.find((t) => t.name === 'add_widget');
  const checkStatus = tools.find((t) => t.name === 'check_widget_status');

  await addWidget.invoke(WIDGET_INPUT);
  await Promise.resolve().then(() => Promise.resolve());
  const afterFirst = JSON.parse(await checkStatus.invoke({ resource: 'cloudfront/5xxErrorRate' }));
  assert.equal(afterFirst.status, 'failed');
  assert.equal(afterFirst.stage, 'scope');

  const second = await addWidget.invoke({ ...WIDGET_INPUT, widgetType: 'stat', transform: 'last-value' });
  assert.match(second, /^REJECTED:/);
  assert.match(second, /no possible widget rendering/);

  const afterSecond = JSON.parse(await checkStatus.invoke({ resource: 'cloudfront/5xxErrorRate' }));
  assert.equal(afterSecond.attempts, 1, 'the rejected second call must not have spent another attempt');
});

test('add_widget: a build-stage failure IS retried with a genuinely different approach, up to the bound, then rejected', async () => {
  let calls = 0;
  const widget = async () => {
    calls += 1;
    return { ok: false, stage: 'build', error: `attempt ${calls}` };
  };
  const tools = buildTools(ctxWithScope('cloudfront/5xxErrorRate'), widgetPorts(widget));
  const addWidget = tools.find((t) => t.name === 'add_widget');

  const first = await addWidget.invoke(WIDGET_INPUT);
  assert.match(first, /requested/i);
  await Promise.resolve().then(() => Promise.resolve());

  const identicalRetry = await addWidget.invoke(WIDGET_INPUT); // same widgetType/transform
  assert.match(identicalRetry, /^REJECTED:.*identical retry/i);

  const secondVaried = await addWidget.invoke({ ...WIDGET_INPUT, widgetType: 'stat', transform: 'last-value' });
  assert.match(secondVaried, /requested/i);
  await Promise.resolve().then(() => Promise.resolve());

  const thirdVaried = await addWidget.invoke({ ...WIDGET_INPUT, widgetType: 'table', transform: 'rate' });
  assert.match(thirdVaried, /requested/i);
  await Promise.resolve().then(() => Promise.resolve());

  const fourth = await addWidget.invoke({ ...WIDGET_INPUT, widgetType: 'logView', transform: 'clamp-negative' });
  assert.match(fourth, /^REJECTED:.*already attempted this resource 3 times/i);
  assert.equal(calls, 3, 'the 4th call must not have reached the port at all');
});

// ---------------------------------------------------------------------------
// 20260822-beacon-core-loop-hardening — Story 3 (research.md R3): org-memory
// consultation is enforced (self-satisfying, not reject-and-hope) and narrated.
// ---------------------------------------------------------------------------

test('raise_hypothesis: self-satisfies the org-memory guard on first call when the model never called query_org_memory itself', async () => {
  const orgMemoryCalls = [];
  const narrated = [];
  let hypothesisPosted = null;
  const ports = {
    data: { query: async () => ({}) },
    narrate: (e) => narrated.push(e),
    finding: () => {}, widget: () => {}, proposal: () => {},
    hypothesis: (h) => { hypothesisPosted = h; },
    orgMemory: { query: async (_c, topic) => { orgMemoryCalls.push(topic); return { entries: [] }; } },
  };
  const raiseHypothesis = buildTools(ctxWithScope('cloudfront/5xxErrorRate'), ports).find((t) => t.name === 'raise_hypothesis');

  const result = await raiseHypothesis.invoke({ statement: 'a leaked connection pool', confidence: 0.8, evidence: ['cloudfront/5xxErrorRate'] });

  assert.match(result, /^ok/);
  assert.deepEqual(orgMemoryCalls, ['a leaked connection pool'], 'the guard must consult org memory itself, using the statement as topic, when the model skipped it');
  assert.ok(hypothesisPosted, 'the hypothesis must still be posted — no rejection, no stall');
  assert.equal(reads(narrated).length, 1);
  assert.equal(reads(narrated)[0].kind, 'query');
  assert.equal(reads(narrated)[0].source, 'org-memory', 'the consultation must become a real, observable timeline event');
});

test('raise_hypothesis: does NOT re-consult when the model already called query_org_memory itself this run', async () => {
  const orgMemoryCalls = [];
  let hypothesisPosted = null;
  const ports = {
    data: { query: async () => ({}) },
    narrate: () => {}, finding: () => {}, widget: () => {}, proposal: () => {},
    hypothesis: (h) => { hypothesisPosted = h; },
    orgMemory: { query: async (_c, topic) => { orgMemoryCalls.push(topic); return { entries: [] }; } },
  };
  const tools = buildTools(ctxWithScope('cloudfront/5xxErrorRate'), ports);
  const queryOrgMemory = tools.find((t) => t.name === 'query_org_memory');
  const raiseHypothesis = tools.find((t) => t.name === 'raise_hypothesis');

  await queryOrgMemory.invoke({ topic: 'a deliberately chosen topic' });
  await raiseHypothesis.invoke({ statement: 'a leaked connection pool', confidence: 0.8, evidence: [] });

  assert.deepEqual(orgMemoryCalls, ['a deliberately chosen topic'], 'only the model\'s own deliberate call — the guard must not call it a second time');
  assert.ok(hypothesisPosted);
});

test('raise_hypothesis: the self-satisfying fallback still works when ports.orgMemory is entirely absent (fixture/eval path)', async () => {
  let hypothesisPosted = null;
  const ports = {
    data: { query: async () => ({}) },
    narrate: () => {}, finding: () => {}, widget: () => {}, proposal: () => {},
    hypothesis: (h) => { hypothesisPosted = h; },
    // no orgMemory key at all
  };
  const raiseHypothesis = buildTools(ctxWithScope('cloudfront/5xxErrorRate'), ports).find((t) => t.name === 'raise_hypothesis');

  const result = await raiseHypothesis.invoke({ statement: 'x', confidence: 0.5, evidence: [] });

  assert.match(result, /^ok/);
  assert.ok(hypothesisPosted, 'must never stall just because org memory is unavailable');
});

// ---------------------------------------------------------------------------
// 20260904-130050 (canvas widgets v3): the widget API carries the read; scope is
// checked on the EFFECTIVE triple; several widgets can share one resource.
// ---------------------------------------------------------------------------

function ctxV3() {
  return {
    incidentId: 'inc-9',
    scope: { capabilities: [cap('cloudwatch', ['getMetricStatistics', 'getMetricData'])], resources: ['cloudwatch/query'] },
    widgetCatalog: [
      { type: 'chart', label: 'Time series', purpose: 'p', bestFor: ['a'], dataShape: '{}', options: { queryBacked: true } },
      { type: 'geo', label: 'World map', purpose: 'p', bestFor: ['a'], dataShape: '{}', options: { queryBacked: true } },
      { type: 'codeFinding', label: 'Code finding', purpose: 'p', bestFor: ['a'], dataShape: '{}', options: { queryBacked: false } },
    ],
  };
}

test('add_widget (v3): the read rides into the spec — source, operation, params, connection, account, window, groupBy', async () => {
  const specs = [];
  const tools = buildTools(ctxV3(), widgetPorts(async (s) => { specs.push(s); return { ok: true }; }));
  const addWidget = tools.find((t) => t.name === 'add_widget');
  const out = await addWidget.invoke({
    widgetType: 'geo', title: '5xx by region', source: 'cloudwatch', operation: 'getMetricData', resource: 'cloudwatch/query',
    params: { MetricDataQueries: [{ Id: 'r0' }] }, connection: 'aws-org', account: '222233334444', window: { lookback: '30m' }, groupBy: 'Region', rationale: 'r',
  });
  assert.match(out, /requested/);
  assert.equal(specs.length, 1);
  assert.deepEqual(specs[0].request.query, { source: 'cloudwatch', operation: 'getMetricData', resource: 'cloudwatch/query', params: { MetricDataQueries: [{ Id: 'r0' }] }, connection: 'aws-org', account: '222233334444' });
  assert.deepEqual(specs[0].request.window, { lookback: '30m' });
  assert.equal(specs[0].request.groupBy, 'Region');
  assert.equal(specs[0].type, 'geo');
});

test('add_widget (v3): omitting source or operation cannot smuggle an out-of-scope pairing — the effective triple is checked', async () => {
  const specs = [];
  const tools = buildTools(ctxV3(), widgetPorts(async (s) => { specs.push(s); return { ok: true }; }));
  const addWidget = tools.find((t) => t.name === 'add_widget');
  const noSource = await addWidget.invoke({ widgetType: 'chart', title: 't', operation: 'DeleteLogGroup', resource: 'cloudwatch/query', rationale: 'r' });
  assert.match(noSource, /^REJECTED:.*outside this incident's scope/);
  const badSource = await addWidget.invoke({ widgetType: 'chart', title: 't2', source: 'datadog', resource: 'cloudwatch/query', rationale: 'r' });
  assert.match(badSource, /^REJECTED:/);
  assert.equal(specs.length, 0, 'nothing reached the port');
});

test('add_widget (v3): a chart and a map from ONE resource are two widgets with their own status', async () => {
  const outcomes = new Map();
  const tools = buildTools(ctxV3(), widgetPorts(async (s) => outcomes.get(s.widgetId) ?? { ok: true }));
  const addWidget = tools.find((t) => t.name === 'add_widget');
  const checkStatus = tools.find((t) => t.name === 'check_widget_status');
  const a = await addWidget.invoke({ widgetType: 'chart', title: '5xx by region', source: 'cloudwatch', operation: 'getMetricData', resource: 'cloudwatch/query', rationale: 'r' });
  const idA = /widget (w-[a-z0-9-]+)/.exec(a)[1];
  await Promise.resolve().then(() => Promise.resolve());
  outcomes.set('pending-marker', true);
  const b = await addWidget.invoke({ widgetType: 'geo', title: '5xx map', source: 'cloudwatch', operation: 'getMetricData', resource: 'cloudwatch/query', groupBy: 'Region', rationale: 'r' });
  const idB = /widget (w-[a-z0-9-]+)/.exec(b)[1];
  assert.notEqual(idA, idB);
  await Promise.resolve().then(() => Promise.resolve());
  const statusA = JSON.parse(await checkStatus.invoke({ widgetId: idA }));
  const statusB = JSON.parse(await checkStatus.invoke({ widgetId: idB }));
  assert.equal(statusA.widgetId, idA);
  assert.equal(statusB.widgetId, idB);
  assert.equal(statusA.status, 'ok');
  assert.equal(statusB.status, 'ok');
  const byResource = JSON.parse(await checkStatus.invoke({ resource: 'cloudwatch/query' }));
  assert.equal(byResource.widgetId, idB, 'by resource answers for the latest widget on it');
});

test('add_widget (v3): a chart and a map from the SAME title and read are two widgets', async () => {
  const ids = [];
  const tools = buildTools(ctxV3(), widgetPorts(async (s) => { ids.push(s.widgetId); return { ok: true }; }));
  const addWidget = tools.find((t) => t.name === 'add_widget');
  const read = { title: '5xx by region', source: 'cloudwatch', operation: 'getMetricData', resource: 'cloudwatch/query', groupBy: 'Region', rationale: 'r' };
  await addWidget.invoke({ ...read, widgetType: 'chart' });
  await addWidget.invoke({ ...read, widgetType: 'geo' });
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
});

test('add_widget (v3): the widget id is scoped to the incident so two rooms never share a module', async () => {
  const ids = [];
  for (const incidentId of ['inc-1', 'inc-2']) {
    const ctx = { ...ctxV3(), incidentId };
    const tools = buildTools(ctx, widgetPorts(async (s) => { ids.push(s.widgetId); return { ok: true }; }));
    await tools.find((t) => t.name === 'add_widget').invoke({ widgetType: 'chart', title: '5xx error rate', source: 'cloudwatch', operation: 'getMetricData', resource: 'cloudwatch/query', rationale: 'r' });
  }
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
});

test('describe_widget_types (v3): returns the injected catalog; the fallback list floors an empty one', async () => {
  const tools = buildTools(ctxV3(), widgetPorts(async () => ({ ok: true })));
  const described = JSON.parse(await tools.find((t) => t.name === 'describe_widget_types').invoke({}));
  assert.deepEqual(described.types.map((t) => t.type), ['chart', 'geo', 'codeFinding']);
  const emptyCtx = { ...ctxV3(), widgetCatalog: [{ type: 'codeFinding', options: { queryBacked: false } }] };
  const addWidget = buildTools(emptyCtx, widgetPorts(async () => ({ ok: true }))).find((t) => t.name === 'add_widget');
  const out = await addWidget.invoke({ widgetType: 'chart', title: 't', source: 'cloudwatch', operation: 'getMetricData', resource: 'cloudwatch/query', rationale: 'r' });
  assert.match(out, /requested/);
});

// ---------------------------------------------------------------------------
// 20260906-204144-data-source-sdk (T036): discover_metrics / discover_log_groups speak KINDS.
// They call ports.metrics.list / ports.logs.streams, never a provider operation name, and
// are guarded by canDiscoverKind on the descriptor kinds the source itself declared.
// ---------------------------------------------------------------------------

const kindedCap = (source, ops) => ({
  source,
  operations: ops.map(([operation, kind]) => ({ operation, kind, description: `${operation} (test)`, params: {} })),
});

function kindedCtx() {
  return {
    scope: {
      capabilities: [
        kindedCap('prometheus', [['listMetrics', 'metrics'], ['rangeQuery', 'metrics']]),
        kindedCap('loki', [['listLabels', 'logs'], ['queryRange', 'logs']]),
      ],
      resources: ['prometheus/query', 'loki/query'],
    },
  };
}

function toolsByName(ctx, ports) {
  const tools = buildTools(ctx, { finding: () => {}, hypothesis: () => {}, widget: () => {}, proposal: () => {}, ...ports });
  return Object.fromEntries(tools.map((t) => [t.name, t]));
}

test('T036: discover_metrics routes to ports.metrics.list with source/namespace/connection/account and narrates the native operation the plugin ran', async () => {
  const received = [];
  const narrated = [];
  const ports = {
    data: { query: async () => { throw new Error('data port must not be used for kind discovery'); } },
    metrics: { list: async (_c, i) => { received.push(i); return { source: i.source, operation: 'listMetrics', params: {}, raw: { status: 'success', data: ['up'] } }; } },
    narrate: (e) => narrated.push(e),
  };
  const { discover_metrics } = toolsByName(kindedCtx(), ports);
  const out = await discover_metrics.invoke({ source: 'prometheus', namespace: 'ns', connection: 'main', account: '111' });

  assert.deepEqual(received, [{ source: 'prometheus', namespace: 'ns', connection: 'main', account: '111' }]);
  assert.deepEqual(JSON.parse(out).raw, { status: 'success', data: ['up'] });
  assert.deepEqual(reads(narrated), [{ kind: 'query', source: 'prometheus', operation: 'listMetrics', resource: '(discovery)' }]);
});

test('T036: discover_log_groups routes to ports.logs.streams with the prefix; no CloudWatch name is involved', async () => {
  const received = [];
  const ports = {
    data: { query: async () => ({}) },
    logs: { streams: async (_c, i) => { received.push(i); return { source: i.source, operation: 'listLabels', params: {}, raw: { data: ['app'] } }; } },
    narrate: () => {},
  };
  const { discover_log_groups } = toolsByName(kindedCtx(), ports);
  const out = await discover_log_groups.invoke({ source: 'loki', prefix: 'app' });

  assert.deepEqual(received, [{ source: 'loki', prefix: 'app' }]);
  assert.deepEqual(JSON.parse(out).raw, { data: ['app'] });
  assert.doesNotMatch(JSON.stringify(received), /describeLogGroups|logGroupNamePrefix/);
});

test('T036: a source that declares no descriptor of the kind is DENIED at the guard, before the port', async () => {
  let called = false;
  const narrated = [];
  const ports = {
    data: { query: async () => ({}) },
    metrics: { list: async () => { called = true; return {}; } },
    logs: { streams: async () => { called = true; return {}; } },
    narrate: (e) => narrated.push(e),
  };
  const { discover_metrics, discover_log_groups } = toolsByName(kindedCtx(), ports);

  assert.equal(await discover_metrics.invoke({ source: 'loki' }), "DENIED: discovery loki/metrics.list is outside this incident's scope.");
  assert.equal(await discover_log_groups.invoke({ source: 'prometheus' }), "DENIED: discovery prometheus/logs.streams is outside this incident's scope.");
  assert.equal(await discover_metrics.invoke({ source: 'datadog' }), "DENIED: discovery datadog/metrics.list is outside this incident's scope.");
  assert.equal(called, false);
  assert.deepEqual(reads(narrated).map((e) => e.kind), ['denied', 'denied', 'denied']);
  assert.deepEqual(reads(narrated)[0], { kind: 'denied', source: 'loki', operation: 'metrics.list', resource: '(discovery)' });
});

test('T036: a port refusal (kind-not-declared / not-configured) is returned verbatim and narrated as query-failed', async () => {
  const narrated = [];
  const ports = {
    data: { query: async () => ({}) },
    metrics: { list: async () => ({ error: 'kind-not-declared: prometheus declares metrics (no canonical metrics capability)' }) },
    narrate: (e) => narrated.push(e),
  };
  const { discover_metrics } = toolsByName(kindedCtx(), ports);
  const out = JSON.parse(await discover_metrics.invoke({ source: 'prometheus' }));
  assert.match(out.error, /^kind-not-declared: prometheus declares metrics/);
  assert.equal(reads(narrated)[0].kind, 'query-failed');
  assert.equal(reads(narrated)[0].operation, 'metrics.list');
});

// ---------------------------------------------------------------------------
// specs/20260921-101054-war-room-chat-context (T024, research.md R5): every
// working tool narrates one `{ kind: 'step', text }` line BEFORE its real work,
// so the room's run-progress row has a checklist to fold. Trivial tools narrate
// nothing; narration never throws into the tool; the runbook step is server-side.
// ---------------------------------------------------------------------------

test('T024: stepTextFor is pure, short, and worded per tool', () => {
  assert.equal(
    stepTextFor('query_metric', { source: 'cloudwatch', operation: 'getMetricData', resource: 'cloudfront/5xxErrorRate' }),
    'Querying cloudwatch getMetricData for cloudfront/5xxErrorRate',
  );
  assert.equal(
    stepTextFor('query_metric', { source: 'github', operation: 'getFileContents', resource: 'github/query', params: { owner: 'acme', repo: 'checkout', path: 'src/a.ts' } }),
    'Reading code acme/checkout:src/a.ts (getFileContents)',
  );
  assert.equal(stepTextFor('discover_metrics', { source: 'prometheus', namespace: 'app' }), 'Discovering metrics on prometheus in app');
  assert.equal(stepTextFor('discover_log_groups', { source: 'loki', prefix: 'api' }), 'Discovering log groups on loki matching api');
  assert.equal(stepTextFor('query_org_memory', { topic: 'checkout timeouts' }), 'Searching org memory for checkout timeouts');
  assert.equal(stepTextFor('add_widget', { widgetType: 'chart', title: '5xx by region' }), 'Adding a chart widget: 5xx by region');
  assert.equal(stepTextFor('raise_hypothesis', { statement: 'a leaked pool' }), 'Raising a hypothesis: a leaked pool');
  assert.equal(stepTextFor('propose_remediation', { description: 'roll back' }), 'Suggesting a remediation: roll back');
  assert.equal(stepTextFor('post_finding', { text: 'x', resource: 'cloudfront/5xxErrorRate' }), 'Posting a finding on cloudfront/5xxErrorRate');
  assert.equal(stepTextFor('post_finding', { text: 'x', resource: 'github/query', codeRef: CODE_REF_INPUT }), 'Posting a code finding from acme/checkout:src/checkout.ts');
  assert.equal(stepTextFor('read_room_activity', {}), 'Reading what other investigators have shared in the room');
  // trivial tools narrate nothing, and an unknown name is not a crash
  assert.equal(stepTextFor('check_widget_status', { widgetId: 'w-1' }), undefined);
  assert.equal(stepTextFor('describe_widget_types', {}), undefined);
  assert.equal(stepTextFor('nope', null), undefined);
  // the runbook step is a SERVER-side step (Phase 3); nothing here words one
  for (const name of TOOL_NAMES) assert.doesNotMatch(stepTextFor(name, {}) ?? '', /runbook/i);
});

test('T024: a step line is at most 200 chars, one line, whatever the model typed', () => {
  const text = stepTextFor('raise_hypothesis', { statement: `a\n\n  very ${'long '.repeat(80)}statement` });
  assert.ok(text.length <= STEP_TEXT_MAX, `got ${text.length}`);
  assert.doesNotMatch(text, /\n|\s{2,}/);
});

test('T024: each working tool narrates one step BEFORE its read narration; trivial tools narrate none', async () => {
  const narrated = [];
  const ports = {
    data: { query: async () => ({ raw: {} }) },
    metrics: { list: async (_c, i) => ({ source: i.source, operation: 'listMetrics', raw: {} }) },
    logs: { streams: async (_c, i) => ({ source: i.source, operation: 'listLabels', raw: {} }) },
    room: { updates: async () => [] },
    orgMemory: { query: async () => ({ entries: [] }) },
    narrate: (e) => narrated.push(e),
    widget: async () => ({ ok: true }),
  };
  const byName = toolsByName(kindedCtx(), ports);

  await byName.discover_metrics.invoke({ source: 'prometheus' });
  assert.equal(narrated[0].kind, 'step');
  assert.equal(narrated[1].kind, 'query', 'the step precedes the read narration');

  await byName.query_metric.invoke({ source: 'prometheus', operation: 'rangeQuery', resource: 'prometheus/query' });
  await byName.discover_log_groups.invoke({ source: 'loki' });
  await byName.read_room_activity.invoke({});
  await byName.query_org_memory.invoke({ topic: 't' });
  await byName.add_widget.invoke({ widgetType: 'chart', title: 't', source: 'prometheus', operation: 'rangeQuery', resource: 'prometheus/query', rationale: 'r' });
  await byName.raise_hypothesis.invoke({ statement: 's', confidence: 0.5, evidence: [] });
  await byName.post_finding.invoke({ text: 'f', resource: 'prometheus/query' });
  await byName.propose_remediation.invoke({ description: 'd', dryRunPreview: 'p' });
  assert.equal(steps(narrated).length, 9, 'one step per working tool call');
  for (const s of steps(narrated)) {
    assert.equal(typeof s.text, 'string');
    assert.ok(s.text.length > 0 && s.text.length <= STEP_TEXT_MAX);
  }

  const before = steps(narrated).length;
  await byName.check_widget_status.invoke({ resource: 'prometheus/query' });
  await byName.describe_widget_types.invoke({});
  assert.equal(steps(narrated).length, before, 'trivial tools narrate no step');
});

test('T024: a narrate port that throws on a step never turns into a tool error, and a run with no narrate port still works', async () => {
  // Throws on the step line only: the read narration after it is the pre-existing,
  // unfenced path and is not what this feature changed.
  const throwing = { data: { query: async () => ({ raw: { ok: 1 } }) }, narrate: (e) => { if (e.kind === 'step') throw new Error('host down'); } };
  const { query_metric } = toolsByName(kindedCtx(), throwing);
  const out = await query_metric.invoke({ source: 'prometheus', operation: 'rangeQuery', resource: 'prometheus/query' });
  assert.deepEqual(JSON.parse(out), { raw: { ok: 1 } });

  const silent = { data: { query: async () => ({ raw: {} }) } };
  const tools = toolsByName(kindedCtx(), silent);
  assert.match(await tools.query_org_memory.invoke({ topic: 't' }), /entries/);
});

test('T036: without kind ports wired (the fixture/eval path) discovery answers an honest error, never the data port', async () => {
  let dataCalled = false;
  const ports = { data: { query: async () => { dataCalled = true; return {}; } }, narrate: () => {} };
  const { discover_metrics } = toolsByName(kindedCtx(), ports);
  const out = JSON.parse(await discover_metrics.invoke({ source: 'prometheus' }));
  assert.match(out.error, /^discovery-unavailable: this run has no metrics\.list port/);
  assert.equal(dataCalled, false);
});

// 2026-09-29: propose_remediation is the only source of the fixes the room is
// shown as Beacon's suggestions. A durable fix carries nothing extra; a quick,
// temporary one carries its blast radius and undo in the model's own words, or
// it is not recorded (feature 027 FR-003).
test('propose_remediation: a durable fix is handed to the proposal port exactly as before', async () => {
  const received = [];
  const { propose_remediation } = toolsByName(kindedCtx(), { proposal: (p) => received.push(p) });

  const out = await propose_remediation.invoke({ description: 'Raise the pool limit.', dryRunPreview: 'Touches the web-edge config.' });

  assert.deepEqual(received, [{ description: 'Raise the pool limit.', dryRunPreview: 'Touches the web-edge config.', status: 'proposed' }]);
  assert.match(out, /^suggested/);
  assert.doesNotMatch(out, /\u2014/, 'no em dash in what the agent reads back');
});

test('propose_remediation: a temporary action carries its blast radius and undo, trimmed', async () => {
  const received = [];
  const { propose_remediation } = toolsByName(kindedCtx(), { proposal: (p) => received.push(p) });

  await propose_remediation.invoke({
    description: 'Go back to v2.3.0.',
    dryRunPreview: 'Touches the web-edge deployment.',
    temporary: true,
    blastRadius: '  Checkout traffic for about a minute. ',
    undo: ' Deploy v2.3.1 again. ',
  });

  assert.deepEqual(received, [{
    description: 'Go back to v2.3.0.',
    dryRunPreview: 'Touches the web-edge deployment.',
    status: 'proposed',
    temporary: true,
    blastRadius: 'Checkout traffic for about a minute.',
    undo: 'Deploy v2.3.1 again.',
  }]);
});

test('propose_remediation: a temporary action without its blast radius or undo is not recorded, and the model is told why', async () => {
  const received = [];
  const { propose_remediation } = toolsByName(kindedCtx(), { proposal: (p) => received.push(p) });

  const noUndo = await propose_remediation.invoke({ description: 'Go back to v2.3.0.', dryRunPreview: 'x', temporary: true, blastRadius: 'Checkout.' });
  const blankRadius = await propose_remediation.invoke({ description: 'Go back to v2.3.0.', dryRunPreview: 'x', temporary: true, blastRadius: '  ', undo: 'Redeploy.' });

  assert.deepEqual(received, []);
  for (const out of [noUndo, blankRadius]) assert.match(out, /^not recorded: a temporary action needs both blastRadius and undo/);
});

test('propose_remediation: lane fields on a durable fix are dropped (temporary is what places it)', async () => {
  const received = [];
  const { propose_remediation } = toolsByName(kindedCtx(), { proposal: (p) => received.push(p) });

  await propose_remediation.invoke({ description: 'Raise the pool limit.', dryRunPreview: 'x', temporary: false, blastRadius: 'b', undo: 'u' });

  assert.deepEqual(received, [{ description: 'Raise the pool limit.', dryRunPreview: 'x', status: 'proposed' }]);
});
