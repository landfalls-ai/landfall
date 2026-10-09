import './widgets.css';

export * from './types';
export { projectWidgets, fromProjected, type ProjWidget, type WidgetEvent } from './projectWidgets';
export { projectEdgeWidgets, findEdgeWidgetBySeq } from './projectEdgeWidgets';
export { projectArtifacts, humanArtifactSize, type ArtifactVM } from './projectArtifacts';
export { WidgetCard, WidgetBody, statusDot, statusBadge, isQuarantinedWidget, widgetSource, agoLabel, widgetEntityKeys, type WidgetCardChrome } from './WidgetCard';
export { WidgetMenu, widgetReference, widgetLink, type WidgetMenuProps } from './WidgetMenu';
export { WidgetInfoBody, INFO_ROW_CAP, type WidgetInfoBodyProps } from './WidgetInfoPanel';
export { statusOf, clockOf, type WidgetState, type WidgetStatus } from './status';
export {
  BRUSH_MIN_MS,
  BRUSH_MIN_PX,
  orderRange,
  clampRange,
  meetsBrushRule,
  keyboardStep,
  rangeChipLabel,
  overrideKeyFor,
  type MsRange,
  type BrushAxis,
} from './viz/brush';
export { flattenWidgetData, toCsv, type FlatCell, type FlatTable } from './flatten';
// The topology widget's ordering step, shared with the second brain's
// architecture picture (feature 20261002-second-brain-learning-cycle): one
// crossing-reduction pass for every dependency graph the product draws.
export { orderWithinRanks } from './viz/graphLayout';
export { ArtifactCard } from './ArtifactCard';
export { Sparkline } from './viz/Sparkline';
export { TimeSeriesChart } from './viz/TimeSeriesChart';
export { WorldMap } from './viz/WorldMap';
export { StatBody, ChartBody, TableBody, LogViewBody, TimelineBody, GeoBody } from './bodies';
export { WIDGET_RENDERERS, rendererFor, rendererSelfCheck, DEFAULT_FLEX_BASIS, type WidgetRenderer, type WidgetBodyProps } from './registry';
