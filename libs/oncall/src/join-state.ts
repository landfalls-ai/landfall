// join-state.ts — PURE join of the on-call roster against the participant-presence
// projection (feature 006/024) to derive, per responder: not-joined (never seen in
// presence) | joined-present | joined-left (FR-011/FR-012). The roster and general
// presence stay DISTINCT surfaces — a present participant who is not on the roster
// is never labelled on-call (US3 AC4). Human display names + initials only, never a
// raw id (FR-011).

import { initialsOf } from '@landfall/edge-consolidation';
import type { JoinState, JoinStatus, OnCallResponder, PresenceEntry } from './types';

/** Normalize a token used to match a responder against a presence entry. */
function norm(s: string | undefined): string {
  return (s ?? '').trim().toLowerCase();
}

/**
 * Match an on-call responder to a presence entry. A responder is identified by
 * PagerDuty; presence is keyed by the platform's human identity. We match by any
 * available shared handle — the resolved Slack handle, the email, or the display
 * name — so a responder who entered the room (web or edge-agent join) is detected.
 */
function matches(responder: OnCallResponder, p: PresenceEntry): boolean {
  const candidates = new Set(
    [norm(responder.responderId), norm(responder.slackHandle), norm(responder.email), norm(responder.displayName)].filter(
      Boolean,
    ),
  );
  if (candidates.size === 0) return false;
  const presenceKeys = [norm(p.humanActorId), norm(p.displayName)].filter(Boolean);
  return presenceKeys.some((k) => candidates.has(k));
}

function statusFor(entries: PresenceEntry[]): JoinStatus {
  if (entries.length === 0) return 'not-joined';
  // Any still-present/away entry → joined-present; only left everywhere → joined-left.
  const stillHere = entries.some((e) => e.status === 'present' || e.status === 'away');
  return stillHere ? 'joined-present' : 'joined-left';
}

/**
 * For each on-call responder, its join state derived from presence. Ordered as the
 * roster is. Presence entries that do not match any responder are ignored here
 * (they are general presence, not on-call).
 */
export function joinStates(roster: OnCallResponder[], presence: PresenceEntry[]): JoinState[] {
  return (roster ?? []).map((r) => {
    const mine = (presence ?? []).filter((p) => matches(r, p));
    return {
      responderId: r.responderId,
      displayName: r.displayName,
      role: r.role,
      join: statusFor(mine),
      initials: initialsOf(r.displayName),
    };
  });
}
