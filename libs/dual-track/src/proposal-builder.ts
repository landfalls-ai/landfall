// proposal-builder.ts — pure builders that turn investigator inputs into
// track-tagged proposal values (feature 027). Each returned `TrackProposalInput`
// maps 1:1 onto the feature-007 `ProposalInput` (+ track/provenance), so the
// reused execution path consumes it unchanged. The builders enforce the honesty +
// safety invariants of the spec (FR-003/FR-004/FR-005/FR-014, SC-006) so a caller
// cannot construct a proposal that misrepresents itself.

import type { ProposalKind, ProvenanceRef, TrackProposalInput } from './types';

export interface FastStabilizationInput {
  remediationId: string;
  /** 'action' (default) or 'none' — the honest "no safe quick action" sentinel. */
  kind?: ProposalKind;
  actionType?: string;
  params?: Record<string, unknown>;
  description?: string;
  dryRunPreview?: string;
  /** Required for an action proposal (FR-003). */
  blastRadius?: string;
  /** Required for an action proposal (FR-003). */
  undo?: string;
  /** Required pointer to the mitigation when one exists (FR-004). */
  followUpMitigationId?: string;
  /** Whether a production-mitigation track exists — drives the FR-004 requirement. */
  mitigationExists?: boolean;
  provenance?: ProvenanceRef[];
  agentInstanceId?: string;
}

export interface MitigationInput {
  remediationId: string;
  /** The root cause this fix addresses; empty/undefined ⇒ honest "undetermined". */
  rootCause?: string;
  rootCauseConfidence?: number;
  /** The recommended durable fix; required alongside a known root cause. */
  stableFix?: string;
  actionType?: string;
  params?: Record<string, unknown>;
  description?: string;
  dryRunPreview?: string;
  provenance?: ProvenanceRef[];
  agentInstanceId?: string;
}

function withProvenance(refs: ProvenanceRef[] | undefined): { provenance: ProvenanceRef[]; insufficientEvidence: boolean } {
  const provenance = refs ?? [];
  return { provenance, insufficientEvidence: provenance.length === 0 };
}

/**
 * Build a fast-stabilization proposal. ALWAYS `temporary===true`. An action
 * proposal MUST carry a blast radius and an undo (FR-003); if a mitigation track
 * exists it MUST carry a follow-up pointer to it (FR-004) — both enforced by
 * throwing so an unsafe/misleading proposal can never be persisted.
 */
export function buildFastStabilization(input: FastStabilizationInput): TrackProposalInput {
  const kind: ProposalKind = input.kind ?? 'action';

  // FR-004: a temporary patch must never be presented without its durable follow-up.
  if (input.mitigationExists && !input.followUpMitigationId) {
    throw new Error('buildFastStabilization: followUpMitigationId is required when a production-mitigation exists (FR-004)');
  }

  const prov = withProvenance(input.provenance);

  if (kind === 'none') {
    return {
      remediationId: input.remediationId,
      track: 'fast-stabilization',
      kind: 'none',
      actionType: 'none',
      params: {},
      description: input.description ?? 'No safe fast-stabilization action found for the current event.',
      dryRunPreview: '(no action)',
      temporary: true,
      blastRadius: 'n/a — no action proposed',
      undo: 'n/a — no action proposed',
      followUpMitigationId: input.followUpMitigationId,
      provenance: prov.provenance,
      insufficientEvidence: prov.insufficientEvidence,
      agentInstanceId: input.agentInstanceId,
    };
  }

  // FR-003: an actionable fast fix must be fully described.
  if (!input.actionType) throw new Error('buildFastStabilization: actionType is required for an action proposal');
  if (!input.description) throw new Error('buildFastStabilization: description is required for an action proposal');
  if (!input.blastRadius) throw new Error('buildFastStabilization: blastRadius is required (FR-003)');
  if (!input.undo) throw new Error('buildFastStabilization: undo is required (FR-003)');

  return {
    remediationId: input.remediationId,
    track: 'fast-stabilization',
    kind: 'action',
    actionType: input.actionType,
    params: input.params ?? {},
    description: input.description,
    dryRunPreview: input.dryRunPreview ?? `Would ${input.actionType} (dry-run; no real write).`,
    temporary: true,
    blastRadius: input.blastRadius,
    undo: input.undo,
    followUpMitigationId: input.followUpMitigationId,
    provenance: prov.provenance,
    insufficientEvidence: prov.insufficientEvidence,
    agentInstanceId: input.agentInstanceId,
  };
}

/**
 * Build a production-mitigation proposal. When the root cause + a stable fix are
 * both known it is an `action`; otherwise it is an HONEST `none` sentinel with
 * `rootCauseUndetermined===true` and NO fabricated fix (FR-005/FR-014).
 */
export function buildProductionMitigation(input: MitigationInput): TrackProposalInput {
  const rootCause = (input.rootCause ?? '').trim();
  const stableFix = (input.stableFix ?? '').trim();
  const determined = rootCause.length > 0 && stableFix.length > 0;
  const prov = withProvenance(input.provenance);

  if (!determined) {
    return {
      remediationId: input.remediationId,
      track: 'production-mitigation',
      kind: 'none',
      actionType: 'none',
      params: {},
      description: 'Root cause not yet determined — no durable fix proposed.',
      dryRunPreview: '(no action)',
      rootCause: '',
      rootCauseConfidence: input.rootCauseConfidence,
      rootCauseUndetermined: true,
      stableFix: '',
      provenance: prov.provenance,
      insufficientEvidence: prov.insufficientEvidence,
      agentInstanceId: input.agentInstanceId,
    };
  }

  return {
    remediationId: input.remediationId,
    track: 'production-mitigation',
    kind: 'action',
    actionType: input.actionType ?? 'production-mitigation',
    params: input.params ?? {},
    description: input.description ?? stableFix,
    dryRunPreview: input.dryRunPreview ?? `Would apply durable fix: ${stableFix} (dry-run; no real write).`,
    rootCause,
    rootCauseConfidence: input.rootCauseConfidence,
    rootCauseUndetermined: false,
    stableFix,
    provenance: prov.provenance,
    insufficientEvidence: prov.insufficientEvidence,
    agentInstanceId: input.agentInstanceId,
  };
}
