// status-widget.ts — the single "Investigation status" widget (feature 024/026),
// shared by BOTH the initial diagnosis run and the chat reactor so the widget
// definition (id, type, title, line shape) lives in ONE place (T003).
export const STATUS_WIDGET_ID = 'w-status';
export const STATUS_WIDGET_TYPE = 'logView';
export const STATUS_WIDGET_TITLE = 'Investigation status';

export interface InvestigationStatus {
  phase: string;
  findings: number;
  hypothesis: string;
  proposal: string;
}

/** The logView `data.lines` for the current investigation state. */
export function statusWidgetLines(s: InvestigationStatus): Array<{ message: string }> {
  return [
    { message: `Phase: ${s.phase}` },
    { message: `Findings so far: ${s.findings}` },
    ...(s.hypothesis ? [{ message: `Current hypothesis: ${s.hypothesis}` }] : []),
    ...(s.proposal ? [{ message: `Proposed fix (needs approval): ${s.proposal}` }] : []),
    { message: `Updated ${new Date().toISOString().slice(11, 19)}Z` },
  ];
}
