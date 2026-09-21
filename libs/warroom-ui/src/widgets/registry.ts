// registry.ts — the renderer per widget type (pluggable-core US5, T106; research.md
// R19). `WidgetCard` used to `switch` over the type for its body and again for its
// flex basis; both are now lookups here, so a widget type is one registration on
// the catalog side (`@landfall/widget-catalog`'s `WidgetTypePlugin`) and one here.
// The bodies themselves stay in bodies.tsx.
import type React from 'react';
import { WIDGET_TYPES, type WidgetType } from '@landfall/widget-catalog';
import { ChartBody, CodeFindingBody, GeoBody, LogViewBody, StatBody, TableBody, TimelineBody } from './bodies';

/** What every body receives: the (contract-validated) data, and whether the card is in the live refresh cycle. */
export interface WidgetBodyProps {
  data: Record<string, unknown> | null;
  /** True while the card is `refresh === 'live'` (the chart slides instead of redrawing). */
  sliding?: boolean;
  /** 20260921-102919 (brush to zoom): a span was selected on a time axis. Absent ⇒ the body is not brushable. */
  onBrush?: (range: { fromMs: number; toMs: number }) => void;
  /** 20260921-102919: Escape with nothing selected. */
  onZoomOut?: () => void;
  /** 20260921-102919: the canvas-wide hovered time to mirror, and this body's own hover for the others. */
  sharedHoverMs?: number | null;
  onHoverChange?: (ms: number | null) => void;
}

export interface WidgetRenderer<T extends string = WidgetType> {
  readonly type: T;
  readonly Body: React.ComponentType<WidgetBodyProps>;
  /** CSS `flex` shorthand so the wall reflows like the design (chart and map wide). */
  readonly flexBasis: string;
}

/** The flex basis a type gets when its renderer says nothing else (and for an unknown type). */
export const DEFAULT_FLEX_BASIS = '1.5 1 340px';
const WIDE_FLEX_BASIS = '2.4 1 460px';
const TILE_FLEX_BASIS = '1 1 230px';

/** Exhaustive by construction: a new `WidgetType` without a renderer here fails to compile. */
export const WIDGET_RENDERERS: { readonly [T in WidgetType]: WidgetRenderer<T> } = {
  stat: { type: 'stat', Body: StatBody, flexBasis: TILE_FLEX_BASIS },
  chart: { type: 'chart', Body: ChartBody, flexBasis: WIDE_FLEX_BASIS },
  table: { type: 'table', Body: TableBody, flexBasis: DEFAULT_FLEX_BASIS },
  logView: { type: 'logView', Body: LogViewBody, flexBasis: DEFAULT_FLEX_BASIS },
  timeline: { type: 'timeline', Body: TimelineBody, flexBasis: DEFAULT_FLEX_BASIS },
  geo: { type: 'geo', Body: GeoBody, flexBasis: WIDE_FLEX_BASIS },
  codeFinding: { type: 'codeFinding', Body: CodeFindingBody, flexBasis: DEFAULT_FLEX_BASIS },
};

/** The renderer for a type as it arrives on the wire (a string), or undefined for an unknown one. */
export function rendererFor(type: string): WidgetRenderer | undefined {
  return Object.prototype.hasOwnProperty.call(WIDGET_RENDERERS, type) ? WIDGET_RENDERERS[type as WidgetType] : undefined;
}

/** Every catalog type has a renderer (asserted by registry.test.tsx; a missing one is also a compile error above). */
export function rendererSelfCheck(): string[] {
  return WIDGET_TYPES.filter((t) => !rendererFor(t)).map((t) => `no renderer registered for widget type "${t}"`);
}
