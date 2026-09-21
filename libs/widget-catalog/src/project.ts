// project.ts — fold the ordered `agent.widget.*` lifecycle events into per-widget
// state. Pure, browser-safe and dependency-free like the rest of this package.
//
// This lived in `libs/warroom-ui` until feature 20260921-160000 needed it server-side
// too, for the connector's canvas read. It was lifted here rather than reimplemented:
// the alternative was a second canvas fold that would drift from this one, which is
// exactly the failure mode this repository already has a live example of (the Go CLI's
// widget list fell behind the server's and nothing caught it). `warroom-ui` re-exports
// these so nothing downstream changed.
//
// A widget's data is the REAL executed output of the signed module, resolved through
// the credential wall and carried on the timeline with provenance — never
// hand-authored. **But note what is NOT here**: a query-backed widget (one with a
// `moduleId`) carries no data on the timeline at all; it is re-executed per viewer.
// A caller that renders this fold's output directly will show an empty chart. See the
// canvas read in `apps/core-api/src/mcp-gateway/incident-reader.ts`, which derives the
// id set from here and then delegates execution.

export type ProjectedWidgetStatus = 'pending' | 'rendered' | 'no-data' | 'failed';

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
  /** Present ⇒ query-backed ⇒ its data must be resolved, not read from the timeline. */
  moduleId?: string;
  status: ProjectedWidgetStatus;
  data?: Record<string, unknown> | null;
  error?: string;
  provenance?: Record<string, unknown>;
  /** #1033: seqs this widget's data depends on, for quarantine checks. */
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
    const w: ProjWidget = map.get(id) ?? { widgetId: id, type: 'chart', title: id, status: 'pending' };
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
        // 20260921-140000: a platform-built widget has no module, and `String(undefined)`
        // would make it look query-backed. An empty moduleId is normalised away so the
        // "does this need resolving" test stays a simple presence check.
        if (!w.moduleId) delete w.moduleId;
        if (typeof p.title === 'string' && p.title) w.title = p.title;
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

/**
 * Which sub-investigation widgets are pinned to the SHARED canvas: a fold over the
 * additive, human-authored `widget.pinned` / `widget.unpinned` events
 * (`payload.sourceSeq` is the seq of the `edge.widget` event). Last event per seq wins.
 *
 * Lifted here alongside the widget fold for feature 20260921-160000, because a canvas
 * that ignores pins is a different canvas from the one the war room renders — which
 * would quietly contradict the connector's own promise to show the same cards.
 */
export function pinnedWidgetSeqs(events: readonly { type: string; payload?: Record<string, unknown> | null }[]): Set<number> {
  const pinned = new Set<number>();
  for (const e of events) {
    if (e.type !== 'widget.pinned' && e.type !== 'widget.unpinned') continue;
    const seq = e.payload?.sourceSeq;
    if (typeof seq !== 'number') continue;
    if (e.type === 'widget.pinned') pinned.add(seq);
    else pinned.delete(seq);
  }
  return pinned;
}

/** True when this widget's data must be resolved per viewer rather than read off the timeline. */
export function needsResolution(w: ProjWidget): boolean {
  return typeof w.moduleId === 'string' && w.moduleId.length > 0;
}
