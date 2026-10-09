// The agent.widget.* fold, plus the browser's view-model adapter.
//
// The FOLD itself moved to `@landfall/widget-catalog` in feature 20260921-160000, when
// the MCP connector needed the same projection server-side. It is re-exported here so
// nothing downstream changed, and so there is exactly one implementation rather than
// two that drift. The adapter below stays, because `WidgetVM` is a browser view-model
// and has no business in a dependency-free catalogue package.
import { projectWidgets, readEntity, type ProjWidget, type WidgetEvent } from '@landfall/widget-catalog';
import type { WidgetVM } from './types';

export { projectWidgets, readEntity };
export type { ProjWidget, WidgetEvent };

/** Adapter: timeline projection → the unified widget view-model. */
export function fromProjected(w: ProjWidget): WidgetVM {
  return {
    id: w.widgetId,
    type: w.type,
    title: w.title,
    status: w.status,
    data: w.data ?? null,
    resource: w.resource,
    moduleId: w.moduleId,
    provenance: w.provenance,
    error: w.error,
    sourceSeqs: w.sourceSeqs,
    fetchedAt: w.fetchedAt,
    ...(w.window ? { window: { ...w.window, label: '' } } : {}),
    ...(w.entity ? { entity: w.entity } : {}),
  };
}
