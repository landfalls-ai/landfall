// types/index.ts — the nine built-in widget types, registered into the shared registry
// in `WIDGET_TYPES` order (pluggable-core US5). Importing this module is what populates
// the registry; catalog.ts does so before it takes its snapshot.
//
// Note the sibling `../types.ts` (the closed wire union and data contracts) is a
// different module: `./types` resolves to that file, this directory is `./types/index`.
import type { WidgetType } from '../types';
import { registerWidgetType, type WidgetTypePlugin } from '../plugin';
import { statWidgetType } from './stat';
import { chartWidgetType } from './chart';
import { tableWidgetType } from './table';
import { logViewWidgetType } from './logView';
import { timelineWidgetType } from './timeline';
import { geoWidgetType } from './geo';
import { codeFindingWidgetType } from './codeFinding';
import { eventsWidgetType } from './events';
import { graphWidgetType } from './graph';

export { statWidgetType, chartWidgetType, tableWidgetType, logViewWidgetType, timelineWidgetType, geoWidgetType, codeFindingWidgetType, eventsWidgetType, graphWidgetType };

/** Exhaustive by construction: a new `WidgetType` member without a plugin here fails to compile. */
export const BUILTIN_WIDGET_TYPES: { readonly [T in WidgetType]: WidgetTypePlugin<T> } = {
  stat: statWidgetType,
  chart: chartWidgetType,
  table: tableWidgetType,
  logView: logViewWidgetType,
  timeline: timelineWidgetType,
  geo: geoWidgetType,
  codeFinding: codeFindingWidgetType,
  events: eventsWidgetType,
  graph: graphWidgetType,
};

// Registration order MUST equal `WIDGET_TYPES` order or `widgetTypeSelfCheck` fails.
for (const plugin of [statWidgetType, chartWidgetType, tableWidgetType, logViewWidgetType, timelineWidgetType, geoWidgetType, codeFindingWidgetType, eventsWidgetType, graphWidgetType]) {
  registerWidgetType(plugin);
}
