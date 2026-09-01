import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getIncidentEvents, type IncidentEvent } from '../../api/incidents';
import { useWarroomStore } from '../state/warroomStore';
import { eventsRefetchInterval, lastSeqOf, mergeEvents } from './eventsPolling';

export const eventsKey = (slug: string, incident: string): [string, string, string] => [
  'incident-events',
  slug,
  incident,
];

/**
 * The incident timeline.
 *
 * Fetch shape: the first fetch loads the full timeline; every subsequent poll
 * passes `sinceSeq` (the highest cached seq) so the server returns only what
 * is new and a steady-state tick transfers ~nothing — these timelines run to
 * thousands of events, and re-downloading, re-parsing and re-sorting all of
 * them every second was both a bandwidth sink and a per-tick render churn.
 *
 * Cadence (eventsPolling.ts): 1s only while the realtime socket is down (the
 * fallback that keeps a degraded room from silently freezing); a slow
 * reconciliation sweep while it is connected, since useLiveRoom already
 * patches this cache on push.
 *
 * `refetchIntervalInBackground` is deliberately OFF: TanStack v5 pauses
 * interval refetches only while the document is HIDDEN (its focusManager is
 * visibilitychange-based), so a wall-mounted room — visible, maybe unfocused —
 * keeps polling, while a forgotten background tab stops burning the shared
 * per-IP request budget. A hidden tab's socket stays connected regardless, so
 * pushes still land; on becoming visible again the next tick reconciles via
 * `sinceSeq` with no loss.
 */
export function useIncidentEvents(slug: string, incident: string): IncidentEvent[] {
  const queryClient = useQueryClient();
  const realtimeConnected = useWarroomStore((s) => s.realtimeConnected);
  const { data } = useQuery({
    queryKey: eventsKey(slug, incident),
    queryFn: async () => {
      const prev = queryClient.getQueryData<IncidentEvent[]>(eventsKey(slug, incident));
      const lastSeq = lastSeqOf(prev);
      if (!prev || lastSeq < 0) {
        return getIncidentEvents(slug, incident);
      }
      return mergeEvents(prev, await getIncidentEvents(slug, incident, lastSeq));
    },
    refetchInterval: eventsRefetchInterval(realtimeConnected),
    refetchIntervalInBackground: false,
  });
  return data ?? [];
}
