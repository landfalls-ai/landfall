// projectEdgeWidgets — fold `edge.widget` contributions (feature 022) into the
// same WidgetVM the wall already renders. Edge widgets are DATA-ONLY: the
// payload carries a closed {widgetType,title,data} validated server-side
// (libs/edge-consolidation), so they render immediately (`rendered`) with the
// contributor as provenance. Each participant's widgets form their
// sub-investigation dashboard.
import type { WidgetVM } from './types';

interface EdgeWidgetEvent {
  seq?: number;
  type: string;
  occurredAt?: string;
  payload: Record<string, unknown>;
}

/** All edge widgets, optionally narrowed to one member's sub-investigation. */
export function projectEdgeWidgets(
  events: EdgeWidgetEvent[],
  humanActorId?: string,
): WidgetVM[] {
  return events
    .filter((e) => e.type === 'edge.widget')
    .filter((e) => !humanActorId || String(e.payload.humanActorId ?? '') === humanActorId)
    .map((e) => {
      const p = e.payload;
      const data = (p.data && typeof p.data === 'object' ? p.data : {}) as Record<string, unknown>;
      const who = [p.humanActorId, p.edgeAgentLabel].filter(Boolean).join(' · ');
      return {
        id: `edge-widget-${e.seq ?? ''}`,
        type: String(p.widgetType ?? 'stat'),
        title: String(p.title ?? 'Untitled widget'),
        status: Object.keys(data).length ? 'rendered' : 'no-data',
        data,
        resource: who ? `edge · ${who}` : 'edge',
      } satisfies WidgetVM;
    });
}
