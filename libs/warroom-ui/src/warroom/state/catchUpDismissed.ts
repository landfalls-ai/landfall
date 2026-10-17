// catchUpDismissed: whether this member dismissed the late-join catch-up card
// for an incident. Client-local and best effort, like `lastSeen` in
// lib/projections/unread.ts: storage can be absent or throw, and every failure
// means "not dismissed" (the card simply shows).

const PREFIX = 'landfall.warroom.catchUpDismissed.';

export function catchUpDismissedKey(incidentId: string): string {
  return `${PREFIX}${incidentId}`;
}

function storage(): Storage | undefined {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? undefined;
  } catch {
    return undefined;
  }
}

/** The asOfSeq at dismissal, or null when not dismissed. */
export function readCatchUpDismissed(incidentId: string): number | null {
  try {
    const raw = storage()?.getItem(catchUpDismissedKey(incidentId));
    if (raw === null || raw === undefined) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : 0;
  } catch {
    return null;
  }
}

export function writeCatchUpDismissed(incidentId: string, asOfSeq: number): void {
  try {
    storage()?.setItem(catchUpDismissedKey(incidentId), String(Number.isFinite(asOfSeq) ? asOfSeq : 0));
  } catch {
    /* best effort */
  }
}

export function clearCatchUpDismissed(incidentId: string): void {
  try {
    storage()?.removeItem(catchUpDismissedKey(incidentId));
  } catch {
    /* best effort */
  }
}
