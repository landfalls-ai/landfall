// unread — the "new since you last looked" divider (feature
// 20260921-101054-war-room-chat-context, research R15, data-model "Client-only
// state"). The last-seen seq is per member per incident in localStorage, best
// effort: storage can be absent, throw (private mode, thumbnail capture) or be
// empty, and every case means "no divider". Nothing here talks to the server.

import type { IncidentEvent } from '../../api/incidents';

const PREFIX = 'landfall.warroom.lastSeen.';

export function lastSeenKey(incidentId: string): string {
  return `${PREFIX}${incidentId}`;
}

function storage(): Storage | undefined {
  try {
    const s = (globalThis as { localStorage?: Storage }).localStorage;
    return s ?? undefined;
  } catch {
    return undefined;
  }
}

/** The highest seq this browser has seen for the incident, or null. */
export function readLastSeen(incidentId: string): number | null {
  try {
    const raw = storage()?.getItem(lastSeenKey(incidentId));
    if (raw === null || raw === undefined) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

/** Record `seq` as seen; never lowers an existing higher value. */
export function writeLastSeen(incidentId: string, seq: number): void {
  if (!Number.isFinite(seq) || seq < 0) return;
  try {
    const prev = readLastSeen(incidentId);
    if (prev !== null && prev >= seq) return;
    storage()?.setItem(lastSeenKey(incidentId), String(seq));
  } catch {
    /* best effort */
  }
}

/**
 * The seq of the first row newer than `lastSeen`, where the divider goes, or
 * null when there is nothing unread or no last-seen value at all (a first
 * visit shows no divider rather than marking the whole room unread).
 */
export function firstUnreadSeq(events: IncidentEvent[], lastSeen: number | null): number | null {
  if (lastSeen === null || !Number.isFinite(lastSeen)) return null;
  let first: number | null = null;
  for (const e of events) {
    const seq = e.seq;
    if (typeof seq !== 'number' || seq <= lastSeen) continue;
    if (first === null || seq < first) first = seq;
  }
  return first;
}
