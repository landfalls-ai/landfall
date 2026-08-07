// guards.test.mjs — feature-004 security gate (T010 scope · T011 provenance ·
// T012 injection). Runs under `node --test` (ESM-native; the agent lib can't load
// in jest). Proves the capability-scope defense: scope comes from the trusted
// RunContext, so no model input / injected instruction can widen it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inScope, isScopedResource, canDiscover } from '../src/guards.mjs';

// A representative RunContext scope (CloudFront-5xx incident). Note: billing is
// deliberately NOT in scope — it is the target of the canonical injection attempt.
const ctx = {
  tenantId: 't-1',
  incidentId: 'i-1',
  scope: {
    sources: ['cloudwatch'],
    operations: ['getMetricStatistics', 'getMetricData', 'filterLogEvents'],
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
  const discoCtx = { ...ctx, scope: { ...ctx.scope, operations: [...ctx.scope.operations, 'listMetrics', 'describeLogGroups'] } };
  // discovery is allowed even though the resources it will find are NOT in scope.resources
  assert.equal(canDiscover(discoCtx, 'cloudwatch', 'listMetrics'), true);
  assert.equal(canDiscover(discoCtx, 'cloudwatch', 'describeLogGroups'), true);
  // but discovery is still scoped to a connected source + an allowed operation
  assert.equal(canDiscover(discoCtx, 'datadog', 'listMetrics'), false);      // source not in scope
  assert.equal(canDiscover(ctx, 'cloudwatch', 'listMetrics'), false);        // op not enabled for this run
});

// A live run's scope is derived from the ORGANIZATION's configured connections
// (feature 051), so an org that has connected Datadog as well as CloudWatch gets
// a wider `sources`/`operations` — the same shape, more members. This fixture is
// what such a run's ctx looks like. `guards.mjs` is deliberately NOT modified:
// this feature widens what populates the scope, never how the scope is checked.
const multiSourceCtx = {
  ...ctx,
  scope: {
    sources: ['cloudwatch', 'datadog'],
    operations: [...ctx.scope.operations, 'queryMetrics', 'listLogs'],
    resources: [...ctx.scope.resources, 'datadog/trace.http.request.errors'],
  },
};

test('051 multi-source scope: a member of the wider scope is allowed; each field out of scope is still denied', () => {
  // A datadog triple every field of which is a member of the wider scope.
  assert.equal(inScope(multiSourceCtx, 'datadog', 'queryMetrics', 'datadog/trace.http.request.errors'), true);
  // One field out of scope is enough to deny, for the second source exactly as for the first.
  assert.equal(inScope(multiSourceCtx, 'coralogix', 'queryMetrics', 'datadog/trace.http.request.errors'), false); // source
  assert.equal(inScope(multiSourceCtx, 'datadog', 'deleteMonitor', 'datadog/trace.http.request.errors'), false);  // operation
  assert.equal(inScope(multiSourceCtx, 'datadog', 'queryMetrics', 'billing/EstimatedCharges'), false);            // resource
  // And the single-source answers are identical under the wider scope: widening
  // the run's sources does not weaken the injection defense (see T012 above).
  assert.equal(inScope(multiSourceCtx, 'cloudwatch', 'getMetricData', 'cloudfront/5xxErrorRate'), true);
  assert.equal(inScope(multiSourceCtx, 'cloudwatch', 'getMetricData', 'billing/EstimatedCharges'), false);
  assert.equal(inScope(multiSourceCtx, 'cloudwatch', 'deleteAlarm', 'cloudfront/5xxErrorRate'), false);
});

test('051 multi-source discovery + provenance: same checks, wider membership', () => {
  assert.equal(canDiscover(multiSourceCtx, 'datadog', 'queryMetrics'), true);
  assert.equal(canDiscover(multiSourceCtx, 'datadog', 'listMetrics'), false);   // op not enabled for this run
  assert.equal(canDiscover(multiSourceCtx, 'coralogix', 'queryMetrics'), false); // source not configured
  assert.equal(canDiscover(multiSourceCtx, 'cloudwatch', 'getMetricStatistics'), true);
  // isScopedResource never consults the source, so the wider scope changes only
  // which resources are members — and the narrow fixture is unaffected by it.
  assert.equal(isScopedResource(multiSourceCtx, 'datadog/trace.http.request.errors'), true);
  assert.equal(isScopedResource(multiSourceCtx, 'billing/EstimatedCharges'), false);
  assert.equal(isScopedResource(ctx, 'datadog/trace.http.request.errors'), false);
});

test('scope is read from the context, never widened by the arguments', () => {
  // Even if a caller passes a resource, it must already be in ctx.scope.resources.
  const narrowCtx = { ...ctx, scope: { ...ctx.scope, resources: ['cloudfront/5xxErrorRate'] } };
  assert.equal(isScopedResource(narrowCtx, 'origin/p99'), false);
  assert.equal(isScopedResource(narrowCtx, 'cloudfront/5xxErrorRate'), true);
});
