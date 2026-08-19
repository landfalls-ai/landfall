// schedule.ts — PURE fold of the incident timeline to the CURRENT on-call SCHEDULE
// resolution (story #212/#213, epic #193 P0-3). Mirrors `roster.ts` exactly: latest
// `oncall.schedule.resolved` wins (a refresh appends a new resolution, never mutates),
// every earlier resolution retained in history for audit (Principle IV). An empty
// timeline (or one with no resolution) is honestly absent with `current: null,
// next: null` — NEVER a fabricated responder (FR-001/FR-002/spec Edge Cases).

import { ONCALL_EVENT_TYPES } from './events';
import type {
  OnCallEvent,
  OnCallResponder,
  ScheduleResolution,
  ScheduleResolutionOutcome,
  ScheduleShift,
} from './types';

const EMPTY: ScheduleResolution = {
  lookupSeq: -1,
  outcome: 'no-coverage',
  scheduleRef: '',
  current: null,
  next: null,
  query: '',
  at: '',
};

function toResponder(raw: unknown): OnCallResponder | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const p = raw as Record<string, unknown>;
  const responderId = String(p.responderId ?? p.id ?? '');
  if (!responderId) return undefined;
  const role = ((): OnCallResponder['role'] => {
    const r = String(p.role ?? 'other');
    return r === 'primary' || r === 'secondary' ? r : 'other';
  })();
  return {
    responderId,
    displayName: String(p.displayName ?? p.name ?? responderId),
    email: typeof p.email === 'string' ? p.email : undefined,
    slackHandle: typeof p.slackHandle === 'string' ? p.slackHandle : undefined,
    slackReachable: p.slackReachable === 'reachable' ? 'reachable' : 'unmatched',
    role,
    escalationPolicyRef: String(p.escalationPolicyRef ?? ''),
    provenance: { lookupSeq: -1, query: '' },
  };
}

function toShift(raw: unknown): ScheduleShift | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const responders = Array.isArray(p.responders)
    ? (p.responders.map(toResponder).filter(Boolean) as OnCallResponder[])
    : [];
  const startsAt = String(p.startsAt ?? '');
  const endsAt = String(p.endsAt ?? '');
  if (!startsAt || !endsAt) return null;
  return { responders, startsAt, endsAt };
}

function toResolution(e: OnCallEvent): ScheduleResolution {
  const p = e.payload ?? {};
  const lookupSeq = typeof p.lookupSeq === 'number' ? p.lookupSeq : (e.seq ?? -1);
  const query = String(p.query ?? '');
  const outcome = ((): ScheduleResolutionOutcome => {
    const o = String(p.outcome ?? 'no-coverage');
    return o === 'resolved' || o === 'lookup-failed' ? o : 'no-coverage';
  })();
  return {
    lookupSeq,
    outcome,
    scheduleRef: String(p.scheduleRef ?? ''),
    // Honesty guard: a non-`resolved` outcome never carries a shift.
    current: outcome === 'resolved' ? toShift(p.current) : null,
    next: outcome === 'resolved' ? toShift(p.next) : null,
    query,
    at: String(p.at ?? e.occurredAt ?? ''),
    detail: typeof p.detail === 'string' ? p.detail : undefined,
  };
}

/** All schedule resolutions in timeline order (oldest → newest). */
export function scheduleHistory(events: OnCallEvent[]): { current: ScheduleResolution; history: ScheduleResolution[] } {
  const resolutions = (events ?? [])
    .filter((e) => e?.type === ONCALL_EVENT_TYPES.scheduleResolved)
    .map(toResolution);
  if (resolutions.length === 0) return { current: EMPTY, history: [] };
  return { current: resolutions[resolutions.length - 1], history: resolutions };
}

/**
 * The CURRENT on-call schedule resolution — the latest `oncall.schedule.resolved`
 * folded from the timeline. Pure & total: same events → same result; never throws
 * on unknown event types; an empty/absent resolution is an honest no-coverage.
 */
export function projectScheduleResolution(events: OnCallEvent[]): ScheduleResolution {
  return scheduleHistory(events).current;
}
