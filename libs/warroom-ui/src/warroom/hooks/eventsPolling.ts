// eventsPolling.ts — the pure half of useIncidentEvents and useComposer (poll
// cadence, delta/page merge, optimistic echo), split out so it can be
// unit-tested without a hook runtime (no jsdom in this repo — see
// jest.config.ts). Mirrors vettingRealtime.ts's shape: the hooks stay thin
// wiring layers, the guarantees live here.
import type { IncidentEvent } from '../../api/incidents';

/**
 * Poll cadence while the realtime socket is DOWN — the same 1s the app has
 * always used, so a degraded room feels no worse than it did before pushes
 * existed (useLiveRoom's "degrades gracefully" guarantee).
 */
export const EVENTS_POLL_FALLBACK_MS = 1000;

/**
 * Poll cadence while the realtime socket is CONNECTED. Pushes already patch
 * the events cache the instant anything is appended (useLiveRoom), so this
 * poll is only a reconciliation sweep for anything a push could have missed —
 * it does not need to race the socket. The old unconditional 1s poll was the
 * single largest contributor to the deployed per-IP edge rate limit
 * (60 req/10s) being tripped, which 429'd the whole API origin for the tab —
 * including the socket's own reconnects — and surfaced as spurious CORS
 * errors in the console.
 */
export const EVENTS_POLL_CONNECTED_MS = 15000;

/**
 * Feature 20260921-101054 (FR-020, research R6): the timeline page size. The
 * first fetch asks for the newest 200 rows; "load older" walks back one page
 * at a time with `beforeSeq`. The server caps `limit` at 500.
 */
export const EVENTS_PAGE_LIMIT = 200;

/** The `refetchInterval` for the timeline query, by socket state. */
export function eventsRefetchInterval(realtimeConnected: boolean): number {
  return realtimeConnected ? EVENTS_POLL_CONNECTED_MS : EVENTS_POLL_FALLBACK_MS;
}

const bySeq = (a: IncidentEvent, b: IncidentEvent): number => (a.seq ?? 0) - (b.seq ?? 0);

/**
 * Merges freshly fetched events into the cached timeline, in EITHER
 * direction (a `sinceSeq` delta, an older `beforeSeq` page, or a pushed row):
 * dedupe by `seq`, add, re-sort — the SAME semantics useLiveRoom applies to a
 * pushed event, so poll, page and push can interleave freely. One addition
 * since feature 20260921-101054: a cached row that is only the composer's
 * optimistic echo (`pending: true`) is REPLACED by the real row of the same
 * seq rather than shadowing it. Returns `prev` unchanged (same reference, no
 * re-render) when the fetch brought nothing new.
 */
export function mergeEvents(prev: IncidentEvent[], incoming: IncidentEvent[]): IncidentEvent[] {
  if (incoming.length === 0) return prev;
  const settled = new Set<number>();
  const pendingSeqs = new Set<number>();
  for (const e of prev) {
    if (typeof e.seq !== 'number') continue;
    if (e.pending) pendingSeqs.add(e.seq);
    else settled.add(e.seq);
  }
  const added: IncidentEvent[] = [];
  const replaces = new Set<number>();
  for (const e of incoming) {
    if (typeof e.seq !== 'number') {
      added.push(e);
      continue;
    }
    if (settled.has(e.seq)) continue;
    if (pendingSeqs.has(e.seq) && !e.pending) replaces.add(e.seq);
    else if (pendingSeqs.has(e.seq)) continue;
    settled.add(e.seq);
    added.push(e);
  }
  if (added.length === 0) return prev;
  const kept = replaces.size
    ? prev.filter((e) => !(e.pending && typeof e.seq === 'number' && replaces.has(e.seq)))
    : prev;
  return [...kept, ...added].sort(bySeq);
}

/**
 * Merges an OLDER page (fetched with `beforeSeq`) under the cached timeline.
 * The same merge as `mergeEvents` — the seq set is what dedupes, not the
 * direction — named separately so the call site says what it is doing.
 */
export function mergeOlder(existing: IncidentEvent[], older: IncidentEvent[]): IncidentEvent[] {
  return mergeEvents(existing, older);
}

/** A page fetched with `limit` that came back full may have more behind it. */
export function pageHasOlder(page: readonly IncidentEvent[], limit: number = EVENTS_PAGE_LIMIT): boolean {
  return page.length >= limit;
}

/** Highest numeric `seq` in the cached timeline, or -1 when there is none. */
export function lastSeqOf(events: readonly IncidentEvent[] | undefined): number {
  let last = -1;
  for (const e of events ?? []) {
    if (typeof e.seq === 'number' && e.seq > last) last = e.seq;
  }
  return last;
}

/** Lowest numeric `seq` in the cached timeline, or -1 when there is none. */
export function firstSeqOf(events: readonly IncidentEvent[] | undefined): number {
  let first = -1;
  for (const e of events ?? []) {
    if (typeof e.seq === 'number' && (first < 0 || e.seq < first)) first = e.seq;
  }
  return first;
}

// ---------------------------------------------------------------------------
// The composer's optimistic echo (feature 20260921-101054, FR-018, FR-020).
// ---------------------------------------------------------------------------

/**
 * The `expectedSeq` for the next append: max SETTLED seq + 1 (a pending echo
 * is our own guess, not the server's tail — two quick sends must not stack
 * their guesses). `0` for an empty timeline. Read from the cache, never by
 * re-downloading the timeline (FR-020).
 */
export function nextExpectedSeq(events: readonly IncidentEvent[] | undefined): number {
  let last = -1;
  for (const e of events ?? []) {
    if (!e.pending && typeof e.seq === 'number' && e.seq > last) last = e.seq;
  }
  return last + 1;
}

/** Inserts the optimistic row in seq order (replacing a stale echo at that seq). */
export function withPending(events: readonly IncidentEvent[] | undefined, row: IncidentEvent): IncidentEvent[] {
  const rest = (events ?? []).filter((e) => !(e.pending && e.seq === row.seq));
  return [...rest, { ...row, pending: true }].sort(bySeq);
}

/**
 * Replaces the pending echo with the confirmed row (same seq). If a push or a
 * poll already landed the real row, the echo is simply dropped; if nothing is
 * pending at that seq, the real row is merged like any other.
 */
export function reconcile(events: readonly IncidentEvent[] | undefined, real: IncidentEvent): IncidentEvent[] {
  const confirmed: IncidentEvent = { ...real };
  delete confirmed.pending;
  return mergeEvents(dropPending(events, real.seq), [confirmed]);
}

/** Removes the pending echo at `seq` (a failed send); other rows untouched. */
export function dropPending(events: readonly IncidentEvent[] | undefined, seq: number | undefined): IncidentEvent[] {
  return (events ?? []).filter((e) => !(e.pending && e.seq === seq));
}
