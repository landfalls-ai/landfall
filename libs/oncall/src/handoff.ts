// handoff.ts — PURE handoff-warning decision + durable-handoff-record projection
// (story #213, epic #193 P0-3). No I/O, no clock read internally, no randomness:
// every function receives `now` (or a full timeline) as data, exactly like
// `escalation.ts` ("No I/O, no clock, no randomness") and `join-state.ts` ("reads
// no clock, no timeline and no database, so it stays a pure fold that can be
// exhaustively tested with no infrastructure"). The caller reads the wall clock
// at the HTTP/sweep boundary, never here.

import { ONCALL_EVENT_TYPES } from './events';
import type { HandoffRecord, HandoffWarning, OnCallEvent, ScheduleResolution } from './types';

/**
 * A shift boundary falling inside the warning window of `nowIso`, or `null` when
 * there is no current/next pair to hand off between, or the boundary is outside
 * the window. `warningMinutes` is the org's configured window (already resolved
 * to a default by the caller — this function takes no default of its own).
 */
export function dueHandoffWarning(
  resolution: ScheduleResolution,
  warningMinutes: number,
  nowIso: string,
): HandoffWarning | null {
  if (resolution.outcome !== 'resolved') return null;
  if (!resolution.current || !resolution.next) return null;

  const nowMs = Date.parse(nowIso);
  const endsAtMs = Date.parse(resolution.current.endsAt);
  if (!Number.isFinite(nowMs) || !Number.isFinite(endsAtMs)) return null;

  const minutesUntil = Math.round((endsAtMs - nowMs) / 60_000);
  if (minutesUntil < 0 || minutesUntil > warningMinutes) return null;

  const outgoing = resolution.current.responders[0];
  const incoming = resolution.next.responders[0];
  if (!outgoing || !incoming) return null;

  return { outgoing, incoming, handoffAt: resolution.current.endsAt, minutesUntil };
}

/** Deterministic idempotency key for one handoff — the mechanism that keeps a
 * repeated sweep tick from appending a duplicate `oncall.handoff.occurred`
 * (FR-006). Same triple → same key, always. */
export function handoffIdempotencyKey(incidentId: string, scheduleRef: string, handoffAtIso: string): string {
  return `${incidentId}:${scheduleRef}:${handoffAtIso}`;
}

function toHandoffRecord(e: OnCallEvent): HandoffRecord | undefined {
  const p = e.payload ?? {};
  const scheduleRef = String(p.scheduleRef ?? '');
  const outgoingResponderId = String(p.outgoingResponderId ?? '');
  const incomingResponderId = String(p.incomingResponderId ?? '');
  const handoffAt = String(p.handoffAt ?? '');
  const idempotencyKey = String(p.idempotencyKey ?? '');
  if (!scheduleRef || !outgoingResponderId || !incomingResponderId || !handoffAt || !idempotencyKey) return undefined;
  return {
    seq: e.seq ?? -1,
    scheduleRef,
    outgoingResponderId,
    outgoingDisplayName: String(p.outgoingDisplayName ?? outgoingResponderId),
    incomingResponderId,
    incomingDisplayName: String(p.incomingDisplayName ?? incomingResponderId),
    handoffAt,
    sourceLookupSeq: typeof p.sourceLookupSeq === 'number' ? p.sourceLookupSeq : -1,
    idempotencyKey,
  };
}

/** Every durable handoff record folded from the timeline, oldest → newest. Total
 * and order-independent, matching `attemptedEscalationLevels`'s own honesty
 * posture: a malformed payload is skipped rather than throwing. */
export function projectHandoffRecords(events: OnCallEvent[]): HandoffRecord[] {
  return (events ?? [])
    .filter((e) => e?.type === ONCALL_EVENT_TYPES.handoffOccurred)
    .map(toHandoffRecord)
    .filter((r): r is HandoffRecord => r !== undefined);
}

/** Whether a handoff with this idempotency key has already been recorded — the
 * re-check the append path runs INSIDE its OCC retry loop (mirrors
 * `appendAckIfAbsent`'s re-check-inside-the-loop shape, research.md R5). */
export function handoffAlreadyRecorded(events: OnCallEvent[], idempotencyKey: string): boolean {
  return projectHandoffRecords(events).some((r) => r.idempotencyKey === idempotencyKey);
}
