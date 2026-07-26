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
  BuiltEvent,
  FlagInput,
  OverrideInput,
  PathVoteInput,
  QuarantineInput,
  RestoreInput,
  VoteInput,
} from './types';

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
  return {
    type: VETTING_EVENT_TYPES.voted,
    payload: {
      ...base(input.actor, at),
      targetSeq: input.targetSeq,
      stance: input.stance,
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
