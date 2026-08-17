// statusOverlay.ts — feature 20260817-095429 (FR-004). The diagnosis agent's
// `w-status` widget is an immutable event written by the run (and refreshed
// only by the chat reactor); its "Findings so far" line goes stale the moment
// an edge investigator posts a finding. Overlaying the room's ONE finding
// count (lib/findings.ts) at render time makes the widget and the Status
// page agree by construction, for historical timelines too (no backfill).
import type { WidgetVM } from './types';

export const STATUS_WIDGET_ID = 'w-status';
const LINE_RE = /^Findings so far:\s*\d+/;

export function overlayFindingCount(widget: WidgetVM, count: number): WidgetVM {
  if (widget.id !== STATUS_WIDGET_ID || !widget.data) return widget;
  const lines = widget.data.lines;
  if (!Array.isArray(lines)) return widget;
  let touched = false;
  const next = lines.map((l) => {
    const line = l as { message?: unknown };
    if (typeof line?.message === 'string' && LINE_RE.test(line.message)) {
      touched = true;
      return { ...line, message: `Findings so far: ${count}` };
    }
    return l;
  });
  return touched ? { ...widget, data: { ...widget.data, lines: next } } : widget;
}
