// plainLabels.ts — 2026-09-28 (room copy and declare). The incident's
// document tabs (Status, Postmortem) are views of the war room, and they used
// to print internal vocabulary as-is: a comms message's `status-update`, a
// postmortem timeline entry's `edge-finding` or `remediation-applied-
// externally`, a main-context item's `in-context`. These map each to the plain
// words a responder would use. Unknown values degrade to their words with the
// separators removed, never to an empty badge.

function words(raw: string): string {
  return raw.replace(/[-_.]+/g, ' ').trim();
}

/** A stakeholder message's kind (`status-update` | `milestone`). */
export function commsKindLabel(kind: string): string {
  switch (kind) {
    case 'status-update':
      return 'update';
    case 'milestone':
      return 'milestone';
    default:
      return words(kind);
  }
}

/**
 * A postmortem timeline entry's kind (`libs/scribe`'s `TimelineEntry.kind`).
 * A shared finding and Beacon's read the same: who wrote it is on the line.
 */
export function timelineKindLabel(kind: string): string {
  switch (kind) {
    case 'finding':
    case 'edge-finding':
      return 'finding';
    case 'hypothesis':
    case 'edge-hypothesis':
      return 'hypothesis';
    case 'edge-query':
      return 'query';
    case 'edge-widget':
      return 'widget';
    case 'edge-action.proposed':
      return 'suggestion';
    case 'remediation-applied-externally':
      return 'applied outside Landfall';
    case 'remediation-executed':
      return 'fix applied';
    case 'remediation-failed':
      return 'fix failed';
    case 'artifact-shared':
      return 'artifact';
    case 'alert-repeated':
      return 'alert repeated';
    case 'alert-recovered':
      return 'alert recovered';
    default:
      return words(kind);
  }
}

/** Where a main-context item ended up (`waiting` | `in-context` | …). */
export function mainContextStateLabel(state: string): string {
  switch (state) {
    case 'in-context':
      return 'in main context';
    case 'waiting':
      return 'waiting for a vote';
    default:
      return words(state);
  }
}
