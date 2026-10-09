// votes.ts — the pure rules behind the Context tab's vote controls (moved out
// of the retired ItemList.tsx, spec 20260929-201526 T014). No React.
import type { ContextItem, ContextItemKind, ProposalVotePosition } from '../api/governance';
import { ruleSentence, authorPerson } from './story';

export type ItemSection = 'waiting' | 'in-context' | 'removed' | 'not-admitted';

/** The actions an item can fire. Mirrors `UseGovernance`'s action half plus
 * the author-only withdraw, which the hook does not carry (the view wires it). */
export interface ItemActions {
  /** The three vote actions may return the call's promise. When they do, a
   * refusal (the server's 409 on a vote that cannot count, for one) is shown
   * inline next to the vote buttons with the server's own message. */
  supportFinding: (seq: number, reason?: string) => void | Promise<unknown>;
  contestFinding: (seq: number, reason?: string) => void | Promise<unknown>;
  voteProposal: (proposalId: string, position: ProposalVotePosition, reason?: string) => void | Promise<unknown>;
  flagItem: (anchorSeq: number, kind: ContextItemKind, reason?: string) => void;
  voteOut: (anchorSeq: number, reason: string) => void;
  keepItem: (anchorSeq: number) => void;
  restoreItem: (anchorSeq: number, reason: string) => void;
  /** Flag with a reason, then (unless self-retracting a finding) vote to
   * remove with the same reason (research R2). May return the call's promise
   * so a refusal shows inline. */
  challenge?: (anchorSeq: number, kind: ContextItemKind, reason: string, opts: { selfRetract: boolean }) => void | Promise<unknown>;
  withdrawFinding?: (seq: number) => void;
  /** An admin's direct admission of a waiting finding, reason required. */
  adminAdmit?: (seq: number, reason: string) => void;
  /** Any person durably marks an admitted finding invalid, reason required. */
  demoteClaim?: (seq: number, reason: string) => void;
}

export function sectionOf(item: Pick<ContextItem, 'state'>): ItemSection {
  switch (item.state) {
    case 'waiting':
      return 'waiting';
    case 'in-context':
      return 'in-context';
    case 'removed':
      return 'removed';
    default:
      return 'not-admitted';
  }
}

export const NO_VOTE_TITLE = 'You are not permitted to vote in this room';

export const OWN_CLAIM_TITLE = 'Posting this already counted as your vote. It needs a vote from someone other than you.';

/** The same rule for a claim your AGENT made, worded as the server words its
 * 409 (`AdmissionService.position`), so the tooltip and a refusal agree. */
export const OWN_AGENT_CLAIM_TITLE = 'Your agent posted this, so it already counts as your vote. It needs a vote from someone other than you.';

export function ownClaimTitle(item: Pick<ContextItem, 'proposer'>): string {
  return item.proposer.kind === 'agent' ? OWN_AGENT_CLAIM_TITLE : OWN_CLAIM_TITLE;
}

/** The text of a refused vote: the server's own message, else a plain fallback. */
export function voteErrorText(err: unknown): string {
  const m = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return m.trim() || 'Your vote was not recorded.';
}

/** Run one action and report a refusal through `onError`, whether it throws
 * or returns a promise that rejects. An action that returns nothing reports
 * nothing (its host shows its own errors). */
export function castVote(run: () => void | Promise<unknown>, onError: (message: string) => void): void {
  let out: void | Promise<unknown>;
  try {
    out = run();
  } catch (err) {
    onError(voteErrorText(err));
    return;
  }
  if (out && typeof (out as Promise<unknown>).then === 'function') {
    (out as Promise<unknown>).then(undefined, (err: unknown) => onError(voteErrorText(err)));
  }
}

/** Whether the viewer proposed this item themselves or through their own agent. */
export function isOwnClaim(item: Pick<ContextItem, 'proposer'>, viewerHumanActorId?: string): boolean {
  return Boolean(viewerHumanActorId && item.proposer.humanActorId === viewerHumanActorId);
}

/** The viewer's standing position on an item, if the host knows who they are.
 * One live vote per person: voting again replaces it. */
export function viewerPosition(item: Pick<ContextItem, 'positions'>, viewerHumanActorId?: string): 'support' | 'oppose' | undefined {
  if (!viewerHumanActorId) return undefined;
  for (let i = item.positions.length - 1; i >= 0; i -= 1) {
    const p = item.positions[i];
    // The author's implied vote (posting it) is never a pressed button.
    if (p.byPosting) continue;
    if (p.by.humanActorId === viewerHumanActorId && p.by.kind !== 'agent') return p.position;
  }
  return undefined;
}

/** What the viewer's vote did, in one sentence. A "not relevant" does not
 * drop a waiting item: a contest holds it out until it is corroborated,
 * withdrawn, or expires. */
export function voteEffectText(
  item: Pick<ContextItem, 'kind' | 'bar'> & Partial<Pick<ContextItem, 'proposer'>>,
  mine: 'support' | 'oppose' | undefined,
  own = false,
): string | null {
  if (own) return item.proposer ? ownClaimTitle({ proposer: item.proposer }) : OWN_CLAIM_TITLE;
  if (!mine) return null;
  const rule = ruleSentence(item.bar, item.proposer ? authorPerson(item.proposer) : undefined);
  if (item.kind === 'proposal') {
    return `You voted ${mine === 'support' ? 'support' : 'oppose'}. ${rule}.`;
  }
  return mine === 'support'
    ? `You voted relevant. ${rule}.`
    : 'You voted not relevant. It stays here, out of the shared context, until someone confirms it, its author withdraws it, or it expires.';
}

/** The server's reason rules for a challenge, checked before sending so a
 * half-done challenge (flag recorded, vote refused) is unlikely (review
 * finding 11): non-empty after trimming, at most 500 characters. */
export const REASON_MAX = 500;
export function reasonProblem(reason: string): string | null {
  const t = reason.trim();
  if (!t) return 'A reason is required.';
  if (t.length > REASON_MAX) return `Keep the reason under ${REASON_MAX} characters.`;
  return null;
}
