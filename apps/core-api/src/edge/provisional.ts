// provisional.ts — the vocabulary shared by the resolver that OPENS a
// provisional incident and the sweep that CLOSES one (story #192, task #235).
//
// It lives in its own file because the two halves must agree exactly and they
// run in different processes at different times: the resolver runs on the
// request that declared the intent, the sweep runs on a timer, possibly on a
// different replica, possibly after a redeploy. Anything they disagree about —
// the event type, the payload key, what counts as corroboration — is a
// provisional incident that either never closes or closes while someone is
// working in it.
import type { DeclaredIntent } from '@landfall/contracts';

/**
 * The marker appended right after a provisional incident is seeded. Folded into
 * `IncidentState.provisional` exactly the way feature 036 folds `demo.marked`.
 */
export const EDGE_PROVISIONAL_EVENT = 'edge.provisional';

/** The `source` a provisional incident is triggered with. */
export const EDGE_INVESTIGATION_SOURCE = 'edge-investigation';

/** The actor the sweep appends `status.changed` as. */
export const PROVISIONAL_SWEEP_ACTOR = 'edge-provisional-sweep';

/**
 * `status.changed.reason` written when the grace window elapses uncorroborated.
 * Distinct from feature 036's `completed` so an archived provisional incident
 * is legible in the timeline as "nothing ever confirmed this", not as "this was
 * resolved" — the difference matters to anyone reading the room later, and to
 * anyone tuning the matching against what actually happened.
 */
export const PROVISIONAL_EXPIRED_REASON = 'provisional-uncorroborated';

/**
 * How long a provisional incident waits for a second signal.
 *
 * 30 minutes, and the two failure modes are asymmetric, which is what sets it:
 * too SHORT archives a room out from under an engineer who declared an intent
 * and then spent twenty minutes reading dashboards before anyone else noticed;
 * too LONG leaves an unconfirmed room in the incident list a bit longer. The
 * first is a real interruption, the second is untidiness, so this errs long.
 *
 * Archiving is also not deletion — the timeline survives in full — so the cost
 * of the sweep being wrong in either direction is bounded.
 */
export const PROVISIONAL_GRACE_MS = 30 * 60 * 1000;

/** The `edge.provisional` payload. Every field is server-derived. */
export interface ProvisionalPayload extends Record<string, unknown> {
  /** Always `true`; present so the fold reads the same as `demo.marked`. */
  provisional: true;
  /** The declared category, so the sweep and matcher can group by it. */
  category: string;
  /** The session subject that declared it (never client-supplied). */
  declaredBy: string;
  /** ISO-8601 instant after which the sweep may archive it. */
  provisionalUntil: string;
}

export function provisionalPayload(
  intent: DeclaredIntent,
  humanActorId: string,
  now: Date,
  graceMs: number = PROVISIONAL_GRACE_MS,
): ProvisionalPayload {
  return {
    provisional: true,
    category: intent.category,
    declaredBy: humanActorId,
    provisionalUntil: new Date(now.getTime() + graceMs).toISOString(),
  };
}

/**
 * A short, human-readable title for a provisional incident.
 *
 * Built from the classification and NOTHING else, because the classification is
 * all there is — #231's schema guarantees no raw command line ever arrived. The
 * word "provisional" is in the title on purpose: an incident list is read at a
 * glance, and a room that opened itself must say so where a human will actually
 * see it, not only in a payload field.
 */
export function provisionalTitle(intent: DeclaredIntent): string {
  const what = intent.entityHints.length
    ? intent.entityHints.slice(0, 3).join(', ')
    : 'unspecified target';
  return `Provisional: ${intent.category} investigation (${what})`;
}

/**
 * Does this timeline show a second, independent signal since the incident was
 * opened provisionally?
 *
 * The rule is deliberately blunt about event TYPES: any event after the
 * `edge.provisional` marker counts, whatever it is. Not a curated list of
 * "real" event types — a curated list is a list that goes stale the next time
 * someone adds an event type, and it goes stale in the direction of archiving
 * rooms that had activity in them.
 *
 * It is NOT blunt about actors. Two are excluded, and for the same reason:
 *
 *   * the sweep itself, which would otherwise read its own writes as activity;
 *   * THE ORIGINAL DECLARER. Operator decision, 2026-08-06 (#304 review): a
 *     second signal must be a genuinely independent one. `attach()` calls
 *     `EdgeService.join()` on every attach INCLUDING the `own-open-provisional`
 *     path, and that append is authored by the declarer — so without this, an
 *     engineer who re-declares the same category simply re-joins their own room
 *     and permanently corroborates it. The room then never self-archives even
 *     though nobody but its author ever looked at it, which is the exact
 *     failure this function exists to prevent.
 *
 * Everything else — another engineer's `edge.participant.joined` from a matched
 * intent, a monitoring trigger landing on the same entity, a chat message, a
 * diagnosis run, a widget — is somebody or something other than the original
 * declaration taking an interest, which is what "second signal" was meant to
 * mean.
 *
 * @param declaredBy the marker payload's `declaredBy`. Omitted (or absent from
 *   a pre-#304 marker) means only the sweep is excluded — the previous, laxer
 *   behaviour, which errs toward LEAVING a room open. That is the safe
 *   direction for a missing field: it never closes a room on the strength of
 *   something the payload did not actually say.
 */
export function hasSecondSignal(
  timeline: Array<{ seq?: number; actorId?: string | null } & Record<string, unknown>>,
  markerSeq: number,
  declaredBy?: string,
): boolean {
  return timeline.some(
    (e) =>
      typeof e.seq === 'number' &&
      e.seq > markerSeq &&
      e.actorId !== PROVISIONAL_SWEEP_ACTOR &&
      !(declaredBy !== undefined && e.actorId === declaredBy),
  );
}
