// vettingRealtime.ts — which TanStack Query caches a pushed timeline event
// invalidates, and what the polling fallback is (story #203 / task #251).
//
// WHY THIS IS A PURE MODULE. Before this, `useVetting` and `useAdmission` each
// polled twice a second at `refetchInterval: 1000` — four requests per second
// per open war room, forever, whether or not anything had happened — even
// though `incidents.service.ts` has always fanned every one of these events out
// over the realtime bus the room is ALREADY subscribed to. The mapping below is
// the whole decision, so it lives somewhere it can be tested exhaustively
// rather than inline in a `useEffect` that jest cannot reach (the web unit
// suite runs without jsdom and deliberately never imports the API client).
//
// THE RULE IS PREFIX-MATCHED, NOT ENUMERATED. `context.*` and `claim.*` are
// matched on their prefix rather than against a checked-in list of the twelve
// event types that exist today, because the failure mode of the two designs is
// not symmetric: a new event type added to `libs/vetting/src/events.ts` and
// missed here would leave the panel showing stale state with no poll left to
// paper over it, whereas an unknown `claim.*` merely costs one refetch. Silent
// staleness in the surface whose entire job is "this needs your vote" is the
// worse outcome, so the open set wins.

/** The caches this module knows how to invalidate. */
export type VettingCache = 'vetting' | 'paths' | 'claims' | 'attention';

/** The cadence the room falls back to when the realtime gateway is unreachable.
 * Same 1s the app polled at unconditionally before this change. */
export const VETTING_POLL_FALLBACK_MS = 1000;

/**
 * Which caches a pushed `incident.event` of this type invalidates.
 *
 * Returns a stable, de-duplicated, alphabetically-ordered list so callers (and
 * tests) get the same answer for the same input every time. An absent, empty or
 * unrelated type invalidates nothing — the timeline cache itself is patched in
 * place by `useLiveRoom` and never goes through here.
 */
export function vettingCachesFor(type: string | null | undefined): VettingCache[] {
  if (typeof type !== 'string' || type.length === 0) return [];

  const caches = new Set<VettingCache>();

  // 029 — flag / vote / quarantine / restore / override. Every one of them can
  // move an item between the vetting states the panel renders, and any of them
  // can land on something this participant authored or cited.
  if (type.startsWith('context.')) {
    caches.add('vetting');
    caches.add('attention');
  }

  // 034 — stage / corroborate / contest / verify / admit / demote / withdraw.
  // `claim.admitted` also moves the claim into the room feed, but that is the
  // timeline cache's job and `useLiveRoom` has already patched it.
  if (type.startsWith('claim.')) {
    caches.add('claims');
    caches.add('attention');
  }

  // 029's US3 steering signal. Not named in the ticket (which says
  // `context.*`/`claim.*`) but it is the third query `useVetting` owns, and it
  // polled at the same 1s: dropping the poll without this would leave path
  // confidence frozen until a remount. Its own prefix, so it is its own rule.
  if (type.startsWith('path.confidence.')) {
    caches.add('paths');
  }

  // Closing the incident freezes vetting and empties every attention list
  // (`deriveIncidentOpen` / `deriveEngagementOpen` in libs/vetting). While the
  // 1s poll existed this corrected itself within a second no matter what; with
  // the poll gone it has to be pushed, or a closed room keeps soliciting votes.
  if (type === 'status.changed') {
    caches.add('vetting');
    caches.add('claims');
    caches.add('attention');
  }

  return [...caches].sort();
}

/**
 * The `refetchInterval` for the vetting-family queries.
 *
 * `false` — no polling at all — is the normal case: the socket is connected and
 * every append arrives as a push, which is the ticket's "zero polling".
 *
 * The fallback is NOT dead code and is not a hedge. `useLiveRoom` has always
 * documented that "the existing polls stay as fallback, so the page degrades
 * gracefully when the gateway is unreachable"; deleting the interval outright
 * would have quietly converted a degraded room into a silently-frozen one, and
 * a war room that stops updating without saying so is a worse failure than a
 * war room that polls. So the poll is retained and made *conditional* rather
 * than removed.
 */
export function vettingRefetchInterval(realtimeConnected: boolean): number | false {
  return realtimeConnected ? false : VETTING_POLL_FALLBACK_MS;
}
