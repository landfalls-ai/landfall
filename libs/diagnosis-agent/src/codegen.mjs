// Template codegen adapter (US2): turn the agent's STRUCTURED widget request into
// a feature-003-shaped widget spec (the request a template compiles into the
// engine's WASM module via the CodeGenerator port). The agent never writes WASM.
//
// 20260906-204144-data-source-sdk (T038, research R3): the default operation for a widget
// is chosen by KIND, from the source's own catalog. A widget type maps to a kind
// (chart/stat/table read metrics, logView/timeline read logs); the source's descriptor
// marked `canonical: 'range'` for that kind wins, then any descriptor of that kind. The
// provider-ordered fallback ladders that used to live here are gone: a source added later
// needs no entry here. The last resort — a catalog whose descriptors carry no `kind` at
// all (the fixture/eval scope) — reads from `OP_FOR`, so that path keeps producing the
// same spec it always did.
//
// pluggable-core US5 (T107, research.md R19), rebased onto the above: `OP_FOR` (the
// type → operation table for that last resort) is now each widget type plugin's own `op`
// (libs/widget-catalog/src/types/*.ts), not a literal here. This ESM engine cannot import
// that TypeScript lib at runtime, so it reads the generated CommonJS snapshot of the
// plugin table (`widget-type-table.cjs`; the catalog's drift test keeps it in sync).
import { OP_FOR } from '@landfall/widget-catalog/src/widget-type-table.cjs';

// The SourceKind each widget type reads. This is not documentation: `defaultOperationFor`
// below picks the widget's default operation BY this kind, so a type missing from here
// falls to `metrics` and silently reads the wrong thing. An `events` widget without the
// `changes` entry would resolve to CloudWatch's canonical metrics range descriptor and
// read `getMetricData` — a metrics call aimed at an audit trail, with no error anywhere.
// This file is ESM that `tsc` never checks, so only the spec catches a missing entry.
// (Feature 20260921-140000, research R1: `changes` is the EXISTING kind CloudTrail's
// `lookupEvents` already declares, which is why no new `SourceKind` member was added.)
const KIND_FOR = { chart: 'metrics', stat: 'metrics', table: 'metrics', logView: 'logs', timeline: 'logs', events: 'changes' };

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

/** The kind a widget type reads (unknown types read metrics).
 * @param {string} widgetType
 * @returns {'metrics' | 'logs' | 'changes'}
 */
export function kindForWidgetType(widgetType) {
  return /** @type {'metrics' | 'logs' | 'changes'} */ (KIND_FOR[/** @type {keyof typeof KIND_FOR} */ (widgetType)] ?? 'metrics');
}

/**
 * The operation a widget reads with when the agent named none, chosen by kind from the
 * source's own catalog (all of that source's connections' capabilities): the descriptor
 * marked canonical `range` for the widget's kind, else any descriptor of that kind, else
 * (descriptors without `kind`, the fixture scope) `OP_FOR[widgetType]` — the widget type's
 * own registered operation (`libs/widget-catalog`), the same value this function used
 * before kinds existed.
 * @param {import('./ports.d.mts').AgentContext} ctx @param {string | undefined} source @param {string} widgetType
 */
export function defaultOperationFor(ctx, source, widgetType) {
  const kind = kindForWidgetType(widgetType);
  const advertised = (ctx.scope.capabilities ?? [])
    .filter((c) => c.source === source)
    .flatMap((c) => c.operations ?? []);
  const canonical = advertised.find((o) => o.kind === kind && o.canonical === 'range');
  if (canonical) return canonical.operation;
  const ofKind = advertised.find((o) => o.kind === kind);
  if (ofKind) return ofKind.operation;
  const legacy = OP_FOR[widgetType] ?? 'getMetricStatistics';
  // A kinded catalog with nothing of this kind: the legacy name, which the scope guard will
  // reject honestly rather than aiming a log widget at a metrics read.
  if (advertised.some((o) => o.kind !== undefined)) return legacy;
  // A kindless catalog (the fixture/eval scope): the legacy name when advertised, else the
  // one operation it does advertise, so that path keeps producing the spec it always did.
  return advertised.some((o) => o.operation === legacy) || advertised.length === 0 ? legacy : advertised[0].operation;
}

/**
 * add_widget's structured request (its zod input, verbatim).
 * @typedef {{
 *   widgetType: string;
 *   title: string;
 *   source?: string;
 *   operation?: string;
 *   resource?: string;
 *   subject?: string;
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
  // 20260921-140000: a platform-built widget (the catalog's `built: 'platform'`, today
  // `graph`) names the thing it is ABOUT instead of a read. Landfall assembles it from
  // its own records, so there is no source, operation, params or transform to carry,
  // and `mapWidgetRequest` takes a separate branch for it server-side.
  if (req.subject) {
    const widgetId = widgetIdFor(req.title, req.subject, {}, undefined, undefined, ctx.incidentId, req.widgetType);
    return {
      widgetId,
      type: req.widgetType,
      title: req.title,
      dataContractRef: `${req.widgetType}@1`,
      request: { subject: { entityKey: req.subject }, transform: 'passthrough' },
      rationale: req.rationale,
      provenance: { resource: req.subject },
    };
  }
  // 20260904-130050: the widget carries the SAME read as query_metric — the agent's
  // source/operation/params/connection/account — plus its window and grouping hint.
  // The legacy resource-only call keeps its defaults (capability prefix, kind-based operation).
  const resource = /** @type {string} */ (req.resource);
  const source = req.source ?? widgetSource(ctx, resource);
  const operation = req.operation ?? defaultOperationFor(ctx, source, req.widgetType);
  const query = {
    // A scope with no capabilities leaves `source` undefined; add_widget then
    // rejects the spec on the `inScope` check before it reaches ports.widget,
    // so a spec that is handed to a port always carries a string here.
    source: /** @type {string} */ (source),
    operation,
    resource,
    ...(req.params && typeof req.params === 'object' ? { params: req.params } : {}),
    ...(req.connection ? { connection: req.connection } : {}),
    ...(req.account ? { account: req.account } : {}),
  };
  const widgetId = widgetIdFor(req.title, resource, query, req.window, req.groupBy, ctx.incidentId, req.widgetType);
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
    provenance: { resource },
  };
}
