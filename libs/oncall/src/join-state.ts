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
