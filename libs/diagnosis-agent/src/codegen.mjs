// Template codegen adapter (US2): turn the agent's STRUCTURED widget request into
// a feature-003-shaped widget spec (the request a template compiles into the
// engine's WASM module via the CodeGenerator port). The agent never writes WASM.
// Operation names aligned to the feature-003 engine ABI catalog + the CloudWatch
// plugin (feature 005): metric widgets use getMetricData, log/timeline widgets
// use filterLogEvents. The core-api mapper (dashboards/widget-request.ts) is the
// single source of truth that resolves these to catalog indices for the engine.
const OP_FOR = { chart: 'getMetricData', stat: 'getMetricData', table: 'getMetricData', logView: 'filterLogEvents', timeline: 'filterLogEvents' };

/**
 * Pick a sensible numeric transform for the widget TYPE. A time-series widget
 * (chart/timeline) must PRESERVE the series so it renders the actual traffic
 * flow — `last-value` collapses it to a single point (the whole series becomes
 * one number, which is what made earlier dashboards unreadable). So for
 * chart/timeline we never allow `last-value`, defaulting to `passthrough` (the
 * raw trend) unless the agent explicitly asked for `rate`. `last-value` is only
 * meaningful for a single-number `stat`. Defends against an unreliable model
 * choosing a series-destroying transform.
 */
export function transformFor(widgetType, requested) {
  const t = requested ?? 'passthrough';
  // `last-value` collapses a series to ONE point — nonsensical for a trend widget
  // and the reason charts rendered as bare numbers. Coerce it to `passthrough` for
  // chart/timeline; passthrough/clamp-negative/rate all preserve the series.
  if ((widgetType === 'chart' || widgetType === 'timeline') && t === 'last-value') {
    return 'passthrough';
  }
  return t;
}

/**
 * 079: the widget's source comes from the capability catalog. A generic
 * query-surface resource is `${source}/…`-prefixed by construction
 * (`widenResourcesForConfiguredSources`), so the prefix match wins; a canonical
 * non-prefixed key falls back to the FIRST capability, which `buildLiveScope`
 * orders canonical-source-first for exactly this reason.
 */
function widgetSource(ctx, resource) {
  const caps = ctx.scope.capabilities ?? [];
  const prefixed = caps.find((c) => resource.startsWith(`${c.source}/`));
  return (prefixed ?? caps[0])?.source;
}

export function buildWidgetSpec(ctx, req) {
  const widgetId = 'w-' + req.resource.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  return {
    widgetId,
    type: req.widgetType,
    title: req.title,
    dataContractRef: `${req.widgetType}@1`,
    // what feature-003's CodeGenerator template compiles to a signed WASM module:
    request: {
      query: { source: widgetSource(ctx, req.resource), operation: OP_FOR[req.widgetType] ?? 'getMetricStatistics', resource: req.resource },
      transform: transformFor(req.widgetType, req.transform),
    },
    rationale: req.rationale,
    provenance: { resource: req.resource },
  };
}
