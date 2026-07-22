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
  OPERATIONS,
  RESOURCES,
  SOURCES,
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
 * Map an agent widget request to engine inputs. `runScope.resources` is the
 * agent's own scope (defense-in-depth): a resource outside it — or any id the
 * trusted catalog does not define — is REJECTED with stage 'scope' and no module
 * is built (FR-010).
 */
export function mapWidgetRequest(
  spec: AgentWidgetSpec,
  tenantId: string,
  runScope?: { resources?: string[] },
): WidgetMapping {
  const { source, operation, resource } = spec.request.query;
  const reject = (error: string): RejectedWidget => ({ ok: false, widgetId: spec.widgetId, stage: 'scope', error });

  if (runScope?.resources && !runScope.resources.includes(resource)) {
    return reject(`resource "${resource}" is outside the incident scope`);
  }
  const sourceId = (SOURCES as readonly string[]).indexOf(source);
  const operationId = (OPERATIONS as readonly string[]).indexOf(operation);
  const resourceId = (RESOURCES as readonly string[]).indexOf(resource);
  if (sourceId < 0) return reject(`unknown source "${source}"`);
  if (operationId < 0) return reject(`unknown operation "${operation}"`);
  if (resourceId < 0) return reject(`unknown resource "${resource}"`);

  const type = asType(spec.type);
  const transform = asTransform(spec.request.transform);
  return {
    ok: true,
    widgetId: spec.widgetId,
    type,
    transform,
    intent: { type, title: spec.title, question: spec.rationale ?? '' },
    // scope is narrowed to exactly this widget's single source/operation/resource
    scope: { tenantId, sources: [source], operations: [operation], resources: [resource] },
    descriptor: { sourceId, operationId, resourceId, tenantId: 0 },
    source,
    operation,
    resource,
  };
}
