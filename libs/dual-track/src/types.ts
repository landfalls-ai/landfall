// types.ts — dual-track remediation model (feature 027). While an incident is
// OPEN the investigator maintains TWO tagged, propose-only remediation lanes:
//   • fast-stabilization — the quickest action to regain stability (may be a
//     temporary/"dirty" workaround: rollback, scale-up, flag-off, restart …);
//   • production-mitigation — the durable, root-cause fix.
// Each track proposal is an ORDINARY feature-007 proposal carrying a `track` tag,
// so the approval/dry-run/execute machinery is reused unchanged. Everything here
// is a pure projection of the incident timeline — no new tables, only new fields
// on the `remediation.proposed` event family.

import type { RemediationEvent, RemediationStatus } from '@landfall/remediation';

// Re-export the 007 timeline-event shape so consumers of this lib have one import.
export type { RemediationEvent } from '@landfall/remediation';

/** The two remediation lanes. */
export type RemediationTrackKind = 'fast-stabilization' | 'production-mitigation';

/** `none` = an honest "no safe action found / root cause undetermined" sentinel. */
export type ProposalKind = 'action' | 'none';

/** A single supporting citation for an agent claim (untrusted data, never executed). */
export interface ProvenanceRef {
  sourceType: 'finding' | 'hypothesis' | 'telemetry';
  /** Timeline seq of the supporting event, when applicable. */
  sourceSeq?: number;
  /** Short verbatim snippet — display-only, treated as data. */
  quote: string;
}

/**
 * Base track proposal. Extends the feature-007 `ProposalInput` shape (actionType/
 * params/description/dryRunPreview) so it maps 1:1 onto `remediation.proposed` and
 * the reused execution path consumes it with no change.
 */
export interface TrackProposal {
  remediationId: string;
  track: RemediationTrackKind;
  kind: ProposalKind;
  /** 007 content hash (`versionOf`); an approval binds to this exact version. */
  version: string;
  actionType: string;
  params?: Record<string, unknown>;
  description: string;
  dryRunPreview: string;
  provenance: ProvenanceRef[];
  /** Set when no provenance is available (SC-006 honesty escape hatch). */
  insufficientEvidence?: boolean;
  /** Attribution (FR-008). */
  author: { agentInstanceId?: string };
  /** Lifecycle, derived from the 007 reducer (or `superseded`): `proposed`,
   * `applied-externally`, or a historical approve/execute status on an old
   * timeline (suggest-only remediation, 20260903-223324). */
  status: RemediationStatus | 'superseded';
  /** Timeline seq of the proposing event (for ordering/history). */
  seq?: number;
}

/** Fast-stabilization lane (`track='fast-stabilization'`). Always temporary. */
export interface FastStabilizationProposal extends TrackProposal {
  track: 'fast-stabilization';
  temporary: true;
  /** Estimated impact/scope of the quick action (FR-003). */
  blastRadius: string;
  /** How to reverse it (FR-003). */
  undo: string;
  /** Required pointer to the durable mitigation so a patch is never mistaken for
   * the permanent fix (FR-004). */
  followUpMitigationId?: string;
}

/** Production-mitigation lane (`track='production-mitigation'`). */
export interface ProductionMitigationProposal extends TrackProposal {
  track: 'production-mitigation';
  /** The addressed root cause, or '' when undetermined. */
  rootCause: string;
  /** 0–1 confidence, from the leading hypothesis. */
  rootCauseConfidence?: number;
  /** true → `kind='none'`, honest report instead of a fabricated fix (FR-005/FR-014). */
  rootCauseUndetermined: boolean;
  /** Recommended durable fix. */
  stableFix: string;
}

/** The projection result: current proposal per lane + superseded history. */
export interface RemediationTracks {
  fast: FastStabilizationProposal;
  mitigation: ProductionMitigationProposal;
  /** All prior (superseded) proposals across both lanes, in timeline order. */
  history: TrackProposal[];
  /** When false, tracks are frozen and callers MUST NOT refresh (FR-011). */
  incidentOpen: boolean;
}

/**
 * The value a builder produces — a feature-007 `ProposalInput` PLUS the track tag
 * and track-specific metadata. `RemediationService.propose()` / the diagnosis
 * agent append it verbatim as the `remediation.proposed` payload.
 */
export interface TrackProposalInput {
  remediationId: string;
  track: RemediationTrackKind;
  kind: ProposalKind;
  actionType: string;
  params?: Record<string, unknown>;
  description: string;
  dryRunPreview: string;
  provenance: ProvenanceRef[];
  insufficientEvidence?: boolean;
  agentInstanceId?: string;
  // fast-lane
  temporary?: true;
  blastRadius?: string;
  undo?: string;
  followUpMitigationId?: string;
  // mitigation-lane
  rootCause?: string;
  rootCauseConfidence?: number;
  rootCauseUndetermined?: boolean;
  stableFix?: string;
}

/** Convenience guard used by the projection when reading a timeline event. */
export function isRemediationEvent(e: unknown): e is RemediationEvent {
  return !!e && typeof e === 'object' && typeof (e as RemediationEvent).type === 'string';
}
