// summary.ts — the end-of-incident WRONG-CONTEXT summary (feature 029, US4). A
// pure projection over the vetting state: every flagged/down-voted item with what
// it was, who posted it, the vote outcome, its final state, and the recorded
// rejection reason. Folded into the postmortem as the optional `wrongContext?`
// section (mirrors the existing `voice?` section). Honest about reversals: an item
// quarantined then restored shows `outcome: 'restored'` + `contested: true`. When
// nothing was flagged it returns an explicit note rather than an empty section.

import type { ContextItemVetting, VettingProjection, WrongContextSection, WrongContextSummaryEntry } from './types';

function voteOutcomeStr(item: ContextItemVetting): string {
  return `${item.tally.concur} concur / ${item.tally.dissent} dissent`;
}

/** Was the item quarantined at some point but restored by the end? */
function wasContested(item: ContextItemVetting): boolean {
  const everQuarantined = item.history.some((h) => h.state === 'quarantined');
  return item.state === 'restored' && everQuarantined;
}

function entryFor(item: ContextItemVetting): WrongContextSummaryEntry {
  const outcome: WrongContextSummaryEntry['outcome'] =
    item.state === 'quarantined' ? 'quarantined' : item.state === 'restored' ? 'restored' : 'contested';
  const what = item.rejectionReason || (item.flags[0]?.reason ?? `context item @seq ${item.targetSeq}`);
  return {
    targetSeq: item.targetSeq,
    what,
    postedBy: item.poster.displayName || 'unknown',
    outcome,
    voteOutcome: voteOutcomeStr(item),
    rejectionReason: item.rejectionReason || item.flags[item.flags.length - 1]?.reason || '',
    contested: wasContested(item),
  };
}

/**
 * Build the wrong-context section. Lists 100% of flagged items (SC-003). Empty →
 * `{ entries: [], note: 'No context was flagged.' }` (FR-016).
 */
export function buildWrongContextSummary(projection: VettingProjection): WrongContextSection {
  const flagged = projection.items.filter((i) => i.flags.length > 0);
  if (flagged.length === 0) {
    return { entries: [], note: 'No context was flagged.' };
  }
  const entries = flagged
    .slice()
    .sort((a, b) => a.targetSeq - b.targetSeq)
    .map(entryFor);
  return { entries };
}
