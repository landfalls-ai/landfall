// The browser-side view of the widget data contracts. Feature 20260904-130050
// (canvas widgets v3): the per-type data shapes and the type list come from
// @landfall/widget-catalog (browser-safe, dependency-free) — the ONE source the
// engine validates against server-side. The renderer treats every string as text;
// no HTML is ever injected.
import type {
  AuditActor,
  AuditEvent,
  ChartData,
  CodeFindingData,
  EventsData,
  GeoData,
  GraphData,
  GraphEdge,
  GraphNode,
  GraphTrust,
  LogViewData,
  StatData,
  TableData,
  TimelineData,
  WidgetEntityRef,
  WidgetType,
} from '@landfall/widget-catalog';

export type {
  AuditActor,
  AuditEvent,
  ChartData,
  CodeFindingData,
  EventsData,
  GeoData,
  GraphData,
  GraphEdge,
  GraphNode,
  GraphTrust,
  LogViewData,
  StatData,
  TableData,
  TimelineData,
  WidgetEntityRef,
  WidgetType,
};
// `Tone` is deliberately NOT re-exported here: `../ds` already exports it and the
// library index would have two members of that name. It is the same union.

export interface Provenance {
  moduleId: string;
  hash: string;
  pluginCalls: Array<{ source: string; operation: string; fetchedAt: string; partial?: boolean }>;
}

/** A widget as rendered by the dashboard stream: contract-validated data. */
export interface RenderableWidget {
  id: string;
  type: WidgetType;
  title: string;
  data: StatData | ChartData | TableData | LogViewData | TimelineData | GeoData;
  provenance: Provenance;
  /** true when showing last-good data after a failed refresh (US4). */
  stale?: boolean;
  error?: string;
}

export type WidgetStatus = 'pending' | 'rendered' | 'no-data' | 'failed';

/**
 * Feature 20260904-130050: what the card's badge says about freshness. Exactly
 * one of these per card, and `live` ONLY while the widget is in the batched
 * refresh cycle with its last fetch ok (FR-014).
 */
export type WidgetRefreshState = 'live' | 'stale' | 'snapshot' | 'building';

/**
 * The unified view-model every widget renderer consumes — produced either
 * from the war-room timeline projection (`fromProjected`) or from the
 * dashboard realtime stream (`fromRenderable`).
 */
export interface WidgetVM {
  id: string;
  type: string;
  title: string;
  status: WidgetStatus;
  data: Record<string, unknown> | null;
  resource?: string;
  moduleId?: string;
  provenance?: Record<string, unknown>;
  error?: string;
  stale?: boolean;
  /** #1033: timeline seqs this widget's content depends on (e.g. the
   * hypothesis it echoes) — cross-referenced against quarantinedSeqs so a
   * widget stops claiming "signed ✓ · live" for a claim that got flagged
   * wrong and quarantined. Absent/empty means no such dependency is tracked. */
  sourceSeqs?: number[];
  /**
   * Feature 20260817-095429: for an edge (sub-investigation) widget, the seq
   * of the `edge.widget` event this card renders (the identity a pin refers
   * to), the contributor's attribution fields (never the raw id), and any
   * earlier versions the same contributor posted under the same title
   * (superseded, newest first). Absent on diagnosis-agent widgets.
   */
  sourceSeq?: number;
  humanActorId?: string;
  attribution?: { displayName?: string; edgeAgentLabel?: string; kind?: string };
  versions?: WidgetVM[];
  /** Feature 20260817-095429: this edge widget is pinned to the shared canvas. */
  pinned?: boolean;
  /** Feature 20260904-130050: the window the data was read for (card head chip). */
  window?: { from: string; to: string; label: string };
  /** When the data shown was fetched (query-backed) or captured (data-only). */
  fetchedAt?: string;
  capturedAt?: string;
  refresh?: WidgetRefreshState;
  /**
   * Feature 20260921-092354: what the LAST batched render reported for this
   * widget (the engine's per-render provenance with its plugin calls, the
   * resolved window). Kept for the info view; the card face never shows it.
   * Absent for data-only widgets and before the first cycle.
   */
  lastRender?: {
    fetchedAt?: string;
    window?: { from: string; to: string };
    provenance?: Record<string, unknown>;
  };
  /**
   * Feature 20260921-102919 (brush to zoom): this viewer's own window for the
   * widget, set by a brush; the widget is requested for it instead of the canvas
   * window. Viewer-local; never on the timeline.
   */
  override?: { from: string; to: string };
  /**
   * Feature 20260921-112107: the entity the widget's read was about, derived
   * server-side at build and recorded on the render provenance. Absent when no
   * single entity could be derived (a generic `<source>/query` read) or for a
   * widget built before this feature.
   */
  entity?: { kind: string; id: string; label?: string };
}

/** Adapter: dashboard-stream widget → view-model. */
export function fromRenderable(w: RenderableWidget): WidgetVM {
  return {
    id: w.id,
    type: w.type,
    title: w.title,
    status: w.error ? 'failed' : 'rendered',
    data: w.data as unknown as Record<string, unknown>,
    provenance: w.provenance as unknown as Record<string, unknown>,
    error: w.error,
    stale: w.stale,
  };
}
