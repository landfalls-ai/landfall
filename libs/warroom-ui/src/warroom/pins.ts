// pins.ts — feature 20260817-095429 (FR-014). Which sub-investigation widgets are
// pinned to the SHARED canvas.
//
// The fold moved to `@landfall/widget-catalog` in feature 20260921-160000, beside the
// widget fold, because the MCP connector's canvas read needs both and a canvas that
// ignores pins is a different canvas from the war room's. Re-exported here so nothing
// downstream changed.
export { pinnedWidgetSeqs } from '@landfall/widget-catalog';
export type PinEventLike = { type: string; payload?: Record<string, unknown> | null };
