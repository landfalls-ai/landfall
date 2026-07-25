// roster.ts — PURE fold of the incident timeline to the CURRENT on-call roster
// (feature 028). Latest `oncall.resolved` wins (a refresh appends a new resolution,
// never mutates), while every earlier resolution is retained in history for audit
// (Principle IV). An empty timeline (or one with no resolution) is honestly
// `no-oncall` with an empty roster — NEVER a fabricated responder (FR-002/SC-001).

import { ONCALL_EVENT_TYPES } from './events';
import type {
  OnCallEvent,
  OnCallResolution,
  OnCallResponder,
  ResolutionOutcome,
  RosterHistory,
  SlackReachable,
  OnCallRole,
} from './types';

const EMPTY: OnCallResolution = {
  lookupSeq: -1,
  outcome: 'no-oncall',
  responders: [],
  serviceRef: '',
  query: '',
  at: '',
};

function toResponder(raw: unknown, lookupSeq: number, query: string): OnCallResponder | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const p = raw as Record<string, unknown>;
  const responderId = String(p.responderId ?? p.id ?? '');
  if (!responderId) return undefined;
  const role = ((): OnCallRole => {
    const r = String(p.role ?? 'other');
    return r === 'primary' || r === 'secondary' ? r : 'other';
  })();
  const slackReachable: SlackReachable = p.slackReachable === 'reachable' ? 'reachable' : 'unmatched';
  return {
    responderId,
    displayName: String(p.displayName ?? responderId),
    email: typeof p.email === 'string' ? p.email : undefined,
    slackHandle: typeof p.slackHandle === 'string' ? p.slackHandle : undefined,
    slackReachable,
    role,
    escalationPolicyRef: String(p.escalationPolicyRef ?? ''),
    provenance: { lookupSeq, query },
  };
}

function toResolution(e: OnCallEvent): OnCallResolution {
  const p = e.payload ?? {};
  const lookupSeq = typeof p.lookupSeq === 'number' ? p.lookupSeq : (e.seq ?? -1);
  const query = String(p.query ?? '');
  const outcome = ((): ResolutionOutcome => {
    const o = String(p.outcome ?? 'no-oncall');
    return o === 'resolved' || o === 'lookup-failed' ? o : 'no-oncall';
  })();
  const responders = Array.isArray(p.responders)
    ? (p.responders.map((r) => toResponder(r, lookupSeq, query)).filter(Boolean) as OnCallResponder[])
    : [];
  return {
    lookupSeq,
    // Honesty guard: a non-`resolved` outcome NEVER carries responders.
    outcome,
    responders: outcome === 'resolved' ? responders : [],
    serviceRef: String(p.serviceRef ?? ''),
    query,
    at: String(p.at ?? e.occurredAt ?? ''),
    detail: typeof p.detail === 'string' ? p.detail : undefined,
  };
}

/** All resolutions in timeline order (oldest → newest). */
export function rosterHistory(events: OnCallEvent[]): RosterHistory {
  const resolutions = (events ?? [])
    .filter((e) => e?.type === ONCALL_EVENT_TYPES.resolved)
    .map(toResolution);
  if (resolutions.length === 0) return { current: EMPTY, history: [] };
  return { current: resolutions[resolutions.length - 1], history: resolutions };
}

/**
 * The CURRENT on-call resolution — the latest `oncall.resolved` folded from the
 * timeline. Pure & total: same events → same result; never throws on unknown
 * event types; an empty/absent resolution is honest `no-oncall`.
 */
export function projectRoster(events: OnCallEvent[]): OnCallResolution {
  return rosterHistory(events).current;
}
