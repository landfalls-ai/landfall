// @landfall/widget-catalog — the war-room widget catalog (feature 20260904-130050).
// Browser-safe, dependency-free. See specs/20260904-130050-canvas-widgets-v3/contracts/widget-catalog.md.
// pluggable-core US5: each widget type is a `WidgetTypePlugin` (./plugin.ts, ./types/*.ts).
export * from './types';
export * from './validate';
export * from './plugin';
export * from './types/index';
export * from './catalog';
export * from './window';
export * from './gazetteer';
export * from './palette';
export * from './world';
// 20260921-160000: the timeline fold, shared by the war room and the MCP connector.
export { projectWidgets, pinnedWidgetSeqs, readEntity, needsResolution, type ProjWidget, type WidgetEvent, type ProjectedWidgetStatus } from './project';
