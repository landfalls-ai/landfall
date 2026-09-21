// Fold the ordered agent.widget.* lifecycle events into per-widget state
// (feature 005). A widget's data is the REAL executed output of the signed
// module (resolved through the credential wall), carried on the timeline with
// provenance — never hand-authored. Pure function; unit-testable.
import type { WidgetStatus, WidgetVM } from './types';

export interface WidgetEvent {
  seq?: number;
  type: string;
  payload: Record<string, unknown>;
}

/** A widget projected from the agent.widget.* lifecycle events. */
export interface ProjWidget {
  widgetId: string;
  type: string;
  title: string;
  resource?: string;
  moduleId?: string;
  status: WidgetStatus;
  data?: Record<string, unknown> | null;
  error?: string;
  provenance?: Record<string, unknown>;
  /** #1033: see WidgetVM.sourceSeqs. */
  sourceSeqs?: number[];
  /** 20260904-130050: when the executed data was fetched / the widget's own window. */
  fetchedAt?: string;
  window?: { from: string; to: string };
  /** 20260921-112107: the entity the read was about (from `provenance.entity`). */
  entity?: { kind: string; id: string; label?: string };
}

/** A well-formed `{kind, id}` from a payload, or undefined. Mirrors the contracts shape loosely. */
export function readEntity(v: unknown): { kind: string; id: string; label?: string } | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  if (typeof o.kind !== 'string' || !o.kind || typeof o.id !== 'string' || !o.id) return undefined;
  return { kind: o.kind, id: o.id, ...(typeof o.label === 'string' && o.label ? { label: o.label } : {}) };
}

export function projectWidgets(events: WidgetEvent[]): ProjWidget[] {
  const map = new Map<string, ProjWidget>();
  for (const e of events) {
    if (!e.type.startsWith('agent.widget.')) continue;
    const p = e.payload;
    const id = String(p.widgetId ?? '');
    if (!id) continue;
    const w: ProjWidget =
      map.get(id) ?? { widgetId: id, type: 'chart', title: id, status: 'pending' };
    switch (e.type) {
      case 'agent.widget.requested':
        w.title = String(p.title ?? w.title);
        w.type = String(p.widgetType ?? w.type);
        w.resource = p.resource as string;
        break;
      case 'agent.widget.codegen':
        w.type = String(p.type ?? w.type);
        break;
      case 'agent.widget.validated':
        w.moduleId = String(p.moduleId ?? '');
        w.type = String(p.type ?? w.type);
        w.entity = readEntity(p.entity) ?? w.entity;
        break;
      case 'agent.widget.executed':
        w.type = String(p.type ?? w.type);
        w.provenance = p.provenance as Record<string, unknown>;
        w.entity = readEntity((p.provenance as Record<string, unknown> | undefined)?.entity) ?? w.entity;
        w.status = p.status === 'no-data' ? 'no-data' : 'rendered';
        w.data = (p.data as Record<string, unknown> | null) ?? null;
        w.sourceSeqs = Array.isArray(p.sourceSeqs)
          ? (p.sourceSeqs as unknown[]).filter((s): s is number => typeof s === 'number')
          : undefined;
        if (typeof p.fetchedAt === 'string') w.fetchedAt = p.fetchedAt;
        if (p.window && typeof p.window === 'object') w.window = p.window as { from: string; to: string };
        break;
      case 'agent.widget.failed':
        w.status = 'failed';
        w.error = String(p.error ?? 'widget failed');
        break;
      default:
        break; // signed/rendered/refreshed keep prior state
    }
    map.set(id, w);
  }
  return [...map.values()];
}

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
