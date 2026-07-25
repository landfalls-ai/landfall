// events.ts — timeline event contracts for dual-track remediation (feature 027).
//
// A track proposal is an ORDINARY feature-007 proposal, so we reuse 007's event
// type (`remediation.proposed`) and its `versionOf` content hash verbatim — a
// track event is just that payload PLUS a `track` tag + track metadata. This is
// what lets `RemediationService.approve()/execute()`, the guard, and the state
// machine consume a track proposal with NO change (they key on `remediation.proposed`
// + remediationId + version and ignore the extra fields).
//
// NOTE (deviation from contracts/dual-track.md §1): the contract sketched the type
// string as `agent.remediation.proposed`. We instead reuse the 007 type
// `remediation.proposed` because the HARD reuse constraint requires approve/execute/
// guard to work verbatim, and those only reduce `remediation.proposed`. Emitting a
// different type would make a track un-approvable. `versionOf` is imported (not
// duplicated) per the tasks. Pre-027 proposals simply lack `track` and are ignored
// by `projectTracks` (backward compatible).

import { REMEDIATION_EVENT_TYPES, versionOf, type RemediationEvent } from '@landfall/remediation';
import type { TrackProposalInput } from './types';

export interface BuiltEvent {
  type: string;
  payload: Record<string, unknown>;
}

export const DUAL_TRACK_EVENT_TYPES = {
  /** Reuses the feature-007 proposal type so approval/execute are inherited. */
  proposed: REMEDIATION_EVENT_TYPES.proposed,
  /** Optional narrative audit marker; not reduced by the 007 executor. */
  superseded: 'agent.remediation.superseded',
} as const;

/**
 * Build the `remediation.proposed` event for one track. The version is the 007
 * content hash over (actionType, params, description) — track metadata does NOT
 * affect the version, so an approval binds to the semantic action only (FR-006).
 */
export function trackProposedEvent(remediationId: string, p: TrackProposalInput, at: string): BuiltEvent {
  const version = versionOf({ actionType: p.actionType, params: p.params, description: p.description });
  const payload: Record<string, unknown> = {
    remediationId,
    version,
    track: p.track,
    kind: p.kind,
    actionType: p.actionType,
    params: p.params ?? {},
    description: p.description,
    dryRunPreview: p.dryRunPreview,
    provenance: p.provenance,
    insufficientEvidence: p.insufficientEvidence ?? false,
    origin: 'war-room',
    agentInstanceId: p.agentInstanceId,
    at,
  };
  if (p.track === 'fast-stabilization') {
    payload.temporary = true;
    payload.blastRadius = p.blastRadius ?? '';
    payload.undo = p.undo ?? '';
    payload.followUpMitigationId = p.followUpMitigationId;
  } else {
    payload.rootCause = p.rootCause ?? '';
    payload.rootCauseConfidence = p.rootCauseConfidence;
    payload.rootCauseUndetermined = p.rootCauseUndetermined ?? false;
    payload.stableFix = p.stableFix ?? '';
  }
  return { type: DUAL_TRACK_EVENT_TYPES.proposed, payload };
}

/** Optional explicit supersession marker (history is also derivable without it). */
export function trackSupersededEvent(
  track: string,
  supersededRemediationId: string,
  bySeq: number,
  at: string,
): BuiltEvent {
  return {
    type: DUAL_TRACK_EVENT_TYPES.superseded,
    payload: { track, supersededRemediationId, bySeq, at },
  };
}

/** True when an event is a track-tagged proposal (a valid `track` in the payload). */
export function isTrackProposal(e: RemediationEvent): boolean {
  if (e?.type !== DUAL_TRACK_EVENT_TYPES.proposed) return false;
  const t = (e.payload ?? {})['track'];
  return t === 'fast-stabilization' || t === 'production-mitigation';
}
