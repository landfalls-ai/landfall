// events.ts — the `oncall.*` timeline event vocabulary + payload builders/guards
// (feature 028). Appended immutably, incident-scoped + tenant-isolated (Principle
// IV). Paging itself does NOT get a new family — it rides the feature-009
// `comms.message.*` events (with extra fields), so paging stays inside the existing
// approval gate rather than inventing a parallel egress path.

import type { EgressMode, OnCallResolution } from './types';

export const ONCALL_EVENT_TYPES = {
  resolved: 'oncall.resolved',
  channelBound: 'oncall.channel.bound',
  channelMirrored: 'oncall.channel.mirrored',
} as const;

export type OnCallEventType = (typeof ONCALL_EVENT_TYPES)[keyof typeof ONCALL_EVENT_TYPES];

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

/** Type guard: is this an `oncall.*` event this lib owns? */
export function isOnCallEvent(type: string): type is OnCallEventType {
  return (
    type === ONCALL_EVENT_TYPES.resolved ||
    type === ONCALL_EVENT_TYPES.channelBound ||
    type === ONCALL_EVENT_TYPES.channelMirrored
  );
}
