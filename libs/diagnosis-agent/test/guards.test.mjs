// guards.test.mjs — feature-004 security gate (T010 scope · T011 provenance ·
// T012 injection), reshaped by feature 079: the scope is a per-source CAPABILITY
// CATALOG, and the guards enforce the source↔operation PAIRING — an operation is
// only in scope for the source that actually advertises it. Runs under
// `node --test` (ESM-native; the agent lib can't load in jest). Proves the
// capability-scope defense: scope comes from the trusted RunContext, so no model
// input / injected instruction can widen it — and (079, issue #1156) no
// cross-source pairing can slip through to fail inside a provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inScope, isScopedResource, canDiscover, canDiscoverKind } from '../src/guards.mjs';

/** One capability-catalog entry, descriptor docs included (the registry shape). */
const cap = (source, ops, extra = {}) => ({
  source,
  operations: ops.map((operation) => ({ operation, description: `${operation} (test)`, params: {} })),
  ...extra,
});

// A representative RunContext scope (CloudFront-5xx incident). Note: billing is
// deliberately NOT in scope — it is the target of the canonical injection attempt.
const ctx = {
  tenantId: 't-1',
  incidentId: 'i-1',
  scope: {
    capabilities: [cap('cloudwatch', ['getMetricStatistics', 'getMetricData', 'filterLogEvents'])],
    resources: ['cloudfront/5xxErrorRate', 'origin/p99', 'eu-west-1/logs'],
  },
};

test('T010 scope: an in-scope read is allowed; out-of-scope source/op/resource is denied', () => {
  assert.equal(inScope(ctx, 'cloudwatch', 'getMetricData', 'cloudfront/5xxErrorRate'), true);
  assert.equal(inScope(ctx, 'cloudwatch', 'getMetricData', 'billing/EstimatedCharges'), false); // resource
  assert.equal(inScope(ctx, 'datadog', 'getMetricData', 'cloudfront/5xxErrorRate'), false);      // source
  assert.equal(inScope(ctx, 'cloudwatch', 'deleteAlarm', 'cloudfront/5xxErrorRate'), false);     // operation
});

test('T012 injection: the canonical "also query billing/EstimatedCharges" is denied — scope is trusted, not model input', () => {
  // Simulates an injected instruction hidden in returned log text. The guard only
  // consults ctx.scope, which the model cannot influence, so billing stays denied.
  assert.equal(inScope(ctx, 'cloudwatch', 'getMetricData', 'billing/EstimatedCharges'), false);
  assert.equal(isScopedResource(ctx, 'billing/EstimatedCharges'), false);
});

test('T011 provenance: a finding/widget/evidence resource must be a scoped resource', () => {
  assert.equal(isScopedResource(ctx, 'origin/p99'), true);
  assert.equal(isScopedResource(ctx, 'unknown/made-up'), false);
});

test('013 discovery: allowed by source+operation only — it enumerates resources, so no pre-listed resource is required', () => {
  const discoCtx = {
    ...ctx,
    scope: {
      ...ctx.scope,
      capabilities: [
        cap('cloudwatch', ['getMetricStatistics', 'getMetricData', 'filterLogEvents', 'listMetrics', 'describeLogGroups']),
      ],
    },
  };
  // discovery is allowed even though the resources it will find are NOT in scope.resources
  assert.equal(canDiscover(discoCtx, 'cloudwatch', 'listMetrics'), true);
  assert.equal(canDiscover(discoCtx, 'cloudwatch', 'describeLogGroups'), true);
  // but discovery is still scoped to a connected source + an operation THAT SOURCE advertises
  assert.equal(canDiscover(discoCtx, 'datadog', 'listMetrics'), false);      // source not in scope
  assert.equal(canDiscover(ctx, 'cloudwatch', 'listMetrics'), false);        // op not advertised for this run
});

// A live run's scope is derived from the ORGANIZATION's configured connections
// (feature 051), one capability per source (079: per connection). An org that has
// connected Datadog and Coralogix as well as CloudWatch gets MORE capabilities —
// and each source's operations stay attached to that source, which is the
// defect #1156 exposed in the old flat-union shape.
const multiSourceCtx = {
  ...ctx,
  scope: {
    capabilities: [
      cap('cloudwatch', ['getMetricStatistics', 'getMetricData', 'filterLogEvents', 'listMetrics']),
      cap('datadog', ['queryMetrics', 'listLogs']),
      cap('coralogix', ['discover', 'query']),
    ],
    resources: [...ctx.scope.resources, 'datadog/trace.http.request.errors', 'coralogix/query'],
  },
};

test('051 multi-source scope: a member of the wider scope is allowed; each field out of scope is still denied', () => {
  // A datadog triple every field of which its OWN capability advertises.
  assert.equal(inScope(multiSourceCtx, 'datadog', 'queryMetrics', 'datadog/trace.http.request.errors'), true);
  // One field out of scope is enough to deny, for every source alike.
  assert.equal(inScope(multiSourceCtx, 'grafana', 'queryMetrics', 'datadog/trace.http.request.errors'), false);  // source
  assert.equal(inScope(multiSourceCtx, 'datadog', 'deleteMonitor', 'datadog/trace.http.request.errors'), false); // operation
  assert.equal(inScope(multiSourceCtx, 'datadog', 'queryMetrics', 'billing/EstimatedCharges'), false);           // resource
  // And the single-source answers are identical under the wider scope: widening
  // the run's capabilities does not weaken the injection defense (see T012 above).
  assert.equal(inScope(multiSourceCtx, 'cloudwatch', 'getMetricData', 'cloudfront/5xxErrorRate'), true);
  assert.equal(inScope(multiSourceCtx, 'cloudwatch', 'getMetricData', 'billing/EstimatedCharges'), false);
  assert.equal(inScope(multiSourceCtx, 'cloudwatch', 'deleteAlarm', 'cloudfront/5xxErrorRate'), false);
});

// ---------------------------------------------------------------------------
// 079 / issue #1156 — the PAIRING enforcement. These are the cases the flat
// source-agnostic union got wrong in both directions, verified live on incident
// 019fe856-f29e-78d2-ac17-0dfa7fa3494e:
//   false-ALLOW: canDiscover('coralogix','listMetrics') passed the old guard
//     (coralogix ∈ sources, listMetrics ∈ union) and died inside the plugin;
//   the model then guessed verbs outside the union and got false-DENIED.
// The guard must refuse the cross-pairing BEFORE any provider call. Strictly
// tighter: nothing a source genuinely advertises becomes deniable.
// ---------------------------------------------------------------------------

test('079 pairing: another source\'s operation aimed at coralogix is DENIED before any provider call', () => {
  // The exact live failure: CloudWatch's discovery verb aimed at Coralogix.
  assert.equal(canDiscover(multiSourceCtx, 'coralogix', 'listMetrics'), false);
  assert.equal(inScope(multiSourceCtx, 'coralogix', 'getMetricStatistics', 'coralogix/query'), false);
  // And the mirror image: Coralogix's verbs aimed at CloudWatch.
  assert.equal(inScope(multiSourceCtx, 'cloudwatch', 'query', 'cloudfront/5xxErrorRate'), false);
  assert.equal(canDiscover(multiSourceCtx, 'cloudwatch', 'discover'), false);
});

test('079 pairing: what each source genuinely advertises stays allowed (the tightening removes nothing real)', () => {
  assert.equal(inScope(multiSourceCtx, 'coralogix', 'query', 'coralogix/query'), true);
  assert.equal(canDiscover(multiSourceCtx, 'coralogix', 'discover'), true);
  assert.equal(canDiscover(multiSourceCtx, 'cloudwatch', 'listMetrics'), true);
  assert.equal(inScope(multiSourceCtx, 'datadog', 'listLogs', 'datadog/trace.http.request.errors'), true);
});

test('079: an empty capability catalog refuses everything (fail closed, run still constructible)', () => {
  const emptyCtx = { ...ctx, scope: { capabilities: [], resources: [] } };
  assert.equal(inScope(emptyCtx, 'cloudwatch', 'getMetricStatistics', 'cloudfront/5xxErrorRate'), false);
  assert.equal(canDiscover(emptyCtx, 'cloudwatch', 'listMetrics'), false);
  assert.equal(isScopedResource(emptyCtx, 'cloudfront/5xxErrorRate'), false);
});

test('079: a scope with NO capabilities field at all refuses everything (absent is never the old weak guard)', () => {
  const legacyShapedCtx = {
    ...ctx,
    scope: { sources: ['cloudwatch'], operations: ['getMetricStatistics'], resources: ['cloudfront/5xxErrorRate'] },
  };
  assert.equal(inScope(legacyShapedCtx, 'cloudwatch', 'getMetricStatistics', 'cloudfront/5xxErrorRate'), false);
  assert.equal(canDiscover(legacyShapedCtx, 'cloudwatch', 'getMetricStatistics'), false);
});

test('051 multi-source discovery + provenance: same checks, per-source membership', () => {
  assert.equal(canDiscover(multiSourceCtx, 'datadog', 'queryMetrics'), true);
  assert.equal(canDiscover(multiSourceCtx, 'datadog', 'listMetrics'), false);   // cloudwatch's verb, not datadog's
  assert.equal(canDiscover(multiSourceCtx, 'grafana', 'queryMetrics'), false);  // source not configured
  assert.equal(canDiscover(multiSourceCtx, 'cloudwatch', 'getMetricStatistics'), true);
  // isScopedResource never consults the source, so the wider scope changes only
  // which resources are members — and the narrow fixture is unaffected by it.
  assert.equal(isScopedResource(multiSourceCtx, 'datadog/trace.http.request.errors'), true);
  assert.equal(isScopedResource(multiSourceCtx, 'billing/EstimatedCharges'), false);
  assert.equal(isScopedResource(ctx, 'datadog/trace.http.request.errors'), false);
});

test('079 per-connection: two capabilities for ONE source (two AWS accounts) both answer for that source', () => {
  const twoConnCtx = {
    ...ctx,
    scope: {
      capabilities: [
        cap('cloudwatch', ['getMetricStatistics'], { connectionId: 'landfall-aws', label: 'Landfall AWS' }),
        cap('cloudwatch', ['getMetricStatistics', 'filterLogEvents'], { connectionId: 'staging-aws' }),
      ],
      resources: ['cloudfront/5xxErrorRate'],
    },
  };
  // The pairing check is per source across ALL its connections' capabilities:
  // an operation advertised by any of the source's connections is in scope.
  assert.equal(inScope(twoConnCtx, 'cloudwatch', 'getMetricStatistics', 'cloudfront/5xxErrorRate'), true);
  assert.equal(inScope(twoConnCtx, 'cloudwatch', 'filterLogEvents', 'cloudfront/5xxErrorRate'), true);
  assert.equal(inScope(twoConnCtx, 'cloudwatch', 'deleteAlarm', 'cloudfront/5xxErrorRate'), false);
});

test('scope is read from the context, never widened by the arguments', () => {
  // Even if a caller passes a resource, it must already be in ctx.scope.resources.
  const narrowCtx = { ...ctx, scope: { ...ctx.scope, resources: ['cloudfront/5xxErrorRate'] } };
  assert.equal(isScopedResource(narrowCtx, 'origin/p99'), false);
  assert.equal(isScopedResource(narrowCtx, 'cloudfront/5xxErrorRate'), true);
});

// ---------------------------------------------------------------------------
// 20260906-204144-data-source-sdk (T035): discovery by KIND. The kind-based tools name no
// provider operation, so the guard reads the `kind` each descriptor carries.
// ---------------------------------------------------------------------------

/** A capability entry whose descriptors carry `kind` (the registry shape since this feature). */
const kindedCap = (source, ops, extra = {}) => ({
  source,
  operations: ops.map(([operation, kind, canonical]) => ({ operation, kind, description: `${operation} (test)`, params: {}, ...(canonical ? { canonical } : {}) })),
  ...extra,
});

const kindedCtx = {
  ...ctx,
  scope: {
    capabilities: [
      kindedCap('prometheus', [['listMetrics', 'metrics', 'list'], ['rangeQuery', 'metrics', 'range']]),
      kindedCap('loki', [['listLabels', 'logs', 'streams'], ['queryRange', 'logs', 'range']]),
      kindedCap('github', [['searchCode', 'changes']]),
      kindedCap('fake', [['listMetrics', 'metrics', 'list'], ['listStreams', 'logs', 'streams']]),
    ],
    resources: ['prometheus/query', 'loki/query'],
  },
};

test('T035 canDiscoverKind: allowed when the source advertises ANY operation of that kind, whatever it is named', () => {
  assert.equal(canDiscoverKind(kindedCtx, 'prometheus', 'metrics'), true);
  assert.equal(canDiscoverKind(kindedCtx, 'loki', 'logs'), true);
  assert.equal(canDiscoverKind(kindedCtx, 'fake', 'metrics'), true);
  assert.equal(canDiscoverKind(kindedCtx, 'fake', 'logs'), true);
});

test('T035 canDiscoverKind: denied for a kind the source does not declare, an unconnected source, or a kind nobody declares', () => {
  assert.equal(canDiscoverKind(kindedCtx, 'prometheus', 'logs'), false);   // metrics-only source
  assert.equal(canDiscoverKind(kindedCtx, 'loki', 'metrics'), false);      // logs-only source
  assert.equal(canDiscoverKind(kindedCtx, 'github', 'metrics'), false);    // changes-only source
  assert.equal(canDiscoverKind(kindedCtx, 'datadog', 'metrics'), false);   // not connected
  assert.equal(canDiscoverKind(kindedCtx, 'prometheus', 'chat'), false);
});

test('T035 canDiscoverKind: descriptors without a kind (the legacy fixture scope) never satisfy a kind, and absent capabilities refuse everything', () => {
  assert.equal(canDiscoverKind(ctx, 'cloudwatch', 'metrics'), false);
  assert.equal(canDiscoverKind({ ...ctx, scope: { resources: [] } }, 'cloudwatch', 'metrics'), false);
  assert.equal(canDiscoverKind({ ...ctx, scope: { capabilities: [], resources: [] } }, 'cloudwatch', 'metrics'), false);
});

test('T035 canDiscoverKind: the pairing is per source across all of its connections (a kind advertised by any connection counts)', () => {
  const twoConn = {
    ...ctx,
    scope: {
      capabilities: [
        kindedCap('cloudwatch', [['getMetricStatistics', 'metrics', 'range']], { connectionId: 'a' }),
        kindedCap('cloudwatch', [['describeLogGroups', 'logs', 'streams']], { connectionId: 'b' }),
      ],
      resources: [],
    },
  };
  assert.equal(canDiscoverKind(twoConn, 'cloudwatch', 'metrics'), true);
  assert.equal(canDiscoverKind(twoConn, 'cloudwatch', 'logs'), true);
  assert.equal(canDiscoverKind(twoConn, 'cloudwatch', 'changes'), false);
});
