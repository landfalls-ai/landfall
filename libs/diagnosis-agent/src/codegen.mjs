// Template codegen adapter (US2): turn the agent's STRUCTURED widget request into
// a feature-003-shaped widget spec (the request a template compiles into the
// engine's WASM module via the CodeGenerator port). The agent never writes WASM.
// Operation names aligned to the feature-003 engine ABI catalog + the CloudWatch
// plugin (feature 005): metric widgets use getMetricData, log/timeline widgets
// use filterLogEvents. The core-api mapper (dashboards/widget-request.ts) is the
// single source of truth that resolves these to catalog indices for the engine.
const OP_FOR = { chart: 'getMetricData', stat: 'getMetricData', table: 'getMetricData', logView: 'filterLogEvents', timeline: 'filterLogEvents' };

export function buildWidgetSpec(ctx, req) {
  const widgetId = 'w-' + req.resource.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  return {
    widgetId,
    type: req.widgetType,
    title: req.title,
    dataContractRef: `${req.widgetType}@1`,
    // what feature-003's CodeGenerator template compiles to a signed WASM module:
    request: {
      query: { source: ctx.scope.sources[0], operation: OP_FOR[req.widgetType] ?? 'getMetricStatistics', resource: req.resource },
      transform: req.transform ?? 'passthrough',
    },
    rationale: req.rationale,
    provenance: { resource: req.resource },
  };
}
