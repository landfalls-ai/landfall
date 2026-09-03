// summary.ts — the end-of-incident WRONG-CONTEXT summary (feature 029, US4). A
// pure projection over the vetting state: every flagged/down-voted item with what
// it was, who posted it, the vote outcome, its final state, and the recorded
// rejection reason. Folded into the postmortem as the optional `wrongContext?`
// section (mirrors the existing `voice?` section). Honest about reversals: an item
// quarantined then restored shows `outcome: 'restored'` + `contested: true`. When
// nothing was flagged it returns an explicit note rather than an empty section.
//
// ── WIDENED FOR FR-050 / FR-006 (Landfall Edge T185) ───────────────────────
//
// THREE THINGS THIS BUILDER USED TO THROW AWAY, ALL OF WHICH ITS OWN SOURCE
// ALREADY CARRIED. The task's wording is exact and worth keeping: *"the data is
// upstream; the section builders flatten it."*
//
//   1. `voteOutcome` is a STRING — "3 concur / 1 dissent" — that discards
//      `ConfidenceTally.concurByKind`, so the record could not tell three humans
//      agreeing from one human and two agents. FR-050 is precisely that
//      distinction. The string is KEPT (the war-room UI renders it) and
//      `voteBreakdown` carries the split back.
//   2. IT NEVER NAMED A VOTER. `projectVetting` held every attributed `Vote` in
//      its accumulator and dropped them building the item list; that is fixed at
//      the source (`vetting.ts`) and `voters` reports them here. FR-050's whole
//      content is naming the humans.
//   3. `contested` collapses quarantine→restore to a BOOLEAN WITH NO
//      TIMESTAMPS, even though `QuarantineDecision.at` carries them.
//      `quarantineWindow` is FR-006's window for the one fact in this section
//      that was true for only part of the incident.
//
// ⚠️ DISPLAY NAMES ONLY. Every name that leaves this file is a `displayName`;
// no `humanActorId` and no `agentInstanceId` reach the record (the rule
// `appendix.ts:28` states and `decay-appendix.spec.ts` asserts by scanning the
// serialized section for a known raw id).

import { validityWindow, type ValidityWindow } from '@landfall/edge-consolidation';
import type {
  ActorRef,
  ContextItemVetting,
  ParticipantKind,
  VettingProjection,
  WrongContextSection,
  WrongContextSummaryEntry,
} from './types';

function voteOutcomeStr(item: ContextItemVetting): string {
  return `${item.tally.concur} concur / ${item.tally.dissent} dissent`;
}

/** A display name, never a raw id — the codebase's own rule. */
function nameOf(actor: ActorRef): string {
  return actor.displayName || 'Participant';
}

function kindOf(actor: ActorRef): ParticipantKind {
  return actor.kind ?? 'member';
}

/** Was the item quarantined at some point but restored by the end? */
function wasContested(item: ContextItemVetting): boolean {
  const everQuarantined = item.history.some((h) => h.state === 'quarantined');
  return item.state === 'restored' && everQuarantined;
}

/**
 * FR-006: the window during which the item was quarantined.
 *
 * Opens at the FIRST quarantining transition (the moment the room stopped
 * trusting it) and closes at the first transition AFTER that which is not a
 * quarantine — a restore. Open when it was still quarantined at the end.
 * Absent entirely when it was never quarantined: a window over a state the item
 * never entered would be a fabricated fact.
 */
function quarantineWindowOf(item: ContextItemVetting): ValidityWindow | undefined {
  const openedAt = item.history.findIndex((h) => h.state === 'quarantined');
  if (openedAt === -1) return undefined;
  const opened = item.history[openedAt];
  const closed = item.history.slice(openedAt + 1).find((h) => h.state !== 'quarantined');
  return validityWindow(
    { seq: opened.seq, at: opened.at },
    closed ? { seq: closed.seq, at: closed.at } : undefined,
  );
}

function entryFor(item: ContextItemVetting): WrongContextSummaryEntry {
  const outcome: WrongContextSummaryEntry['outcome'] =
    item.state === 'quarantined' ? 'quarantined' : item.state === 'restored' ? 'restored' : 'contested';
  const what = item.rejectionReason || (item.flags[0]?.reason ?? `context item @seq ${item.targetSeq}`);
  const window = quarantineWindowOf(item);
  return {
    targetSeq: item.targetSeq,
    what,
    postedBy: item.poster.displayName || 'unknown',
    outcome,
    voteOutcome: voteOutcomeStr(item),
    voteBreakdown: {
      concur: item.tally.concur,
      dissent: item.tally.dissent,
      net: item.tally.net,
      distinctVoters: item.tally.distinctVoters,
      concurByKind: { ...item.tally.concurByKind },
    },
    voters: (item.votes ?? []).map((v) => ({
      by: nameOf(v.actor),
      kind: kindOf(v.actor),
      stance: v.stance,
      ...(v.reason ? { reason: v.reason } : {}),
    })),
    flaggedBy: item.flags.map((f) => ({ by: nameOf(f.actor), kind: kindOf(f.actor), reason: f.reason, at: f.at })),
    rejectionReason: item.rejectionReason || item.flags[item.flags.length - 1]?.reason || '',
    contested: wasContested(item),
    ...(window ? { quarantineWindow: window } : {}),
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
