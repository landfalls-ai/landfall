// brief.ts — assembleFrame(): the ContextFrame projection (research.md D7).
//
// Composes EXISTING judgments, never re-derives them: `projectVetting` +
// `projectClaims` + `classifyClaims` (established vs open — the SAME
// gate-off-safe classification `incident-reader.ts`'s `managerBrief()` already
// uses, verbatim), `projectTracks` (open remediation). The incident summary
// itself (title/severity/status/alertSource/alertEntity) is computed by the
// CALLER via the existing `projectState` in `apps/core-api/src/incidents/
// incident-events.ts` and passed in — that function is an app file, not a pure
// library, so this library does not import it; duplicating its logic here
// would let the two drift, which is worse than one extra parameter.
//
// Quarantine (029) targets chat/finding/hypothesis events, never claim.staged
// or remediation.proposed events (confirmed against `vetting.service.ts`'s
// `FLAGGABLE_TYPES`) — so, exactly like `incident-reader.ts`, this function
// does NOT pre-filter its input with `excludeQuarantined`: quarantine-awareness
// for claims is already inside `classifyClaim` (it returns `null`, i.e.
// dropped, for a quarantined claim — see @landfall/mcp-gateway/confidence).
//
// HONEST GAP, recorded rather than hidden: this codebase has no event
// representing "this claim was actively disproven" (AdmissionState is only
// staged/admitted/withdrawn) — `FrameBrief.disproved` is therefore always `[]`
// in this implementation. A withdrawn claim is not the same fact as a disproven
// one, so it is not smuggled in here.
import {
  projectClaims,
  projectVetting,
  type AdmissionPolicy,
  type Claim,
  type VettingEvent,
} from '@landfall/vetting';
import { projectTracks, type RemediationEvent } from '@landfall/dual-track';
import { classifyClaims, type ClaimLike, type ClassifiedClaim, type ConfidenceInputs } from '@landfall/mcp-gateway';
import type { ContextFrame, FrameBrief, FrameBriefItem, FrameEvent, FrameIncidentSummary, FrameParticipant } from './types';

/** Narrow feature 034's `Claim` to `classifyClaims`'s input shape — the exact
 * conversion `incident-reader.ts`'s private `toClaimLikes` already performs,
 * duplicated here (not imported: that function is private to an app file this
 * pure library must not depend on) so both call sites stay in sync by being
 * simple enough to eyeball, not by sharing an import. */
export function toClaimLikes(claims: readonly Claim[]): ClaimLike[] {
  return claims.map((c) => ({
    seq: c.seq,
    statement: c.statement,
    claimClass: (['observation', 'correlation', 'causal', 'directive'] as const).includes(
      c.class as never,
    )
      ? (c.class as ClaimLike['claimClass'])
      : 'causal',
    humanInChain: c.author?.kind !== 'agent',
  }));
}

function verifiedSeqsOf(events: FrameEvent[]): Set<number> {
  const out = new Set<number>();
  for (const e of events) {
    if (e.type !== 'claim.verified') continue;
    const p = e.payload;
    if (p['outcome'] === 'succeeded' && Number.isFinite(Number(p['claimSeq']))) {
      out.add(Number(p['claimSeq']));
    }
  }
  return out;
}

function authorDisplayName(actor: { displayName?: string; edgeAgentLabel?: string } | undefined): string {
  return actor?.displayName || actor?.edgeAgentLabel || 'Participant';
}

function briefItemFor(claim: ClassifiedClaim, byName: string): FrameBriefItem {
  return { seq: claim.seq, statement: claim.statement, by: byName, basis: claim.basis };
}

/** The gate/policy input — the same shape `AdmissionGateService.effectiveGate`
 * already returns, so a caller passes it straight through with no adaptation. */
export interface FrameGate {
  policy?: AdmissionPolicy;
  gateEnabled: boolean;
  gateEnabledAt?: string;
}

export interface AssembleFrameOptions {
  gate: FrameGate;
  incident: FrameIncidentSummary;
  incidentOpen: boolean;
  nowIso: string;
  /** now minus the last folded event's occurredAt — computed by the caller,
   * since deriving "now" itself must never happen inside a pure function. */
  freshnessMs: number;
  version: number;
  asOfSeq: number;
}

/**
 * Assemble the current ContextFrame from an already-loaded (RAW, unfiltered —
 * see file header) timeline plus the current live-presence list. Pure and
 * total: every time-dependent value is a parameter, never read from the wall
 * clock inside this function.
 */
export function assembleFrame(
  events: FrameEvent[],
  presence: FrameParticipant[],
  opts: AssembleFrameOptions,
): ContextFrame {
  const vettingEvents = events as unknown as VettingEvent[];
  const vetting = projectVetting(vettingEvents);
  const quarantinedSeqs = new Set(vetting.quarantinedSeqs);

  const claimsProjection = projectClaims(vettingEvents, {
    ...(opts.gate.policy ? { policy: opts.gate.policy } : {}),
    gateEnabled: opts.gate.gateEnabled,
    ...(opts.gate.gateEnabledAt ? { gateEnabledAt: opts.gate.gateEnabledAt } : {}),
    now: opts.nowIso,
  });
  const claimBySeq = new Map(claimsProjection.claims.map((c) => [c.seq, c] as const));

  const confidenceInputs: ConfidenceInputs = {
    gateEnabled: opts.gate.gateEnabled,
    admittedSeqs: new Set(claimsProjection.admittedSeqs),
    quarantinedSeqs,
    verifiedSeqs: verifiedSeqsOf(events),
  };
  const classified = classifyClaims(toClaimLikes(claimsProjection.claims), confidenceInputs);

  const brief: FrameBrief = { established: [], workingTheory: [], disproved: [], open: [] };
  for (const claim of classified) {
    const byName = authorDisplayName(claimBySeq.get(claim.seq)?.author);
    if (claim.confidence === 'established') brief.established.push(briefItemFor(claim, byName));
    else brief.workingTheory.push(briefItemFor(claim, byName));
  }

  const tracks = projectTracks(events as unknown as RemediationEvent[], opts.incidentOpen);
  for (const proposal of [tracks.fast, tracks.mitigation]) {
    if (proposal.kind === 'none') continue;
    brief.open.push({
      seq: proposal.seq ?? -1,
      statement: proposal.description,
      by: 'diagnosis-agent',
      basis: `remediation-${proposal.status}`,
    });
  }

  return {
    version: opts.version,
    asOfSeq: opts.asOfSeq,
    freshnessMs: opts.freshnessMs,
    incident: opts.incident,
    brief,
    participants: presence,
  };
}
