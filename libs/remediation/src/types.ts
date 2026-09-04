// types.ts — remediation suggestion model (feature 007, redefined by
// 20260903-223324 suggest-only remediation). A remediation is a SUGGESTION a
// human applies outside Landfall; Landfall records the suggestion and the human's
// statement that it was applied externally, and never approves or runs a change
// (constitution v2.0.0, Principle V). All state is a projection of the incident
// timeline. The historical approved/executing/executed/failed statuses are still
// folded so timelines recorded before 2026-09-03 keep reading correctly; nothing
// produces them any more.

export type RemediationStatus =
  | 'proposed'
  | 'applied-externally'
  // Historical only (never produced since suggest-only remediation shipped).
  | 'approved'
  | 'executing'
  | 'executed'
  | 'failed';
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
  /** What the change would touch. Kept under its historical name on the wire. */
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
  /** Set by a `remediation.applied-externally` record naming this remediation. */
  appliedExternally?: { by?: string; at?: string; note?: string; sourceSeq?: number };
  // Historical fields (approve/execute lane, never written since 2026-09-03).
  approvedByHuman: boolean;
  approvedVersion?: string;
  approvedBy?: string;
  executed: boolean;
  result?: AdapterResult;
}

/** Historical shape of an execution result (read-only, old timelines). */
export interface AdapterResult {
  ok: boolean;
  simulated: boolean;
  output?: string;
  error?: string;
}

export const REMEDIATION_EVENT_TYPES = {
  proposed: 'remediation.proposed',
  appliedExternally: 'remediation.applied-externally',
  // Historical only.
  approved: 'remediation.approved',
  executing: 'remediation.executing',
  executed: 'remediation.executed',
  failed: 'remediation.failed',
} as const;
