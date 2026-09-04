// useAttention (story #203 / task #251) — what this room is waiting on FROM ME.
//
// Feeds the room-chrome "votes needed (n)" badge, so a pending vote is visible
// without the vetting panel open. The projection is computed server-side for
// the verified session subject (task #250); this call carries no identity of
// its own and there is no way to ask for anyone else's queue.
//
// DEGRADES TO SILENCE, NEVER TO NOISE. Two cases matter and both resolve to
// "no badge":
//
//   * the endpoint is not deployed yet — it ships in #250/#271, and this hook
//     is deliberately merge-order-independent rather than blocked on it;
//   * the caller is a guest or an edge principal the route refuses.
//
// In both, `retry: false` means one failed request and then nothing, and the
// count falls back to zero. A war room must not grow an error toast because an
// optional notification surface is unavailable.
import { useQuery } from '@tanstack/react-query';
import { getAttention, type AttentionProjection } from '../../api/vetting';
import { vettingRefetchInterval, VETTING_STALE_MS } from '../vettingRealtime';
import { useWarroomStore } from '../state/warroomStore';

export const attentionKey = (slug: string, incident: string): [string, string, string] => [
  'vetting-attention',
  slug,
  incident,
];

const EMPTY: AttentionProjection = {
  participant: { displayName: 'Participant' },
  votesAwaited: [],
  flaggedOwnContext: [],
  expiringClaims: [],
  counts: { votesAwaited: 0, flaggedOwnContext: 0, expiringClaims: 0, total: 0 },
  incidentOpen: true,
};

export function useAttention(slug: string, incident: string): AttentionProjection {
  const realtimeConnected = useWarroomStore((s) => s.realtimeConnected);

  const { data } = useQuery({
    queryKey: attentionKey(slug, incident),
    queryFn: () => getAttention(slug, incident),
    // Realtime pushes invalidate this; a fresh mount within a few seconds
    // (a second subscriber, a tab switch) reuses the cached answer instead of
    // adding to the room-open fan-out (2026-09-03 error sweep).
    staleTime: VETTING_STALE_MS,
    // Pushed by `useLiveRoom` on every `context.*`/`claim.*`; polls only while
    // the socket is down.
    refetchInterval: vettingRefetchInterval(realtimeConnected),
    refetchIntervalInBackground: true,
    retry: false,
  });

  return data ?? EMPTY;
}
