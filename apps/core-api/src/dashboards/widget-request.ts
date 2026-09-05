// widget-request.ts — the single, trusted mapping from a Diagnosis Agent widget
// request (feature 004) to the feature-003 engine's inputs (feature 005).
//
// The agent emits a UI-level request (type, title, the read it wants charted, a
// window, a transform). This mapper is the ONE place that narrows the signed
// scope to exactly the single source/operation/resource the widget needs, carries
// the agent's own provider params + window into the SIGNED scope (feature
// 20260904-130050), and rejects anything outside the run's scope BEFORE any module
// is built or executed. Keeping this server-side (never client-supplied) is what
// makes the descriptor trustworthy; the wall still re-checks it against the signed
// manifest at render.
import {
  WIDGET_TRANSFORMS,
  type Scope,
  type WidgetIntent,
  type WidgetTransform,
  type WidgetType,
} from '@landfall/dashboard-engine';
import { isTimeWindow, isWidgetType, parseWindow, queryBackedTypes, type TimeWindow } from '@landfall/widget-catalog';
import type { DescriptorConfig } from './dashboards.engine';

/** The structured widget request the agent's add_widget tool emits (via codegen.mjs). */
export interface AgentWidgetSpec {
  widgetId: string;
  type: string;
  title: string;
  request: {
    query: {
      source: string;
      operation: string;
      resource: string;
      /** Feature 20260904-130050: the provider params the agent read with, verbatim. */
      params?: Record<string, unknown>;
      connection?: string;
      account?: string;
    };
    transform: string;
    /** The widget's own default window (data-model.md TimeWindow). */
    window?: TimeWindow;
    /** A labeling hint (e.g. "Region") for split series. */
    groupBy?: string;
  };
  rationale?: string;
  provenance?: { resource: string };
}

export interface RunScopeForWidgets {
  resources?: string[];
  /** The run's capability catalog (source ↔ operations). When present, the pairing
   * is checked exactly like `query_metric`'s `inScope` guard (review finding 6). */
  capabilities?: Array<{ source: string; operations: Array<{ operation: string }> }>;
}

export interface MappedWidget {
  ok: true;
  widgetId: string;
  type: WidgetType;
  transform: WidgetTransform;
  intent: WidgetIntent;
  scope: Scope;
  descriptor: DescriptorConfig;
  source: string;
  operation: string;
  resource: string;
  window?: TimeWindow;
}
export interface RejectedWidget {
  ok: false;
  widgetId: string;
  stage: 'scope';
  error: string;
}
export type WidgetMapping = MappedWidget | RejectedWidget;

function asTransform(t: string): WidgetTransform {
  return (WIDGET_TRANSFORMS as readonly string[]).includes(t) ? (t as WidgetTransform) : 'passthrough';
}

const MAX_PARAMS_BYTES = 8 * 1024;

/**
 * Map an agent widget request to engine inputs (feature 013 — dynamic, no fixed
 * catalog). The signed `scope` is narrowed to exactly this widget's single
 * (source, operation, resource) — which may be ANY discovered value, not a
 * compile-time enum entry. The descriptor is therefore all-zero: index 0 into each
 * single-element per-run scope array (the credential wall resolves indices against
 * the signed scope).
 *
 * Fail-closed rules (FR-010, review finding 6): a run scope that names resources
 * rejects a resource outside them; a run scope that names capabilities rejects a
 * source it does not list or an operation that source does not advertise. A type
 * outside the catalog's query-backed set, or an invalid window, is rejected too —
 * before any module is built.
 */
export function mapWidgetRequest(spec: AgentWidgetSpec, tenantId: string, runScope?: RunScopeForWidgets): WidgetMapping {
  const q = spec.request?.query ?? { source: '', operation: '', resource: '' };
  const { source, operation, resource } = q;
  const reject = (error: string): RejectedWidget => ({ ok: false, widgetId: spec.widgetId, stage: 'scope', error });

  if (!source || !operation || !resource) return reject('widget query must name a source, operation, and resource');
  if (runScope?.resources && !runScope.resources.includes(resource)) {
    return reject(`resource "${resource}" is outside the incident scope`);
  }
  if (runScope?.capabilities) {
    const caps = runScope.capabilities.filter((c) => c.source === source);
    if (!caps.length) return reject(`source "${source}" is not connected for this incident`);
    if (!caps.some((c) => c.operations.some((o) => o.operation === operation))) {
      return reject(`operation "${operation}" is not one "${source}" advertises`);
    }
  }
  if (!isWidgetType(spec.type)) return reject(`unknown widget type "${spec.type}"`);
  if (!queryBackedTypes().includes(spec.type)) return reject(`widget type "${spec.type}" cannot be backed by a query`);
  if (q.params !== undefined && (typeof q.params !== 'object' || q.params === null || Array.isArray(q.params))) {
    return reject('widget params must be an object');
  }
  if (q.params && Buffer.byteLength(JSON.stringify(q.params), 'utf8') > MAX_PARAMS_BYTES) return reject('widget params exceed 8 KB');
  let window: TimeWindow | undefined;
  if (spec.request.window !== undefined) {
    if (!isTimeWindow(spec.request.window)) return reject('widget window must be { lookback } or { from, to }');
    const parsed = parseWindow(spec.request.window);
    if ('error' in parsed) return reject(`widget window rejected: ${parsed.error}`);
    window = spec.request.window;
  }

  const type = spec.type;
  const transform = asTransform(spec.request.transform);
  const query = {
    ...(q.params ? { params: q.params } : {}),
    ...(q.account ? { account: q.account } : {}),
    ...(window ? { window } : {}),
    ...(spec.request.groupBy ? { groupBy: spec.request.groupBy } : {}),
  };
  return {
    ok: true,
    widgetId: spec.widgetId,
    type,
    transform,
    // `name` is what the template compiles under and what moduleId derives from:
    // the widget id, never the title (review finding 4).
    intent: { type, title: spec.title, question: spec.rationale ?? '', name: spec.widgetId },
    // per-run scope narrowed to this single (source, operation, resource) — any value.
    scope: {
      tenantId,
      sources: [source],
      operations: [operation],
      resources: [resource],
      ...(q.connection ? { connectionId: q.connection, connectionEvidence: 'named by the agent' } : {}),
      ...(Object.keys(query).length ? { query } : {}),
    },
    // descriptor indexes into the single-element scope arrays above (all 0).
    descriptor: { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 },
    source,
    operation,
    resource,
    ...(window ? { window } : {}),
  };
}
