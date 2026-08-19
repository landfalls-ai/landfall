// types.ts — remediation execution model (feature 007). The safety property is
// the gate: nothing executes without an explicit HUMAN approval bound to the
// exact proposal version, and every write goes through a segregated, dry-run-by-
// default adapter. All state is a projection of the incident timeline.

export type RemediationStatus = 'proposed' | 'approved' | 'executing' | 'executed' | 'failed';
// Feature 20260818 (incident-lifecycle-workflows): 'workflow' — a proposal
// created automatically by a configured lifecycle-stage action step, never by
// a human in the war room or an edge principal. Additive widening only: no
// existing payload is invalidated (same reasoning this codebase's other
// additive union changes, e.g. TriggerSourceSchema, already document).
export type RemediationOrigin = 'war-room' | 'edge' | 'workflow';

/** Minimal timeline event shape the reducer reads (subset of TimelineEventDto). */
export interface RemediationEvent {
  seq?: number;
  type: string;
  actorType?: 'human' | 'system';
  occurredAt?: string;
  payload: Record<string, unknown>;
}

export interface ProposalInput {
  actionType: string;
  params?: Record<string, unknown>;
  description: string;
  dryRunPreview: string;
  origin?: RemediationOrigin;
  humanActorId?: string;
  agentInstanceId?: string;
}

export interface RemediationState {
  remediationId: string;
  version: string;
  status: RemediationStatus;
  origin: RemediationOrigin;
  proposer: { humanActorId?: string; agentInstanceId?: string };
  actionType: string;
  approvedByHuman: boolean;
  approvedVersion?: string;
  approvedBy?: string;
  executed: boolean;
  result?: AdapterResult;
}

export interface AdapterResult {
  ok: boolean;
  simulated: boolean;
  output?: string;
  error?: string;
}

export interface GuardDecision {
  ok: boolean;
  reason?: 'not-approved' | 'approver-not-human' | 'version-mismatch' | 'already-executed' | 'no-adapter' | 'unknown-remediation';
}

export const REMEDIATION_EVENT_TYPES = {
  proposed: 'remediation.proposed',
  approved: 'remediation.approved',
  executing: 'remediation.executing',
  executed: 'remediation.executed',
  failed: 'remediation.failed',
} as const;
