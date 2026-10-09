// needs.ts — what the viewer must act on, and whether an item in context is
// being challenged (spec 20260929-201526, FR-017, FR-024; research R1, R3;
// review findings 1 and 8). Pure.
import type { ContextItem, GovernanceProjection } from '../api/governance';
import type { AwaitedVote, ContextItemVetting } from '../api/vetting';
import type { StoryChallengeFlag } from './story';
import { vettingActorDisplay } from './story';
import { isOwnClaim, viewerPosition } from './votes';

export interface OpenChallenge {
  flags: StoryChallengeFlag[];
  /** Votes to remove and to keep, as the server counts them (its tally). */
  toRemove: number;
  toKeep: number;
  /** The viewer's own current vote on it, when the host knows the viewer. */
  mine?: 'remove' | 'keep';
}

function ms(iso: string | undefined): number {
  const t = Date.parse(iso ?? '');
  return Number.isFinite(t) ? t : -Infinity;
}

/**
 * The challenge still open on an item in context, or null. A vetting entry
 * stays `flagged` forever and keeps every flag ever raised, so "open" is: not
 * removed now, and at least one flag raised after the latest restore or
 * removal (review finding 1). Keep votes never close a challenge; the row
 * keeps showing it with its counts.
 */
export function openChallenge(item: ContextItem, vetting: ContextItemVetting | undefined, viewerHumanActorId?: string): OpenChallenge | null {
  if (!vetting || item.state !== 'in-context' || vetting.state === 'quarantined') return null;
  let cutoff = -Infinity;
  for (const h of vetting.history ?? []) if (h.state === 'restored' || h.state === 'quarantined') cutoff = Math.max(cutoff, ms(h.at));
  for (const r of item.removals) cutoff = Math.max(cutoff, ms(r.quarantinedAt), ms(r.restored?.at));
  const flags = vetting.flags.filter((f) => ms(f.at) > cutoff);
  if (flags.length === 0) return null;
  let mine: OpenChallenge['mine'];
  if (viewerHumanActorId) {
    const v = (vetting.votes ?? []).find((x) => x.actor.humanActorId === viewerHumanActorId && x.actor.kind !== 'agent');
    if (v) mine = v.stance === 'concur' ? 'remove' : 'keep';
  }
  return {
    flags: flags.map((f) => ({ by: vettingActorDisplay(f.actor), at: f.at, ...(f.reason ? { reason: f.reason } : {}) })),
    toRemove: vetting.tally.concur,
    toKeep: vetting.tally.dissent,
    ...(mine ? { mine } : {}),
  };
}

/**
 * The waiting items the viewer's vote can decide, oldest first: the findings
 * the server lists as awaiting their position (the tab badge's set) and the
 * proposals they have not voted on. Empty when the host does not know the
 * viewer: `votesAwaited` is computed for the session regardless, and "you"
 * must never be claimed without a viewer (review finding 8).
 */
export function needsYou(view: Pick<GovernanceProjection, 'items'>, votesAwaited: readonly AwaitedVote[], viewerHumanActorId?: string): ContextItem[] {
  if (!viewerHumanActorId) return [];
  const awaited = new Set(votesAwaited.map((v) => v.claimSeq));
  return view.items
    .filter((item) => {
      if (item.state !== 'waiting' || isOwnClaim(item, viewerHumanActorId)) return false;
      if (item.ref.kind === 'finding') return awaited.has(item.ref.seq);
      return viewerPosition(item, viewerHumanActorId) === undefined;
    })
    .sort((a, b) => ms(a.proposedAt) - ms(b.proposedAt));
}

/** `targetSeq` → vetting entry, for looking items up by `anchorSeq`. */
export function vettingByAnchor(items: readonly ContextItemVetting[]): Map<number, ContextItemVetting> {
  return new Map(items.map((v) => [v.targetSeq, v] as const));
}
