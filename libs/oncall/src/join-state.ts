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
 * A platform-side identity being correlated to a PagerDuty responder: a presence
 * entry, or an authenticated session. Every field is optional because the two
 * sources carry different subsets — presence has no email, a session has no
 * Slack handle.
 */
export interface ResponderIdentity {
  /** Platform actor id — `humanActorId` for presence, the session subject for a request. */
  id?: string;
  email?: string;
  displayName?: string;
}

/**
 * Does this platform identity denote this on-call responder? A responder is
 * identified by PagerDuty; the platform knows people by its own human identity.
 * We match by any available shared handle — the resolved Slack handle, the
 * email, or the display name.
 *
 * Exported because acknowledgement (feature 055) must correlate an authenticated
 * SESSION to a paged responder, and it has to be the same question presence
 * already answers: if a responder is recognized as present in the room, the same
 * person clicking "acknowledge" in that room must be recognized too. Two
 * separate correlations would eventually disagree, and the disagreement would
 * read as "you are not the paged responder" to someone who demonstrably is.
 */
export function matchesResponderIdentity(responder: OnCallResponder, identity: ResponderIdentity): boolean {
  const candidates = new Set(
    [norm(responder.responderId), norm(responder.slackHandle), norm(responder.email), norm(responder.displayName)].filter(
      Boolean,
    ),
  );
  if (candidates.size === 0) return false;
  const identityKeys = [norm(identity.id), norm(identity.email), norm(identity.displayName)].filter(Boolean);
  return identityKeys.some((k) => candidates.has(k));
}

/** Match an on-call responder to a presence entry (presence carries no email). */
function matches(responder: OnCallResponder, p: PresenceEntry): boolean {
  return matchesResponderIdentity(responder, { id: p.humanActorId, displayName: p.displayName });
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
