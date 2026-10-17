// events.ts — the `oncall.*` timeline event vocabulary + payload builders/guards
// (feature 028). Appended immutably, incident-scoped + tenant-isolated (Principle
// IV). Paging itself does NOT get a new family — it rides the feature-009
// `comms.message.*` events (with extra fields), so paging stays inside the existing
// approval gate rather than inventing a parallel egress path.

import type { EgressMode, EscalationChainSource, HandoffRecord, OnCallResolution, ScheduleResolution } from './types';

export const ONCALL_EVENT_TYPES = {
  resolved: 'oncall.resolved',
  channelBound: 'oncall.channel.bound',
  channelMirrored: 'oncall.channel.mirrored',
  /** One escalation level was paged (task #243, story #210). This is what the
   * escalation fold reads to know where in the chain an incident already is —
   * there is no in-memory timer state, so a restart or a different replica
   * recomputes the same answer from the timeline. */
  escalationPaged: 'oncall.escalation.paged',
  /** A paged responder answered the page (task #439, story #209). The EXISTENCE
   * of one of these for `(responderId, resolutionSeq)` is the whole idempotency
   * guard — there is no separate ack table and no in-memory flag, so the Slack
   * link and the in-room button converge on the same durable fact no matter
   * which replica served either one (feature 055 FR-004/FR-009/FR-010). */
  pageAcknowledged: 'oncall.page.acknowledged',
  /** The escalation chain ran out of levels with the page still unanswered
   * (task #469, story #210). This is the LOUD end of the chain: `escalation.ts`
   * already treats running off the end as a first-class `chain-exhausted`
   * result rather than a silent stop, and this event is where that result
   * becomes a durable fact in the room. An unanswered page that quietly stops
   * escalating is indistinguishable, to the person waiting, from no incident
   * at all — so the chain ending is recorded, never merely inferred from the
   * absence of a further `oncall.escalation.paged`. */
  escalationExhausted: 'oncall.escalation.exhausted',
  /** One PagerDuty SCHEDULE lookup (story #212/#213, epic #193 P0-3) — current +
   * next shift, or an honest no-coverage/lookup-failed. Deliberately its own type
   * rather than widening `oncall.resolved`: that event's payload is folded by
   * `roster.ts` AND `incident-reader.ts`, both of which would read a schedule
   * payload as a roster with no responders (research.md R4). */
  scheduleResolved: 'oncall.schedule.resolved',
  /** A shift boundary from a resolved schedule actually occurred while its
   * incident was still open (story #213). The durable half of handoff awareness —
   * `HandoffWarning` (the live "hands off in NN minutes") is a derived view and is
   * never persisted; only a handoff that actually happened is. `idempotencyKey`
   * (carried in the payload, mirroring `HandoffRecord`) is what keeps a repeated
   * sweep tick from appending a duplicate. */
  handoffOccurred: 'oncall.handoff.occurred',
  /** An escalation would have fired but was refused because no valid standing
   * approval existed for the org's escalation policy (feature 056/story #211,
   * 2026-08-19). Never conflated with `escalationExhausted` — a missing approval
   * is a configuration/governance gap, not "the chain ran out of people". */
  escalationRefused: 'oncall.escalation.refused',
  /** A native escalation step resolved to nobody when the timer reached it
   * (specs/20261017-130858-native-oncall, review #3). Recorded so the skip is
   * visible in the room, and counted by `attemptedEscalationLevels` as an
   * attempt, so the chain moves on to the next step in the same tick. */
  escalationSkipped: 'oncall.escalation.skipped',
} as const;

export type OnCallEventType = (typeof ONCALL_EVENT_TYPES)[keyof typeof ONCALL_EVENT_TYPES];

/** Which surface an acknowledgement arrived through. Deliberately INFORMATIONAL:
 * it is recorded so a postmortem can say how a responder answered, and it is
 * pointedly NOT part of the idempotency key — acking in the room after acking
 * from Slack (or the reverse) is the same round already answered, not a second
 * one (FR-009/FR-010). */
export type AckChannel = 'slack' | 'room';

export interface BuiltEvent {
  type: string;
  payload: Record<string, unknown>;
}

/** `oncall.resolved` — the roster (possibly empty) or an honest failed/no-oncall
 * marker, with provenance to the PagerDuty query (Principle IV, FR-002). */
export function resolvedEvent(r: OnCallResolution): BuiltEvent {
  return {
    type: ONCALL_EVENT_TYPES.resolved,
    payload: {
      lookupSeq: r.lookupSeq,
      outcome: r.outcome,
      serviceRef: r.serviceRef,
      query: r.query,
      responders: r.responders,
      ...(r.detail ? { detail: r.detail } : {}),
      at: r.at,
    },
  };
}

/** `oncall.channel.bound` — binds the incident to its dedicated Slack channel. */
export function channelBoundEvent(channelRef: string, created: boolean, at: string): BuiltEvent {
  return { type: ONCALL_EVENT_TYPES.channelBound, payload: { channelRef, created, at } };
}

/** `oncall.channel.mirrored` — records a status refresh after a gated send. */
export function channelMirroredEvent(
  channelRef: string,
  statusHash: string,
  pinnedMessageRef: string,
  egressMode: EgressMode,
  at: string,
): BuiltEvent {
  return {
    type: ONCALL_EVENT_TYPES.channelMirrored,
    payload: { channelRef, statusHash, pinnedMessageRef, egressMode, at },
  };
}

/** `oncall.escalation.paged` — records that one chain level was paged, so the
 * escalation fold can tell where the incident already is (task #243). Carries the
 * chain source + policy reference so the timeline says WHY this person was
 * reached, not merely that they were (Principle IV).
 *
 * `resolutionSeq` (added 2026-08-19, feature 056 defect fix — research.md R8):
 * REQUIRED, first parameter, matching `escalationExhaustedEvent`'s existing
 * shape. Without it, `attemptedEscalationLevels()`'s fold read across every
 * paging round of an incident rather than the current one — an incident that
 * re-pages (a new round) would see the previous round's levels as already
 * "attempted" and `resolveNextEscalation` would resolve straight to
 * `chain-exhausted` for a round that never actually escalated. This mirrors
 * `acknowledgedEvent`'s own round-scoping (feature 055) — escalation must be
 * round-scoped the same way acknowledgement already is. */
export function escalationPagedEvent(
  resolutionSeq: number,
  level: number,
  responderIds: string[],
  chainSource: EscalationChainSource,
  policyRef: string,
  at: string,
  /** pluggable-core US4: which provider owns `policyRef` (absent for a fallback chain). */
  providerId?: string,
): BuiltEvent {
  return {
    type: ONCALL_EVENT_TYPES.escalationPaged,
    payload: { resolutionSeq, level, responderIds, chainSource, policyRef, ...(providerId ? { providerId } : {}), at },
  };
}

/** `oncall.page.acknowledged` — a paged responder answered, for ONE paging round.
 *
 * `resolutionSeq` is what makes this round-scoped rather than incident-scoped, and
 * it is the reason it is a required argument rather than something derived later:
 * an acknowledgement of round 1 says nothing about round 2, so escalation must not
 * be able to read a stale ack as an answer to the page it just sent (feature 055
 * research.md R4). `responderId` is also the event's actor — a responder can only
 * ever acknowledge on their own behalf. */
export function acknowledgedEvent(
  responderId: string,
  resolutionSeq: number,
  channel: AckChannel,
  at: string,
): BuiltEvent {
  return {
    type: ONCALL_EVENT_TYPES.pageAcknowledged,
    payload: { responderId, resolutionSeq, channel, at },
  };
}

/** `oncall.escalation.exhausted` — every level of the chain was paged and none
 * was acknowledged (task #469, story #210).
 *
 * `levelsTried` is the ASCENDING LIST of levels, not a count: it is produced by
 * `attemptedEscalationLevels()`, it is what `EscalationStep.attemptedLevels`
 * already carries, and the count is derivable from it while the reverse is not.
 * On a timeline where levels were paged out of order, "levels 1 and 3" and
 * "2 levels" are different facts, and the first is the one a human needs.
 *
 * `chainSource` reuses the shipped `EscalationChainSource` — the SAME vocabulary
 * `oncall.escalation.paged` already persists. Two spellings of the same three
 * concepts inside one incident's timeline would defeat the reason `chainSource`
 * is recorded at all, which is to let a human reading it tell WHY a given person
 * was reached.
 *
 * `policyRef` is omitted from the payload entirely when there is none (a
 * fallback-list or no-chain escalation has no policy), rather than written as an
 * empty string — the same shape `resolvedEvent` uses for its optional `detail`.
 */
export function escalationExhaustedEvent(
  resolutionSeq: number,
  levelsTried: number[],
  chainSource: EscalationChainSource,
  policyRef: string | undefined,
  at: string,
  /** pluggable-core US4: which provider owns `policyRef`; omitted like `policyRef` when absent. */
  providerId?: string,
): BuiltEvent {
  return {
    type: ONCALL_EVENT_TYPES.escalationExhausted,
    payload: {
      resolutionSeq,
      levelsTried,
      chainSource,
      ...(policyRef ? { policyRef } : {}),
      ...(providerId ? { providerId } : {}),
      at,
    },
  };
}

/** `oncall.schedule.resolved` — a schedule lookup: current/next shift, or an
 * honest no-coverage/lookup-failed outcome (Principle IV, never a fabricated
 * shift). Mirrors `resolvedEvent`'s conditional-optional `detail` idiom. */
export function scheduleResolvedEvent(r: ScheduleResolution): BuiltEvent {
  return {
    type: ONCALL_EVENT_TYPES.scheduleResolved,
    payload: {
      lookupSeq: r.lookupSeq,
      outcome: r.outcome,
      scheduleRef: r.scheduleRef,
      current: r.current,
      next: r.next,
      query: r.query,
      ...(r.detail ? { detail: r.detail } : {}),
      at: r.at,
    },
  };
}

/** `oncall.handoff.occurred` — a shift boundary that actually happened while its
 * incident was open. `seq` is stamped by the caller on append (matches
 * `HandoffRecord`'s own shape, `Omit<HandoffRecord, 'seq'>` as the builder input). */
export function handoffOccurredEvent(r: Omit<HandoffRecord, 'seq'>): BuiltEvent {
  return {
    type: ONCALL_EVENT_TYPES.handoffOccurred,
    payload: {
      scheduleRef: r.scheduleRef,
      outgoingResponderId: r.outgoingResponderId,
      outgoingDisplayName: r.outgoingDisplayName,
      incomingResponderId: r.incomingResponderId,
      incomingDisplayName: r.incomingDisplayName,
      handoffAt: r.handoffAt,
      sourceLookupSeq: r.sourceLookupSeq,
      idempotencyKey: r.idempotencyKey,
    },
  };
}

/** Reason an escalation was refused rather than sent (feature 056/story #211,
 * 2026-08-19) — always named, never a bare boolean, so a human reading the
 * timeline knows exactly why (Principle IV). */
export type EscalationRefusalReason = 'no-approval' | 'approval-revoked' | 'approval-version-mismatch';

/** `oncall.escalation.refused` — an escalation would have fired past the
 * timeout, but no valid standing approval existed for the org's escalation
 * policy (feature 056/story #211). Deliberately its own event type, never
 * folded into `escalationExhaustedEvent`'s shape — a missing/revoked/
 * invalidated approval is a governance gap, not "every level was tried". */
export function escalationRefusedEvent(
  resolutionSeq: number,
  reason: EscalationRefusalReason,
  at: string,
): BuiltEvent {
  return {
    type: ONCALL_EVENT_TYPES.escalationRefused,
    payload: { resolutionSeq, reason, at },
  };
}

/** `oncall.escalation.skipped` — a native step reached by the timer had
 * nobody on call. Carries the same round and chain provenance as
 * `oncall.escalation.paged` (so the attempted-level fold scopes it the same
 * way), the chain identity itself, and which schedules were empty. */
export function escalationSkippedEvent(
  resolutionSeq: number,
  level: number,
  chainSource: EscalationChainSource,
  policyRef: string,
  chainId: string,
  scheduleIds: string[],
  at: string,
  providerId?: string,
  /** Display names of `scheduleIds`, in the same order, so the room line can
   * name the schedule ("nobody on call on Platform secondary"), never an id. */
  scheduleNames?: string[],
): BuiltEvent {
  return {
    type: ONCALL_EVENT_TYPES.escalationSkipped,
    payload: {
      resolutionSeq,
      level,
      chainSource,
      policyRef,
      ...(providerId ? { providerId } : {}),
      chainId,
      reason: 'nobody-on-call',
      scheduleIds,
      ...(scheduleNames?.length ? { scheduleNames } : {}),
      at,
    },
  };
}

/** Type guard: is this an `oncall.*` event this lib owns? NOT automatic — every
 * new type must be added to this chain by hand (research.md R4/senior design
 * review correction to 059's data-model.md, which claimed otherwise). */
export function isOnCallEvent(type: string): type is OnCallEventType {
  return (
    type === ONCALL_EVENT_TYPES.resolved ||
    type === ONCALL_EVENT_TYPES.channelBound ||
    type === ONCALL_EVENT_TYPES.channelMirrored ||
    type === ONCALL_EVENT_TYPES.escalationPaged ||
    type === ONCALL_EVENT_TYPES.pageAcknowledged ||
    type === ONCALL_EVENT_TYPES.escalationExhausted ||
    type === ONCALL_EVENT_TYPES.scheduleResolved ||
    type === ONCALL_EVENT_TYPES.handoffOccurred ||
    type === ONCALL_EVENT_TYPES.escalationRefused ||
    type === ONCALL_EVENT_TYPES.escalationSkipped
  );
}
