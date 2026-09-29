// events.ts — timeline event contracts for confidence & context vetting
// (feature 029). Every flag/vote/decision is an appended, immutable, ATTRIBUTED
// event on the existing incident timeline (Constitution IV). The actor fields
// (humanActorId/agentInstanceId + server-stamped displayName/kind) are flattened
// onto each payload exactly like the edge events (feature 006/024) so every
// downstream reader renders a name — never a raw id.
//
// The core `projectState` ignores these types (forward-compatible), so no new
// tables are needed; `projectVetting` / `projectPathConfidence` /
// `buildWrongContextSummary` fold them.

import type { ActorRef } from '@landfall/edge-consolidation';
import type {
  AdmitInput,
  AutonomousModeInput,
  BuiltEvent,
  DemoteInput,
  FlagInput,
  OverrideInput,
  PathVoteInput,
  PolicyTightenInput,
  PositionInput,
  QuarantineInput,
  RestoreInput,
  StageInput,
  VerificationInput,
  VoteInput,
  WithdrawInput,
} from './types';
import { CLAIM_CLASSES } from './types';
import { splitStatement } from './statement';

export const VETTING_EVENT_TYPES = {
  flagged: 'context.flagged',
  voted: 'context.voted',
  quarantined: 'context.quarantined',
  restored: 'context.restored',
  override: 'context.override',
  pathVoted: 'path.confidence.voted',
} as const;

export type VettingEventType = (typeof VETTING_EVENT_TYPES)[keyof typeof VETTING_EVENT_TYPES];

const VETTING_TYPE_SET: ReadonlySet<string> = new Set(Object.values(VETTING_EVENT_TYPES));

/** Flatten the resolved actor (name + kind) onto the payload so every reader
 * shows a human name, never the raw humanActorId/UUID (feature 024). */
function base(actor: ActorRef | undefined, at: string): Record<string, unknown> {
  if (!actor) return { at };
  return {
    humanActorId: actor.humanActorId,
    agentInstanceId: actor.agentInstanceId,
    edgeAgentLabel: actor.edgeAgentLabel,
    displayName: actor.displayName,
    kind: actor.kind,
    at,
  };
}

/** `context.flagged` — an attributed assertion that a context item is wrong. */
export function flaggedEvent(input: FlagInput, at: string): BuiltEvent {
  return {
    type: VETTING_EVENT_TYPES.flagged,
    payload: {
      ...base(input.actor, at),
      targetSeq: input.targetSeq,
      targetKind: input.targetKind,
      reason: String(input.reason ?? ''),
      selfRetraction: Boolean(input.selfRetraction),
    },
  };
}

/** `context.voted` — one active vote per voter; the latest replaces the prior. */
export function votedEvent(input: VoteInput, at: string): BuiltEvent {
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  return {
    type: VETTING_EVENT_TYPES.voted,
    payload: {
      ...base(input.actor, at),
      targetSeq: input.targetSeq,
      stance: input.stance,
      ...(reason ? { reason } : {}),
    },
  };
}

/** `context.quarantined` — the derived transition, appended by the service when
 * the policy crosses (so quarantine is itself an event, never a side effect). */
export function quarantinedEvent(input: QuarantineInput, at: string): BuiltEvent {
  return {
    type: VETTING_EVENT_TYPES.quarantined,
    payload: {
      ...base(input.actor, at),
      targetSeq: input.targetSeq,
      trigger: input.trigger,
      rejectionReason: String(input.rejectionReason ?? ''),
      ...(input.tallySnapshot ? { tallySnapshot: input.tallySnapshot } : {}),
    },
  };
}

/** `context.restored` — a human appeal that re-admits the item (contestable again). */
export function restoredEvent(input: RestoreInput, at: string): BuiltEvent {
  return {
    type: VETTING_EVENT_TYPES.restored,
    payload: {
      ...base(input.actor, at),
      targetSeq: input.targetSeq,
      reason: String(input.reason ?? ''),
    },
  };
}

/** `context.override` — a human forces quarantine|restore; beats the tally. */
export function overrideEvent(input: OverrideInput, at: string): BuiltEvent {
  return {
    type: VETTING_EVENT_TYPES.override,
    payload: {
      ...base(input.actor, at),
      targetSeq: input.targetSeq,
      decision: input.decision,
      reason: String(input.reason ?? ''),
    },
  };
}

/** `path.confidence.voted` — US3 confidence on a candidate path. Steering signal
 * ONLY: it NEVER affects any item's quarantine state (FR-012). */
export function pathConfidenceEvent(input: PathVoteInput, at: string): BuiltEvent {
  const c = typeof input.confidence === 'number' ? input.confidence : 0;
  const clamped = Math.max(0, Math.min(1, c));
  return {
    type: VETTING_EVENT_TYPES.pathVoted,
    payload: {
      ...base(input.actor, at),
      pathId: String(input.pathId ?? ''),
      label: String(input.label ?? ''),
      confidence: clamped,
    },
  };
}

/** True when an event is one of the vetting event types. */
export function isVettingEvent(e: { type: string }): boolean {
  return !!e && VETTING_TYPE_SET.has(e.type);
}

// ---------------------------------------------------------------------------
// Feature 034 — claim/admission events.
//
// Staging, corroboration, contest, verification, admission, demotion,
// withdrawal and per-engagement policy tightening are each an APPENDED,
// IMMUTABLE, ATTRIBUTED event on the same incident timeline (Constitution IV).
// Nothing here mutates or deletes a claim's originating event, and the admission
// TRANSITION is itself an event rather than a side effect — exactly as feature
// 029 appends `context.quarantined`. `projectState` ignores all of them, so no
// schema change is needed; `projectClaims` folds them.
// ---------------------------------------------------------------------------

export const CLAIM_EVENT_TYPES = {
  staged: 'claim.staged',
  corroborated: 'claim.corroborated',
  contested: 'claim.contested',
  verified: 'claim.verified',
  admitted: 'claim.admitted',
  demoted: 'claim.demoted',
  withdrawn: 'claim.withdrawn',
  policyTightened: 'admission.policy.tightened',
  // Feature 20260920-132909 (US2): a human explicitly toggling agent-only
  // admission on/off for a room. Current state is the LATEST of these two by
  // seq, defaulting to off — a pure fold, no wall clock (see claims.ts).
  autonomousModeEnabled: 'admission.autonomous_mode.enabled',
  autonomousModeDisabled: 'admission.autonomous_mode.disabled',
} as const;

export type ClaimEventType = (typeof CLAIM_EVENT_TYPES)[keyof typeof CLAIM_EVENT_TYPES];

const CLAIM_TYPE_SET: ReadonlySet<string> = new Set(Object.values(CLAIM_EVENT_TYPES));

/** The verification service is the actor on a `claim.verified` event — never the
 * agent that asserted the claim (research.md D6). This is what keeps an agent's
 * *say-so* from ever standing in for the platform's own re-resolution. */
export const VERIFICATION_ACTOR: ActorRef = {
  humanActorId: '',
  agentInstanceId: 'verification-service',
  displayName: 'Verification Service',
  kind: 'agent',
};

/** `claim.staged` — an assertion enters STAGING, not the shared context. */
export function stagedEvent(input: StageInput, at: string): BuiltEvent {
  const cls = CLAIM_CLASSES.includes(input.claimClass) ? input.claimClass : 'causal';
  // Spec 20260929-230000: the one-line statement every reader relies on, and
  // the as-written text only when it differs (statement.ts).
  const { statement, statementText } = splitStatement(input.statement);
  return {
    type: CLAIM_EVENT_TYPES.staged,
    payload: {
      ...base(input.actor, at),
      claimClass: cls,
      statement,
      ...(statementText ? { statementText } : {}),
      provenance: input.provenance ?? [],
      ...(input.descriptorRef ? { descriptorRef: String(input.descriptorRef) } : {}),
      contradicts: (input.contradicts ?? []).filter((n) => Number.isFinite(n)),
      ...(typeof input.confidence === 'number' && Number.isFinite(input.confidence)
        ? { confidence: Math.max(0, Math.min(1, input.confidence)) }
        : {}),
      // Feature 20260920-132909: stamped ONCE, here, at genesis — never
      // re-derived from a downstream (possibly-filtered) events array.
      ...(input.taintedByToolError ? { taintedByToolError: true } : {}),
    },
  };
}

/** `claim.corroborated` / `claim.contested` — a distinct participant's ONE active
 * stance. The author's own position is recorded but counts for nothing. */
export function positionEvent(input: PositionInput, at: string): BuiltEvent {
  const contest = input.position === 'contest';
  return {
    type: contest ? CLAIM_EVENT_TYPES.contested : CLAIM_EVENT_TYPES.corroborated,
    payload: {
      ...base(input.actor, at),
      claimSeq: input.claimSeq,
      position: contest ? 'contest' : 'corroborate',
      reason: String(input.reason ?? ''),
    },
  };
}

/** `claim.verified` — the PLATFORM re-resolved the claim's data descriptor. */
export function verifiedEvent(input: VerificationInput, at: string): BuiltEvent {
  return {
    type: CLAIM_EVENT_TYPES.verified,
    payload: {
      ...base(VERIFICATION_ACTOR, at),
      claimSeq: input.claimSeq,
      outcome: input.outcome === 'failed' ? 'failed' : 'succeeded',
      descriptorRef: String(input.descriptorRef ?? ''),
      detail: String(input.detail ?? ''),
    },
  };
}

/** `claim.admitted` — the DERIVED transition, appended when the bar crosses (or a
 * human overrides), so admission is auditable rather than a silent side effect. */
export function admittedEvent(input: AdmitInput, at: string): BuiltEvent {
  return {
    type: CLAIM_EVENT_TYPES.admitted,
    payload: {
      ...base(input.actor, at),
      claimSeq: input.claimSeq,
      trigger: input.trigger,
      ...(input.outcomeSnapshot ? { outcomeSnapshot: input.outcomeSnapshot } : {}),
      // Feature 20260904-095747 (D2): an admin's reason for a direct admission
      // rides the derived event, so history and the record can say why.
      ...(input.reason ? { reason: String(input.reason).slice(0, 500) } : {}),
    },
  };
}

/** `claim.demoted` — decay / failed verification / human override. NEVER silent. */
export function demotedEvent(input: DemoteInput, at: string): BuiltEvent {
  return {
    type: CLAIM_EVENT_TYPES.demoted,
    payload: {
      ...base(input.actor, at),
      claimSeq: input.claimSeq,
      trigger: input.trigger,
      ...(input.shortfall ? { shortfall: input.shortfall } : {}),
    },
  };
}

/** `claim.withdrawn` — the author retracts. Content is hidden, the event is not
 * deleted (hide-not-delete, exactly as 029's quarantine). */
export function withdrawnEvent(input: WithdrawInput, at: string): BuiltEvent {
  return {
    type: CLAIM_EVENT_TYPES.withdrawn,
    payload: { ...base(input.actor, at), claimSeq: input.claimSeq },
  };
}

/** `admission.policy.tightened` — per-engagement, STRICTER ONLY. Loosening fields
 * in the payload are ignored by the projection (FR-030). */
export function policyTightenedEvent(input: PolicyTightenInput, at: string): BuiltEvent {
  return {
    type: CLAIM_EVENT_TYPES.policyTightened,
    payload: {
      ...base(input.actor, at),
      bars: input.bars ?? {},
      reason: String(input.reason ?? ''),
    },
  };
}

/** `admission.autonomous_mode.enabled` — a human explicitly turns agent-only
 * admission on for this room (feature 20260920-132909, US2). NEVER inferred
 * from activity, silence, or presence — only this event turns it on. */
export function autonomousModeEnabledEvent(input: AutonomousModeInput, at: string): BuiltEvent {
  return {
    type: CLAIM_EVENT_TYPES.autonomousModeEnabled,
    payload: {
      ...base(input.actor, at),
      ...(input.reason ? { reason: String(input.reason).slice(0, 500) } : {}),
    },
  };
}

/** `admission.autonomous_mode.disabled` — a human turns it back off. Any human
 * may do this (unlike enabling, which requires an org admin) — disabling only
 * ever restores the stricter default. */
export function autonomousModeDisabledEvent(input: { actor: ActorRef }, at: string): BuiltEvent {
  return { type: CLAIM_EVENT_TYPES.autonomousModeDisabled, payload: base(input.actor, at) };
}

/** True when an event is one of the claim/admission event types. */
export function isClaimEvent(e: { type: string }): boolean {
  return !!e && CLAIM_TYPE_SET.has(e.type);
}
