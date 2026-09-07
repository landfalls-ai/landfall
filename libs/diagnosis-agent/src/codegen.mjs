// Template codegen adapter (US2): turn the agent's STRUCTURED widget request into
// a feature-003-shaped widget spec (the request a template compiles into the
// engine's WASM module via the CodeGenerator port). The agent never writes WASM.
// Operation names aligned to the feature-003 engine ABI catalog + the CloudWatch
// plugin (feature 005): metric widgets use getMetricData, log/timeline widgets
// use filterLogEvents. The core-api mapper (dashboards/widget-request.ts) is the
// single source of truth that resolves these to catalog indices for the engine.
//
// pluggable-core US5 (T107, research.md R19): the type → operation table is each widget
// type plugin's `op` (libs/widget-catalog/src/types/*.ts). This ESM engine cannot import
// that TypeScript lib at runtime, so it reads the generated CommonJS snapshot of the
// plugin table (`widget-type-table.cjs`; the catalog's drift test keeps it in sync).
import { OP_FOR } from '@landfall/widget-catalog/src/widget-type-table.cjs';

/**
 * Pick a sensible numeric transform for the widget TYPE. A time-series widget
 * (chart/timeline) must PRESERVE the series so it renders the actual traffic
 * flow — `last-value` collapses it to a single point (the whole series becomes
 * one number, which is what made earlier dashboards unreadable). So for
 * chart/timeline we never allow `last-value`, defaulting to `passthrough` (the
 * raw trend) unless the agent explicitly asked for `rate`. `last-value` is only
 * meaningful for a single-number `stat`. Defends against an unreliable model
 * choosing a series-destroying transform.
 * @param {string} widgetType @param {string} [requested]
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
 * @param {import('./ports.d.mts').AgentContext} ctx @param {string} resource
 */
function widgetSource(ctx, resource) {
  const caps = ctx.scope.capabilities ?? [];
  const prefixed = caps.find((c) => resource.startsWith(`${c.source}/`));
  return (prefixed ?? caps[0])?.source;
}

/** A small, stable, dependency-free hash (FNV-1a, 32-bit) for widget ids.
 * @param {string} s */
function fnv(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * 20260904-130050: the widget id is derived from the TITLE plus a hash of the read
 * (resource, query, window, groupBy). It used to be `'w-' + resource`, which since
 * feature 112's generic `${source}/query` resources meant every widget on one
 * source shared ONE id — the canvas folded them into a single card (senior design
 * review, finding 3). Same request → same id (a re-run replaces, never duplicates).
 * @param {string | undefined} title
 * @param {string} resource
 * @param {unknown} query
 * @param {import('./ports.d.mts').AgentTimeWindow | undefined} window
 * @param {string | undefined} groupBy
 * @param {string | undefined} incidentId
 * @param {string | undefined} widgetType
 */
export function widgetIdFor(title, resource, query, window, groupBy, incidentId, widgetType) {
  const slug = String(title ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'widget';
  // The incident and the TYPE are part of the identity: the module id derives from
  // this id, so two rooms building a same-titled widget over the same read must
  // never share a module, and a chart and a map built from one read (which the
  // prompt asks for) are two widgets (senior review of PR #2180, rounds 1 and 3).
  const key = JSON.stringify({ incidentId: incidentId ?? null, widgetType: widgetType ?? null, resource, query, window: window ?? null, groupBy: groupBy ?? null });
  return `w-${slug}-${fnv(key)}`;
}

/**
 * The operation a widget reads with when the agent named none: the type's usual
 * operation if the source advertises it, else the first metric read the source
 * does advertise (the fixture/eval scope only advertises getMetricStatistics).
 * @param {import('./ports.d.mts').AgentContext} ctx @param {string | undefined} source @param {string} widgetType
 */
export function defaultOperationFor(ctx, source, widgetType) {
  const cap = (ctx.scope.capabilities ?? []).find((c) => c.source === source);
  const advertised = new Set((cap?.operations ?? []).map((o) => o.operation));
  const preferred = OP_FOR[widgetType] ?? 'getMetricStatistics';
  if (!advertised.size || advertised.has(preferred)) return preferred;
  const fallbacks = widgetType === 'logView' || widgetType === 'timeline' ? ['filterLogEvents', 'listLogs', 'queryRange', 'query'] : ['getMetricStatistics', 'getMetricData', 'queryMetrics', 'rangeQuery'];
  return fallbacks.find((op) => advertised.has(op)) ?? preferred;
}

/**
 * add_widget's structured request (its zod input, verbatim).
 * @typedef {{
 *   widgetType: string;
 *   title: string;
 *   source?: string;
 *   operation?: string;
 *   resource: string;
 *   params?: Record<string, unknown>;
 *   connection?: string;
 *   account?: string;
 *   window?: import('./ports.d.mts').AgentTimeWindow;
 *   groupBy?: string;
 *   transform?: string;
 *   rationale: string;
 * }} WidgetRequest
 */

/**
 * @param {import('./ports.d.mts').AgentContext} ctx
 * @param {WidgetRequest} req
 * @returns {import('./ports.d.mts').AgentWidgetSpec}
 */
export function buildWidgetSpec(ctx, req) {
  // 20260904-130050: the widget carries the SAME read as query_metric — the agent's
  // source/operation/params/connection/account — plus its window and grouping hint.
  // The legacy resource-only call keeps its defaults (capability prefix, OP_FOR).
  const source = req.source ?? widgetSource(ctx, req.resource);
  const operation = req.operation ?? defaultOperationFor(ctx, source, req.widgetType);
  const query = {
    // A scope with no capabilities leaves `source` undefined; add_widget then
    // rejects the spec on the `inScope` check before it reaches ports.widget,
    // so a spec that is handed to a port always carries a string here.
    source: /** @type {string} */ (source),
    operation,
    resource: req.resource,
    ...(req.params && typeof req.params === 'object' ? { params: req.params } : {}),
    ...(req.connection ? { connection: req.connection } : {}),
    ...(req.account ? { account: req.account } : {}),
  };
  const widgetId = widgetIdFor(req.title, req.resource, query, req.window, req.groupBy, ctx.incidentId, req.widgetType);
  return {
    widgetId,
    type: req.widgetType,
    title: req.title,
    dataContractRef: `${req.widgetType}@1`,
    // what feature-003's CodeGenerator template compiles to a signed WASM module:
    request: {
      query,
      transform: transformFor(req.widgetType, req.transform),
      ...(req.window ? { window: req.window } : {}),
      ...(req.groupBy ? { groupBy: req.groupBy } : {}),
    },
    rationale: req.rationale,
    provenance: { resource: req.resource },
  };
}
