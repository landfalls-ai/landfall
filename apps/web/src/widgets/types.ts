// The browser-side view of the widget data contracts (feature 003, US3).
// Mirrors @landfall/dashboard-engine's widget-contracts shapes WITHOUT importing
// the engine (which is Node-only: crypto/worker_threads). The engine validates
// produced data against these shapes server-side before it is ever pushed here;
// the renderer treats every string as text — no HTML is ever injected.

export type WidgetType = 'stat' | 'chart' | 'table' | 'logView' | 'timeline';

export interface StatData {
  value: number;
  unit?: string;
  decimals?: number;
  delta?: number;
  trend?: 'up' | 'down' | 'flat';
}
export interface ChartData {
  series: Array<{
    label: string;
    unit?: string;
    decimals?: number;
    points: Array<{ t: string; v: number }>;
  }>;
}
export interface TableData {
  columns: Array<{ key: string; label: string; type: 'string' | 'number' | 'time' }>;
  rows: Array<Record<string, string | number>>;
}
export interface LogViewData {
  lines: Array<{ t?: string; level?: string; message: string; fields?: Record<string, unknown> }>;
  truncated?: boolean;
}
export interface TimelineData {
  events: Array<{ t: string; label: string; kind?: string; detail?: string }>;
}

/** Feature 20260818-202035 (US4): the `codeFinding` widget's data — snapshot
 * at finding time (Clarification Q3), never re-fetched on render. Mirrors
 * `CodeRefSchema`/`CodeFindingWidgetPayloadSchema` in `libs/contracts`, and
 * the shape `codeRefLabel()` (`messageRenderers.tsx`) already renders from
 * for the chat-message badge — same data, two presentations. */
export interface CodeFindingData {
  codeRef: {
    owner: string;
    repo: string;
    ref: string;
    path?: string;
    lineStart?: number;
    lineEnd?: number;
    pullRequestNumber?: number;
    permalink: string;
  };
  snippet: { lines: string[]; startLine: number };
}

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
  data: StatData | ChartData | TableData | LogViewData | TimelineData;
  provenance: Provenance;
  /** true when showing last-good data after a failed refresh (US4). */
  stale?: boolean;
  error?: string;
}

export type WidgetStatus = 'pending' | 'rendered' | 'no-data' | 'failed';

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
