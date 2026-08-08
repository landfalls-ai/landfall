// events.ts — the `oncall.*` timeline event vocabulary + payload builders/guards
// (feature 028). Appended immutably, incident-scoped + tenant-isolated (Principle
// IV). Paging itself does NOT get a new family — it rides the feature-009
// `comms.message.*` events (with extra fields), so paging stays inside the existing
// approval gate rather than inventing a parallel egress path.

import type { EgressMode, EscalationChainSource, OnCallResolution } from './types';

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
 * reached, not merely that they were (Principle IV). */
export function escalationPagedEvent(
  level: number,
  responderIds: string[],
  chainSource: EscalationChainSource,
  policyRef: string,
  at: string,
): BuiltEvent {
  return {
    type: ONCALL_EVENT_TYPES.escalationPaged,
    payload: { level, responderIds, chainSource, policyRef, at },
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

/** Type guard: is this an `oncall.*` event this lib owns? */
export function isOnCallEvent(type: string): type is OnCallEventType {
  return (
    type === ONCALL_EVENT_TYPES.resolved ||
    type === ONCALL_EVENT_TYPES.channelBound ||
    type === ONCALL_EVENT_TYPES.channelMirrored ||
    type === ONCALL_EVENT_TYPES.escalationPaged ||
    type === ONCALL_EVENT_TYPES.pageAcknowledged
  );
}
