// plainLabels.ts — 2026-09-28 (room copy and declare). The incident's
// document tabs (Status, Postmortem) are views of the war room, and they used
// to print internal vocabulary as-is: a comms message's `status-update`, a
// main-context item's `in-context`. These map each to the plain words a
// responder would use. Unknown values degrade to their words with the
// separators removed, never to an empty badge. (A postmortem timeline entry's
// kind needs no label here: the fold stamps each entry with a plain
// `description`, "shared a finding", which the page prints instead.)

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

/** Where a main-context item ended up (`waiting` | `in-context` | …). */
export function mainContextStateLabel(state: string): string {
  switch (state) {
    case 'in-context':
      return 'in shared context';
    case 'waiting':
      return 'waiting for a vote';
    default:
      return words(state);
  }
}
