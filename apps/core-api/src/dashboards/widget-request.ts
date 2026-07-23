// widget-request.ts — the single, trusted mapping from a Diagnosis Agent widget
// request (feature 004) to the feature-003 engine's inputs (feature 005).
//
// The agent emits a UI-level request (type, resource, operation, transform). This
// mapper is the ONE place that resolves those to the host-owned catalog indices
// the credential wall understands, narrows the signed scope to exactly the single
// source/operation/resource the widget needs, and rejects anything outside the
// run's scope or unknown to the catalog — BEFORE any module is built or executed.
// Keeping this server-side (never client-supplied) is what makes the descriptor
// trustworthy; the wall still re-checks it against the signed manifest at render.
import {
  WIDGET_TRANSFORMS,
  WIDGET_TYPES,
  type Scope,
  type WidgetIntent,
  type WidgetTransform,
  type WidgetType,
} from '@landfall/dashboard-engine';
import type { DescriptorConfig } from './dashboards.engine';

/** The structured widget request the agent's add_widget tool emits (via codegen.mjs). */
export interface AgentWidgetSpec {
  widgetId: string;
  type: string;
  title: string;
  request: { query: { source: string; operation: string; resource: string }; transform: string };
  rationale?: string;
  provenance?: { resource: string };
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
}
export interface RejectedWidget {
  ok: false;
  widgetId: string;
  stage: 'scope';
  error: string;
}
export type WidgetMapping = MappedWidget | RejectedWidget;

function asType(type: string): WidgetType {
  return (WIDGET_TYPES as readonly string[]).includes(type) ? (type as WidgetType) : 'chart';
}
function asTransform(t: string): WidgetTransform {
  return (WIDGET_TRANSFORMS as readonly string[]).includes(t) ? (t as WidgetTransform) : 'passthrough';
}

/**
 * Map an agent widget request to engine inputs (feature 013 — dynamic, no fixed
 * catalog). The signed `scope` is narrowed to exactly this widget's single
 * (source, operation, resource) — which may be ANY discovered value, not a
 * compile-time enum entry. The descriptor is therefore all-zero: index 0 into each
 * single-element per-run scope array (the credential wall resolves indices against
 * the signed scope). `runScope.resources`, when provided, is the agent's own
 * allowlist (defense-in-depth): a resource outside it is REJECTED and no module is
 * built (FR-010). No global SOURCES/OPERATIONS/RESOURCES lookup — agnostic to the
 * resource identifier.
 */
export function mapWidgetRequest(
  spec: AgentWidgetSpec,
  tenantId: string,
  runScope?: { resources?: string[] },
): WidgetMapping {
  const { source, operation, resource } = spec.request.query;
  const reject = (error: string): RejectedWidget => ({ ok: false, widgetId: spec.widgetId, stage: 'scope', error });

  if (!source || !operation || !resource) return reject('widget query must name a source, operation, and resource');
  if (runScope?.resources && runScope.resources.length > 0 && !runScope.resources.includes(resource)) {
    return reject(`resource "${resource}" is outside the incident scope`);
  }

  const type = asType(spec.type);
  const transform = asTransform(spec.request.transform);
  return {
    ok: true,
    widgetId: spec.widgetId,
    type,
    transform,
    intent: { type, title: spec.title, question: spec.rationale ?? '' },
    // per-run scope narrowed to this single (source, operation, resource) — any value.
    scope: { tenantId, sources: [source], operations: [operation], resources: [resource] },
    // descriptor indexes into the single-element scope arrays above (all 0).
    descriptor: { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 },
    source,
    operation,
    resource,
  };
}
