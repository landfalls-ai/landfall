// join-state.ts — PURE join of the on-call roster against the participant-presence
// projection (feature 006/024) to derive, per responder: not-joined (never seen in
// presence) | acknowledged | joined-present | joined-left (FR-011/FR-012). The roster
// and general presence stay DISTINCT surfaces — a present participant who is not on
// the roster is never labelled on-call (US3 AC4). Human display names + initials
// only, never a raw id (FR-011).
//
// SINCE FEATURE 055 (task T005/#442) this fold also takes the set of responders who
// acknowledged the CURRENT paging round, and reports `acknowledged` for a responder
// who acknowledged but has no presence at all (FR-007). Presence still wins outright
// (FR-008): a responder who clicked and then walked in is `joined-present`, and one
// who clicked and then left is `joined-left`, because presence is the stronger and
// more current signal and a click can be stale. The historical fact that they also
// acknowledged is not lost — it stays on the timeline, which is the source of truth.
//
// WHAT STAYS OUTSIDE THIS FILE, deliberately: deciding WHICH acknowledgements count.
// Round-scoping (an ack against a superseded `resolutionSeq` is history, not a
// current ack — FR-005/SC-004) is the caller's job, exactly as assembling `presence`
// already is. This function receives both as data and reads no clock, no timeline
// and no database, so it stays a pure fold that can be exhaustively tested with no
// infrastructure.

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

/**
 * The one place the four states are chosen, in the precedence the spec states.
 *
 * Presence is consulted FIRST and settles the answer whenever there is any, so an
 * acknowledgement can only ever upgrade the no-presence case — it can never
 * downgrade `joined-left` back to `acknowledged` for a responder who came and went
 * (FR-008). That ordering is the whole rule, and it is one branch rather than a
 * lookup table so there is no combination to get wrong.
 */
function statusFor(entries: PresenceEntry[], acknowledged: boolean): JoinStatus {
  if (entries.length === 0) return acknowledged ? 'acknowledged' : 'not-joined';
  // Any still-present/away entry → joined-present; only left everywhere → joined-left.
  const stillHere = entries.some((e) => e.status === 'present' || e.status === 'away');
  return stillHere ? 'joined-present' : 'joined-left';
}

/**
 * For each on-call responder, its join state derived from presence and the current
 * round's acknowledgements. Ordered as the roster is. Presence entries that do not
 * match any responder are ignored here (they are general presence, not on-call).
 *
 * @param ackedResponderIds responders who acknowledged the CURRENT paging round,
 *   by `responderId`. Optional, and empty by default: this parameter arrives ahead
 *   of the caller that assembles it from the timeline (feature 055 T015), and the
 *   default is what keeps every existing caller's behaviour byte-identical until
 *   that lands — an omitted set means "no acknowledgements known", which yields
 *   exactly the pre-055 answer rather than a different one. An id in the set that
 *   matches no roster member is ignored, the same way unmatched presence is: this
 *   function reports on the roster it was given and never invents a responder.
 */
export function joinStates(
  roster: OnCallResponder[],
  presence: PresenceEntry[],
  ackedResponderIds: ReadonlySet<string> = new Set(),
): JoinState[] {
  return (roster ?? []).map((r) => {
    const mine = (presence ?? []).filter((p) => matches(r, p));
    return {
      responderId: r.responderId,
      displayName: r.displayName,
      role: r.role,
      join: statusFor(mine, ackedResponderIds.has(r.responderId)),
      initials: initialsOf(r.displayName),
    };
  });
}
