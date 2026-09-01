// eventsPolling.ts — the pure half of useIncidentEvents (poll cadence +
// delta-merge), split out so it can be unit-tested without importing the API
// client (which uses import.meta and is deliberately kept out of jest — see
// apps/web/jest.config.ts's own comment). Mirrors vettingRealtime.ts's shape:
// the hook stays a thin wiring layer, the guarantees live here.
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

/** The `refetchInterval` for the timeline query, by socket state. */
export function eventsRefetchInterval(realtimeConnected: boolean): number {
  return realtimeConnected ? EVENTS_POLL_CONNECTED_MS : EVENTS_POLL_FALLBACK_MS;
}

/**
 * Merges freshly fetched events into the cached timeline: dedupe by `seq`,
 * append, re-sort — the SAME semantics useLiveRoom applies to a pushed event,
 * so poll and push can interleave freely. Returns `prev` unchanged (same
 * reference, no re-render) when the fetch brought nothing new.
 */
export function mergeEvents(prev: IncidentEvent[], incoming: IncidentEvent[]): IncidentEvent[] {
  if (incoming.length === 0) return prev;
  const seen = new Set(
    prev.map((e) => e.seq).filter((s): s is number => typeof s === 'number'),
  );
  const added = incoming.filter((e) => typeof e.seq !== 'number' || !seen.has(e.seq));
  if (added.length === 0) return prev;
  return [...prev, ...added].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
}

/** Highest numeric `seq` in the cached timeline, or -1 when there is none. */
export function lastSeqOf(events: readonly IncidentEvent[] | undefined): number {
  let last = -1;
  for (const e of events ?? []) {
    if (typeof e.seq === 'number' && e.seq > last) last = e.seq;
  }
  return last;
}
