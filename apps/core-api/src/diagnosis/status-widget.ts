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
  /** #1033: the timeline seq of the `agent.hypothesis.raised` event `hypothesis`
   * was read from — carried onto the widget as `sourceSeqs` so a human flagging
   * that exact hypothesis wrong (quarantining its seq) can be reflected here,
   * instead of the widget claiming "signed ✓ · live" for text nobody trusts. */
  hypothesisSeq?: number;
}

/** The logView `data.lines` for the current investigation state. */
export function statusWidgetLines(s: InvestigationStatus): Array<{ message: string }> {
  return [
    { message: `Phase: ${s.phase}` },
    { message: `Findings so far: ${s.findings}` },
    ...(s.hypothesis ? [{ message: `Current hypothesis: ${s.hypothesis}` }] : []),
    ...(s.proposal ? [{ message: `Suggested fix (apply outside Landfall): ${s.proposal}` }] : []),
    { message: `Updated ${new Date().toISOString().slice(11, 19)}Z` },
  ];
}

/** This widget's provenance seqs (#1033) — currently just the hypothesis, when one is set. */
export function statusWidgetSourceSeqs(s: InvestigationStatus): number[] {
  return typeof s.hypothesisSeq === 'number' ? [s.hypothesisSeq] : [];
}
