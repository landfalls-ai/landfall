// useAdmission (feature 034) — the room's claims projection + mutations.
//
// Task #251 replaced this query's unconditional 1s poll with socket-driven
// invalidation, the same way and for the same reason as `useVetting`: every
// `claim.*` event is already fanned out over the socket the room subscribes to,
// so an admission or a demotion now reaches every viewer within ONE event of
// the append — well inside the 5s realtime window (SC-002), and so does the
// pending-staged count (SC-013). The interval survives only as a fallback for
// when the gateway is unreachable. Leaving this hook polling while `useVetting`
// stopped would have been incoherent: `claim.*` is precisely the half of the
// ticket's `context.*`/`claim.*` push that this cache holds. Mutations invalidate
// the claims cache AND the incident-events cache, because `claim.admitted`
// moving an item into the feed is a re-projection of the event stream, not a
// separate list.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  disableAutonomousMode,
  enableAutonomousMode,
  getClaims,
  overrideClaim,
  positionClaim,
  stageClaim,
  verifyClaim,
  withdrawClaim,
  type Claim,
  type ClaimClass,
  type ClaimsView,
  type Position,
} from '../../api/admission';
import { eventsKey } from './useIncidentEvents';
import { vettingRefetchInterval, VETTING_STALE_MS } from '../vettingRealtime';
import { useWarroomStore } from '../state/warroomStore';
import { stagedSourceSeqsFrom } from '../stagedBadge';
import { shadowExcludedFrom } from '../shadowBadge';

export const claimsKey = (slug: string, incident: string): [string, string, string] => ['claims', slug, incident];

export interface UseAdmission {
  claims: ClaimsView;
  /** Claims that have EARNED shared context — these belong in the main feed. */
  admitted: Claim[];
  /** Claims still in the staging area (opt-in, clearly labeled, never the feed). */
  staged: Claim[];
  admittedSeqs: Set<number>;
  staleSeqs: Set<number>;
  /** #253: feed rows an ENABLED gate would have held. Empty unless the
   * organization is in shadow mode — in which case nothing is actually held. */
  shadowExcludedSeqs: Set<number>;
  stage: (input: { claimClass?: ClaimClass; statement: string; descriptorRef?: string }) => void;
  position: (seq: number, position: Position, reason?: string) => void;
  verify: (seq: number) => void;
  withdraw: (seq: number) => void;
  override: (seq: number, decision: 'admit' | 'demote', reason?: string) => void;
  /** Feature 20260904-095747 (D1): edge rows that are sources of still-staged claims. */
  stagedSourceSeqs: Set<number>;
  /** Feature 20260920-132909 (US2/FR-011). Always read from the projection —
   * never a local optimistic guess. */
  isAutonomousModeOn: boolean;
  enableAutonomousMode: (reason?: string) => void;
  disableAutonomousMode: () => void;
}

const EMPTY: ClaimsView = {
  claims: [],
  admittedSeqs: [],
  staleSeqs: [],
  pendingStagedCount: 0,
  engagementOpen: true,
  // The UNFETCHED placeholder, not the product default: the shipped default is
  // ON (Main-Context Governance FR-027), but until the server has answered for
  // THIS tenant the UI paints no staging affordances it cannot yet stand
  // behind, exactly as it behaved before the feature existed (SC-014). The
  // first response replaces every field here.
  gateEnabled: false,
  mode: 'off',
  wouldExcludeSeqs: [],
  isAutonomousModeOn: false,
  policy: {
    kind: 'incident',
    bars: {
      observation: { corroborators: 1, requireHumanInChain: true, requireMemberCorroborator: false, verificationSubstitutesOneCorroborator: true },
      correlation: { corroborators: 1, requireHumanInChain: true, requireMemberCorroborator: false, verificationSubstitutesOneCorroborator: true },
      causal: { corroborators: 2, requireHumanInChain: true, requireMemberCorroborator: true, verificationSubstitutesOneCorroborator: true },
      directive: { corroborators: 2, requireHumanInChain: true, requireMemberCorroborator: true, verificationSubstitutesOneCorroborator: true },
    },
    freshnessMs: 1_800_000,
    demoteOnStale: false,
    autoAdmitVerifiedObservations: true,
  },
};

export function useAdmission(slug: string, incident: string): UseAdmission {
  const qc = useQueryClient();
  const realtimeConnected = useWarroomStore((s) => s.realtimeConnected);
  const invalidate = (): void => {
    void qc.invalidateQueries({ queryKey: claimsKey(slug, incident) });
    void qc.invalidateQueries({ queryKey: eventsKey(slug, incident) });
  };

  const { data } = useQuery({
    queryKey: claimsKey(slug, incident),
    queryFn: () => getClaims(slug, incident),
    // Realtime pushes invalidate this; a fresh mount within a few seconds
    // (a second subscriber, a tab switch) reuses the cached answer instead of
    // adding to the room-open fan-out (2026-09-03 error sweep).
    staleTime: VETTING_STALE_MS,
    refetchInterval: vettingRefetchInterval(realtimeConnected),
    refetchIntervalInBackground: true,
  });

  const stageM = useMutation({
    mutationFn: (v: { claimClass?: ClaimClass; statement: string; descriptorRef?: string }) => stageClaim(slug, incident, v),
    onSettled: invalidate,
  });
  const positionM = useMutation({
    mutationFn: (v: { seq: number; position: Position; reason?: string }) => positionClaim(slug, incident, v.seq, { position: v.position, reason: v.reason }),
    onSettled: invalidate,
  });
  const verifyM = useMutation({ mutationFn: (seq: number) => verifyClaim(slug, incident, seq), onSettled: invalidate });
  const withdrawM = useMutation({ mutationFn: (seq: number) => withdrawClaim(slug, incident, seq), onSettled: invalidate });
  const overrideM = useMutation({
    mutationFn: (v: { seq: number; decision: 'admit' | 'demote'; reason?: string }) => overrideClaim(slug, incident, v.seq, { decision: v.decision, reason: v.reason }),
    onSettled: invalidate,
  });
  const enableAutonomousModeM = useMutation({
    mutationFn: (reason: string | undefined) => enableAutonomousMode(slug, incident, reason),
    onSettled: invalidate,
  });
  const disableAutonomousModeM = useMutation({
    mutationFn: () => disableAutonomousMode(slug, incident),
    onSettled: invalidate,
  });

  const claims = data ?? EMPTY;
  const admittedClaims = claims.claims.filter((c) => c.state === 'admitted');
  const stagedClaims = claims.claims.filter((c) => c.state === 'staged');
  return {
    claims,
    admitted: admittedClaims,
    staged: stagedClaims,
    admittedSeqs: new Set(claims.admittedSeqs),
    staleSeqs: new Set(claims.staleSeqs),
    shadowExcludedSeqs: shadowExcludedFrom(claims),
    stagedSourceSeqs: stagedSourceSeqsFrom({ staged: stagedClaims, admitted: admittedClaims }),
    stage: (input) => stageM.mutate(input),
    position: (seq, position, reason) => positionM.mutate({ seq, position, reason }),
    verify: (seq) => verifyM.mutate(seq),
    withdraw: (seq) => withdrawM.mutate(seq),
    override: (seq, decision, reason) => overrideM.mutate({ seq, decision, reason }),
    isAutonomousModeOn: claims.isAutonomousModeOn === true,
    enableAutonomousMode: (reason) => enableAutonomousModeM.mutate(reason),
    disableAutonomousMode: () => disableAutonomousModeM.mutate(),
  };
}
