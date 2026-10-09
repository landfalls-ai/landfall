// listening — is Beacon listening to chat in this room? (feature
// 20260921-101054, FR-003, data-model "Projections"). The newest
// `beacon.listening.changed` wins; with none recorded the answer is `true`.
//
// A local copy of `libs/context-frame`'s `projectListening`, kept here on
// purpose: this lib is browser-only and does not depend on `@landfall/
// context-frame`, and a ten-line fold is cheaper than a new workspace edge.
// The two must agree — `libs/context-frame/src/attachments.ts` is the server's
// reading, this is the roster's — so a row whose `listening` is not a boolean
// is ignored in both rather than read as either value.

import type { IncidentEvent } from '../../api/incidents';

export const BEACON_LISTENING_CHANGED = 'beacon.listening.changed';

export function projectListening(events: readonly IncidentEvent[]): boolean {
  let best: { seq: number; listening: boolean } | undefined;
  let order = 0;
  for (const e of events) {
    order += 1;
    if (e.type !== BEACON_LISTENING_CHANGED) continue;
    const v = e.payload?.['listening'];
    if (typeof v !== 'boolean') continue;
    // Prefer seq; fall back to array position when a row carries no seq.
    const seq = typeof e.seq === 'number' && Number.isFinite(e.seq) ? e.seq : order - 0.5;
    if (!best || seq >= best.seq) best = { seq, listening: v };
  }
  return best ? best.listening : true;
}
