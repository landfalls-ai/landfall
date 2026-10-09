// widget-contracts.ts — the typed data contracts per WidgetType. (Feature 003,
// US3: T036.) Feature 20260904-130050 (canvas widgets v3): the type list and the
// closed validators moved to the browser-safe @landfall/widget-catalog, the ONE
// source every surface (engine, agent tools, web, edge, MCP) derives from; this
// module re-exports them so existing engine callers are unchanged and keeps the
// host-side raw→contract shaping helpers.
//
// The hybrid-canvas safety property is unchanged: a module produces DATA only; a
// fixed, typed widget library renders it host-side; contract-invalid data is
// rejected (and routed into the self-debug loop), never rendered; contracts are
// CLOSED and every string is text to the shells.
import {
  WIDGET_TYPES,
  validateWidgetData,
  type ValidationResult,
  type WidgetType,
} from '@landfall/widget-catalog';

export { WIDGET_TYPES, validateWidgetData };
export type { ValidationResult, WidgetType };

/**
 * Shape a module's numeric transform output into its widget type's data contract
 * when the raw payload carried no timestamps (legacy `series: number[]` fixtures).
 * Timestamped shapes go through widget-plan's `shapeSeriesSet` instead.
 */
export function shapeWidgetData(type: WidgetType, series: number[]): Record<string, unknown> {
  switch (type) {
    case 'stat':
      return { value: series.length ? series[series.length - 1] : 0, spark: series.slice(-24) };
    case 'chart':
      return { series: [{ label: 'series', points: series.map((v, i) => ({ t: String(i), v })) }] };
    case 'table':
      return {
        columns: [
          { key: 'i', label: '#', type: 'number' },
          { key: 'v', label: 'value', type: 'number' },
        ],
        rows: series.map((v, i) => ({ i, v })),
      };
    case 'logView':
      return { lines: series.map((v) => ({ message: String(v) })) };
    case 'timeline':
      return { events: series.map((v, i) => ({ t: String(i), label: String(v) })) };
    case 'geo':
      // A bare numeric series names no place; an empty map is the honest render.
      return { points: [] };
    case 'codeFinding':
      // Never query-backed (contracts/codefinding-widget.md); nothing to shape.
      return { codeRef: { owner: '', repo: '', ref: '', permalink: 'https://invalid.example' }, snippet: { lines: [], startLine: 1 } };
    case 'events':
      // A bare numeric series names no actor and no action. The empty list is the
      // honest render; inventing an actor here would put a fabricated principal on a
      // war-room card. (20260921-140000.)
      return { events: [] };
    case 'graph':
      // Likewise: numbers are not a topology.
      return { nodes: [], edges: [] };
  }
}
