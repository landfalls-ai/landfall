// codegen.test.mjs, 20260906-204144-data-source-sdk (T038): the default operation for a widget
// is chosen by KIND from the source's own catalog, not from a provider-ordered ladder. Runs
// under `node --test` (ESM-native), like the rest of this directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWidgetSpec, defaultOperationFor, kindForWidgetType } from '../src/codegen.mjs';

const d = (operation, kind, canonical) => ({ operation, kind, description: `${operation} (test)`, params: {}, ...(canonical ? { canonical } : {}) });

const ctx = {
  incidentId: 'inc-1',
  scope: {
    capabilities: [
      { source: 'prometheus', operations: [d('listMetrics', 'metrics', 'list'), d('instantQuery', 'metrics'), d('rangeQuery', 'metrics', 'range'), d('listAlerts', 'metrics')] },
      { source: 'loki', operations: [d('queryInstant', 'logs'), d('listLabels', 'logs', 'streams'), d('queryRange', 'logs', 'range')] },
      { source: 'coralogix', operations: [d('discover', 'logs', 'streams'), d('query', 'logs', 'range')] },
      { source: 'github', operations: [d('searchCode', 'changes'), d('listCommits', 'changes')] },
      { source: 'sentry', operations: [d('listIssues', 'logs'), d('listIssueEvents', 'logs')] },
    ],
    resources: ['prometheus/query', 'loki/query', 'coralogix/query', 'github/query', 'sentry/query'],
  },
};

test('T038: widget types map to kinds (chart/stat/table read metrics; logView/timeline read logs; unknown reads metrics)', () => {
  assert.equal(kindForWidgetType('chart'), 'metrics');
  assert.equal(kindForWidgetType('stat'), 'metrics');
  assert.equal(kindForWidgetType('table'), 'metrics');
  assert.equal(kindForWidgetType('logView'), 'logs');
  assert.equal(kindForWidgetType('timeline'), 'logs');
  assert.equal(kindForWidgetType('geo'), 'metrics');
});

test('T038: the descriptor marked canonical range for the kind wins, whatever its name and wherever it sits in the list', () => {
  assert.equal(defaultOperationFor(ctx, 'prometheus', 'chart'), 'rangeQuery');
  assert.equal(defaultOperationFor(ctx, 'prometheus', 'stat'), 'rangeQuery');
  assert.equal(defaultOperationFor(ctx, 'loki', 'logView'), 'queryRange');
  assert.equal(defaultOperationFor(ctx, 'loki', 'timeline'), 'queryRange');
  assert.equal(defaultOperationFor(ctx, 'coralogix', 'logView'), 'query');
});

test('T038: without a canonical marker, the first descriptor of the kind is used', () => {
  assert.equal(defaultOperationFor(ctx, 'sentry', 'logView'), 'listIssues');
});

test('T038: a source that declares no descriptor of the kind falls back to the legacy name (no ladder can invent one)', () => {
  // Prometheus declares metrics only; a log widget over it has nothing of kind logs.
  assert.equal(defaultOperationFor(ctx, 'prometheus', 'logView'), 'filterLogEvents');
  // GitHub declares changes only.
  assert.equal(defaultOperationFor(ctx, 'github', 'chart'), 'getMetricData');
  // An unconnected source has no catalog at all.
  assert.equal(defaultOperationFor(ctx, 'datadog', 'chart'), 'getMetricData');
});

test('T038: descriptors without any kind (the fixture/eval scope) keep the legacy default: the legacy name when advertised, else what the scope does advertise', () => {
  const only = (ops) => ({ scope: { capabilities: [{ source: 'cloudwatch', operations: ops.map((operation) => ({ operation, description: 'x', params: {} })) }], resources: ['cloudfront/5xxErrorRate'] } });
  assert.equal(defaultOperationFor(only(['getMetricData', 'filterLogEvents']), 'cloudwatch', 'chart'), 'getMetricData');
  assert.equal(defaultOperationFor(only(['getMetricData', 'filterLogEvents']), 'cloudwatch', 'timeline'), 'filterLogEvents');
  assert.equal(defaultOperationFor(only(['getMetricStatistics']), 'cloudwatch', 'chart'), 'getMetricStatistics');
  assert.equal(defaultOperationFor(only([]), 'cloudwatch', 'chart'), 'getMetricData');
});

test('T038: the kind lookup spans every connection of the source', () => {
  const twoConn = {
    scope: {
      capabilities: [
        { source: 'cloudwatch', connectionId: 'a', operations: [d('listMetrics', 'metrics', 'list')] },
        { source: 'cloudwatch', connectionId: 'b', operations: [d('getMetricStatistics', 'metrics', 'range'), d('filterLogEvents', 'logs', 'range')] },
      ],
      resources: [],
    },
  };
  assert.equal(defaultOperationFor(twoConn, 'cloudwatch', 'chart'), 'getMetricStatistics');
  assert.equal(defaultOperationFor(twoConn, 'cloudwatch', 'logView'), 'filterLogEvents');
});

test('T038: buildWidgetSpec uses the kind-based default when the agent named no operation, and the named one otherwise', () => {
  const byKind = buildWidgetSpec(ctx, { widgetType: 'chart', title: 'p99', resource: 'prometheus/query' });
  assert.equal(byKind.request.query.source, 'prometheus');
  assert.equal(byKind.request.query.operation, 'rangeQuery');
  const named = buildWidgetSpec(ctx, { widgetType: 'chart', title: 'up', resource: 'prometheus/query', operation: 'instantQuery' });
  assert.equal(named.request.query.operation, 'instantQuery');
});
