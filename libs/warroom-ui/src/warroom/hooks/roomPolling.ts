// roomPolling.ts — the poll cadence for the room's header and roster
// (`useIncidentMeta`, `usePresence`), and which pushed events change the
// header. Pure, so the guarantees are unit-tested without a hook runtime, the
// same split as eventsPolling.ts and vettingRealtime.ts.
//
// 2026-09-27: these three queries polled every 5s whether or not the socket
// was up. Presence already arrives as `presence.updated` pushes and the header
// is a projection of timeline events that arrive as `incident.event` pushes,
// so with the socket connected the 5s poll only re-read what the socket had
// just said. Six requests per 10s per open room (twelve once each paid its own
// CORS preflight), all counted against the edge's 60-per-10s per-IP limit.

/** Poll cadence while the realtime socket is DOWN: what the room always had. */
export const ROOM_POLL_FALLBACK_MS = 5000;

/**
 * Poll cadence while the socket is CONNECTED. Not `false`: presence entries
 * also expire server-side when an agent's heartbeat lapses, and nothing pushes
 * that, so a slow reconciliation sweep stays.
 */
export const ROOM_POLL_CONNECTED_MS = 30_000;

export function roomRefetchInterval(realtimeConnected: boolean): number {
  return realtimeConnected ? ROOM_POLL_CONNECTED_MS : ROOM_POLL_FALLBACK_MS;
}

/**
 * Event types the incident-state projection reads
 * (`apps/core-api/src/incidents/incident-events.ts`'s reducer). A push of any
 * of these refetches the header at once rather than waiting for the sweep.
 */
const STATE_EVENT_TYPES: ReadonlySet<string> = new Set([
  'incident.opened',
  'incident.triggered',
  'status.changed',
  'severity.changed',
  'demo.marked',
  'selfmon.marked',
  'edge.provisional',
  'stage.changed',
  'category.suggested',
  'category.changed',
]);

export function changesIncidentState(type: string | undefined): boolean {
  return type !== undefined && STATE_EVENT_TYPES.has(type);
}
