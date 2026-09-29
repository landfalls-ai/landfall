// useGovernance — the Main-Context governance view and every vote the
// protected wall widget can cast (specs/20260903-101046-shared-context-
// governance, tasks T020; contracts/governance-view.md).
//
// ONE QUERY, THE EXISTING WRITE ROUTES. The view is a single composed read
// (`getGovernance`). The actions are NOT a new write surface: a finding is
// supported/contested through feature 034's `positionClaim`, a proposal
// through the Edge `voteProposal` route, and flag / vote-out / keep / restore
// through feature 029's vetting routes with `anchorSeq` as the target. The
// widget therefore cannot decide anything the staging panel and the vetting
// panel could not already decide — it is a second window onto the same
// decisions, which is the whole point of a governance VIEW.
//
// WHY EVERY ACTION INVALIDATES FOUR CACHES. A vote here moves state that three
// other surfaces render: the staging panel (`claims`), the vetting panel
// (`vetting`) and the room feed (`incident-events`, re-projected on
// admission/quarantine). The socket push will invalidate them too, one event
// later; invalidating on settle is what makes the caster's OWN screen agree
// with itself before that event lands, the same reason `useVetting` and
// `useAdmission` each invalidate the events cache.
//
// Polling follows the family rule (`vettingRefetchInterval`): none while the
// realtime socket is up — `useLiveRoom` invalidates `governance` on push — and
// the 1s fallback while it is down, so a degraded room degrades rather than
// freezes.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminAdmitClaim, overrideClaim, positionClaim, stageClaim, type ClaimClass } from '../api/admission';
import { getGovernance, voteProposal, type ContextItem, type ContextItemKind, type GovernanceProjection, type ProposalVotePosition } from '../api/governance';
import { flagContext, restoreContext, voteContext, type ContextItemKind as VettingTargetKind } from '../api/vetting';
import { claimsKey } from '../warroom/hooks/useAdmission';
import { eventsKey } from '../warroom/hooks/useIncidentEvents';
import { vettingKey } from '../warroom/hooks/useVetting';
import { useWarroomStore } from '../warroom/state/warroomStore';
import { vettingRefetchInterval } from '../warroom/vettingRealtime';

/** The contract's cache key: `['governance', slug, incidentId]`. Also the key
 * `useLiveRoom`'s `keyFor('governance')` invalidates on push. */
export const governanceKey = (slug: string, incident: string): [string, string, string] => ['governance', slug, incident];

/** Every cache a governance action settles into — the view itself plus the
 * three surfaces that render the same decision. Pure, so the set is testable
 * without a QueryClient. */
export function invalidationKeysFor(slug: string, incident: string): ReadonlyArray<readonly [string, string, string]> {
  return [governanceKey(slug, incident), claimsKey(slug, incident), vettingKey(slug, incident), eventsKey(slug, incident)];
}

/** Which 029 target kind a governance item flags as. A finding's anchor is its
 * `claim.staged` event (`finding`); a proposal's anchor is its
 * `proposal.decided` event, which is a `verdict` (data-model §4). */
export function flagKindFor(item: Pick<ContextItem, 'kind'> | ContextItemKind): VettingTargetKind {
  const kind = typeof item === 'string' ? item : item.kind;
  return kind === 'proposal' ? 'verdict' : 'finding';
}

export interface GovernanceCalls {
  supportFinding: (seq: number, reason?: string) => Promise<void>;
  contestFinding: (seq: number, reason?: string) => Promise<void>;
  voteProposal: (proposalId: string, position: ProposalVotePosition, reason?: string) => Promise<void>;
  flagItem: (anchorSeq: number, kind: ContextItemKind, reason?: string) => Promise<void>;
  /** A vote to REMOVE a main-context item. `reason` is required: the server
   * answers 400 to a reasonless concur on a `claim.staged` / `proposal.decided`
   * target (data-model §4), and the widget shows the reason on the removal trail. */
  voteOut: (anchorSeq: number, reason: string) => Promise<void>;
  keepItem: (anchorSeq: number) => Promise<void>;
  restoreItem: (anchorSeq: number, reason: string) => Promise<void>;
  stage: (statement: string, claimClass: ClaimClass, confidence?: number) => Promise<void>;
  /** An ADMIN's direct admission of a waiting finding, reason required
   * (feature 20260904-095747, D2 / FR-007). The admin route, not `override`:
   * the server's guard asks for the org `admin` relation there, and answers
   * 409 naming the setting when direct admission is off. */
  adminAdmit: (seq: number, reason: string) => Promise<void>;
  /** Feature 20260920-132909 (US3): a human durably marks an already-admitted
   * CLAIM invalid, with a required reason — `AdmissionService.override
   * ({decision:'demote'})`, distinct from `voteOut`'s multi-party quorum
   * above (029). Human-only server-side, no admin relation required — any
   * member may demote, unlike `adminAdmit`. */
  demoteClaim: (seq: number, reason: string) => Promise<void>;
  /** Start a removal vote (spec 20260929-201526, FR-016; research R2): the
   * flag, then the challenger's own vote to remove with the same reason,
   * because a flag alone is not counted as a vote. `selfRetract` (the
   * viewer's own finding) sends the flag only: the server removes a finding
   * its poster flags at once. */
  challenge: (anchorSeq: number, kind: ContextItemKind, reason: string, opts: { selfRetract: boolean }) => Promise<void>;
}

/** The message when the flag landed but the vote did not (review finding 11). */
export function halfChallengeMessage(err: unknown): string {
  const m = err instanceof Error ? err.message.trim() : typeof err === 'string' ? err.trim() : '';
  return `Challenge recorded; your vote to remove was not${m ? `: ${m}` : '.'}`;
}

/** The action → route mapping, with no React in it. The hook wraps each of
 * these in one mutation; a test can call them against a mocked `../api/*`. */
export function governanceCalls(slug: string, incident: string): GovernanceCalls {
  return {
    adminAdmit: (seq, reason) => adminAdmitClaim(slug, incident, seq, reason),
    demoteClaim: (seq, reason) => overrideClaim(slug, incident, seq, { decision: 'demote', reason }),
    supportFinding: (seq, reason) => positionClaim(slug, incident, seq, { position: 'corroborate', ...(reason ? { reason } : {}) }),
    contestFinding: (seq, reason) => positionClaim(slug, incident, seq, { position: 'contest', ...(reason ? { reason } : {}) }),
    voteProposal: async (proposalId, position, reason) => {
      await voteProposal(slug, incident, proposalId, { position, ...(reason ? { reason } : {}) });
    },
    flagItem: (anchorSeq, kind, reason) => flagContext(slug, incident, { targetSeq: anchorSeq, targetKind: flagKindFor(kind), reason: reason ?? '' }),
    voteOut: (anchorSeq, reason) => voteContext(slug, incident, { targetSeq: anchorSeq, stance: 'concur', reason }),
    keepItem: (anchorSeq) => voteContext(slug, incident, { targetSeq: anchorSeq, stance: 'dissent' }),
    restoreItem: (anchorSeq, reason) => restoreContext(slug, incident, { targetSeq: anchorSeq, reason }),
    stage: (statement, claimClass, confidence) => stageClaim(slug, incident, { statement, claimClass, ...(confidence === undefined ? {} : { confidence }) }),
    challenge: async (anchorSeq, kind, reason, opts) => {
      await flagContext(slug, incident, { targetSeq: anchorSeq, targetKind: flagKindFor(kind), reason });
      if (opts.selfRetract) return;
      try {
        await voteContext(slug, incident, { targetSeq: anchorSeq, stance: 'concur', reason });
      } catch (err) {
        throw new Error(halfChallengeMessage(err));
      }
    },
  };
}

export interface UseGovernance {
  view: GovernanceProjection | undefined;
  isLoading: boolean;
  /** The view's load error, or the most recent action's failure (a 400 on a
   * reasonless vote-out surfaces here), whichever is standing. */
  error: Error | null;
  /** An action is in flight (one mutation serves them all). The vote buttons
   * disable on it so a double click cannot send two positions. */
  pending: boolean;
  /** The three votes return the call's promise (2026-09-28, room-trust
   * fixes) so the vote buttons can show a refusal inline, with the server's
   * message: a 409 on a vote that cannot count. It also lands in `error`. The
   * caller must handle the rejection (`castVote` in ItemList does). */
  supportFinding: (seq: number, reason?: string) => Promise<void>;
  contestFinding: (seq: number, reason?: string) => Promise<void>;
  voteProposal: (proposalId: string, position: ProposalVotePosition, reason?: string) => Promise<void>;
  flagItem: (anchorSeq: number, kind: ContextItemKind, reason?: string) => void;
  voteOut: (anchorSeq: number, reason: string) => void;
  keepItem: (anchorSeq: number) => void;
  restoreItem: (anchorSeq: number, reason: string) => void;
  stage: (statement: string, claimClass: ClaimClass, confidence?: number) => void;
  adminAdmit: (seq: number, reason: string) => void;
  demoteClaim: (seq: number, reason: string) => void;
  /** Returns the call's promise so the control can show a refusal inline. */
  challenge: (anchorSeq: number, kind: ContextItemKind, reason: string, opts: { selfRetract: boolean }) => Promise<void>;
}

export function useGovernance(slug: string, incident: string): UseGovernance {
  const qc = useQueryClient();
  const realtimeConnected = useWarroomStore((s) => s.realtimeConnected);

  const { data: view, isLoading, error: queryError } = useQuery({
    queryKey: governanceKey(slug, incident),
    queryFn: () => getGovernance(slug, incident),
    refetchInterval: vettingRefetchInterval(realtimeConnected),
    refetchIntervalInBackground: true,
  });

  // One mutation for every action: they all settle the same way, and the
  // widget's contract exposes no per-action pending state. The thunk is the
  // action already bound to its arguments by `governanceCalls`.
  const action = useMutation({
    mutationFn: (run: () => Promise<void>) => run(),
    onSettled: () => {
      for (const key of invalidationKeysFor(slug, incident)) {
        void qc.invalidateQueries({ queryKey: key });
      }
    },
  });

  const calls = governanceCalls(slug, incident);
  return {
    view,
    isLoading,
    error: queryError ?? action.error ?? null,
    pending: action.isPending,
    supportFinding: (seq, reason) => action.mutateAsync(() => calls.supportFinding(seq, reason)),
    contestFinding: (seq, reason) => action.mutateAsync(() => calls.contestFinding(seq, reason)),
    voteProposal: (proposalId, position, reason) => action.mutateAsync(() => calls.voteProposal(proposalId, position, reason)),
    flagItem: (anchorSeq, kind, reason) => action.mutate(() => calls.flagItem(anchorSeq, kind, reason)),
    voteOut: (anchorSeq, reason) => action.mutate(() => calls.voteOut(anchorSeq, reason)),
    keepItem: (anchorSeq) => action.mutate(() => calls.keepItem(anchorSeq)),
    restoreItem: (anchorSeq, reason) => action.mutate(() => calls.restoreItem(anchorSeq, reason)),
    stage: (statement, claimClass, confidence) => action.mutate(() => calls.stage(statement, claimClass, confidence)),
    adminAdmit: (seq, reason) => action.mutate(() => calls.adminAdmit(seq, reason)),
    demoteClaim: (seq, reason) => action.mutate(() => calls.demoteClaim(seq, reason)),
    challenge: (anchorSeq, kind, reason, opts) => action.mutateAsync(() => calls.challenge(anchorSeq, kind, reason, opts)),
  };
}
