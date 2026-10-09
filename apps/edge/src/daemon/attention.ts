// attention.ts — what a room is waiting on from THIS responder, folded from
// the mirror (specs/20260914-090029-edge-desktop-parity, T039; data-model §6).
//
// ⚠️ ONE FOLD, TWO CONSUMERS. The daemon's `attention` read verb feeds the
// Dock badge and the notification (panel/main.ts), and the page reads the
// same numbers. They come from the same function over the same mirror rows
// with the same `@landfall/vetting` projection the server tallies with, so
// the badge can never say "1" while the page shows nothing — the failure
// that makes people stop trusting a badge.
//
// "Awaiting MY vote" needs to know who I am. That is the viewer's
// `humanActorId` (`status.viewer`, a subject rather than a credential); with
// no viewer known — a daemon that is neither signed in nor joined — nothing
// is awaiting anyone and the fold says so with an empty list, never a guess.
import { projectProposals, type ProposalEntry } from '@landfall/vetting';

type ProposalEvent = Parameters<typeof projectProposals>[0][number];

export interface AttentionInput {
  incidentId: string;
  slug: string;
  /** Mirror rows in `seq` order. */
  entries: ReadonlyArray<{ seq: number; type: string; payload: Record<string, unknown> }>;
  /** `status.viewer.humanActorId`. */
  viewerHumanActorId: string | null;
  /** Deliveries the surface has not shown yet, with their tier. */
  pendingDeliveries: ReadonlyArray<{ tier: string }>;
  /** Proposal ids the page already showed this viewer (the lib's `seen`
   * marks) — excluded so a badge does not re-announce what is on screen. */
  seenProposalIds?: readonly string[];
}

export interface AttentionFold {
  votesWaiting: Array<{ incidentId: string; slug: string; proposalId: string; statement: string }>;
  urgentDeliveries: number;
}

/** Open proposals this viewer has not voted on. Latest-position-wins per
 * voter, humans only — the server's own tally rule, via the shared fold. */
export function proposalsAwaiting(proposals: readonly ProposalEntry[], viewerHumanActorId: string | null): ProposalEntry[] {
  if (!viewerHumanActorId) return [];
  return proposals.filter(
    (p) =>
      p.state === 'open' &&
      !p.votes.some((v) => v.actor.kind !== 'agent' && v.actor.humanActorId === viewerHumanActorId),
  );
}

export function foldAttention(input: AttentionInput): AttentionFold {
  const proposals = projectProposals(input.entries as unknown as ProposalEvent[]);
  const seen = new Set(input.seenProposalIds ?? []);
  const votesWaiting = proposalsAwaiting(proposals, input.viewerHumanActorId)
    .filter((p) => !seen.has(p.proposalId))
    .map((p) => ({ incidentId: input.incidentId, slug: input.slug, proposalId: p.proposalId, statement: p.statement }));
  // "Urgent" is any delivery addressed to this participant that surfaces on
  // its own — `next-turn` and `interrupt`. `available-on-read` sits in the
  // mirror until read and is not something to badge about.
  const urgentDeliveries = input.pendingDeliveries.filter((d) => d.tier === 'next-turn' || d.tier === 'interrupt').length;
  return { votesWaiting, urgentDeliveries };
}
