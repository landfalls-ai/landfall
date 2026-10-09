import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getIncidentEvents, type IncidentEvent } from '../../api/incidents';
import { useWarroomStore } from '../state/warroomStore';
import {
  EVENTS_PAGE_LIMIT,
  eventsRefetchInterval,
  firstSeqOf,
  lastSeqOf,
  mergeEvents,
  mergeOlder,
  pageHasOlder,
} from './eventsPolling';

export const eventsKey = (slug: string, incident: string): [string, string, string] => [
  'incident-events',
  slug,
  incident,
];

/**
 * Feature 20260921-101054 (FR-020): the timeline's PAGING state, kept beside
 * the events cache under its own key so `useIncidentEvents`'s return type
 * (a bare `IncidentEvent[]`, read by a dozen callers) is unchanged and the
 * few surfaces that scroll (`ChatStream`) read `useIncidentHistory` instead.
 */
export const eventsPageKey = (slug: string, incident: string): [string, string, string] => [
  'incident-events-page',
  slug,
  incident,
];

export interface EventsPageState {
  /** The last page fetched (initial or older) came back full: more may exist. */
  hasOlder: boolean;
  /** A `loadOlder()` is in flight. */
  loadingOlder: boolean;
}

const NO_PAGE: EventsPageState = { hasOlder: false, loadingOlder: false };

/**
 * The incident timeline.
 *
 * Fetch shape (feature 20260921-101054, FR-020, research R6): the first fetch
 * loads the NEWEST `EVENTS_PAGE_LIMIT` rows (`limit=200`), not the whole
 * timeline; `useIncidentHistory().loadOlder()` walks back a page at a time
 * with `beforeSeq`. Every subsequent poll passes `sinceSeq` (the highest
 * cached seq) so the server returns only what is new and a steady-state tick
 * transfers ~nothing — these timelines run to thousands of events, and
 * re-downloading, re-parsing and re-sorting all of them every second was both
 * a bandwidth sink and a per-tick render churn.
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
        const page = await getIncidentEvents(slug, incident, undefined, { limit: EVENTS_PAGE_LIMIT });
        queryClient.setQueryData<EventsPageState>(eventsPageKey(slug, incident), (s) => ({
          hasOlder: pageHasOlder(page),
          loadingOlder: s?.loadingOlder ?? false,
        }));
        return page;
      }
      return mergeEvents(prev, await getIncidentEvents(slug, incident, lastSeq));
    },
    refetchInterval: eventsRefetchInterval(realtimeConnected),
    refetchIntervalInBackground: false,
  });
  return data ?? [];
}

/**
 * "Load older" for the room's scroll-top (FR-020). `loadOlder()` fetches the
 * page below the lowest cached seq and merges it (dedupe by seq, sorted);
 * `hasOlder` is false once a page comes back short. No-op while a page is in
 * flight, when nothing is cached yet, or when the beginning was reached.
 */
export function useIncidentHistory(
  slug: string,
  incident: string,
): { loadOlder: () => Promise<void>; hasOlder: boolean; loadingOlder: boolean } {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: eventsPageKey(slug, incident),
    queryFn: () => NO_PAGE,
    initialData: NO_PAGE,
    enabled: false,
    staleTime: Infinity,
  });
  const page = data ?? NO_PAGE;

  const loadOlder = useCallback(async (): Promise<void> => {
    const pageKey = eventsPageKey(slug, incident);
    const state = queryClient.getQueryData<EventsPageState>(pageKey) ?? NO_PAGE;
    const first = firstSeqOf(queryClient.getQueryData<IncidentEvent[]>(eventsKey(slug, incident)));
    if (state.loadingOlder || !state.hasOlder || first < 0) return;
    queryClient.setQueryData<EventsPageState>(pageKey, { ...state, loadingOlder: true });
    try {
      const older = await getIncidentEvents(slug, incident, undefined, {
        limit: EVENTS_PAGE_LIMIT,
        beforeSeq: first,
      });
      queryClient.setQueryData<IncidentEvent[]>(eventsKey(slug, incident), (prev) =>
        mergeOlder(prev ?? [], older),
      );
      queryClient.setQueryData<EventsPageState>(pageKey, {
        hasOlder: pageHasOlder(older),
        loadingOlder: false,
      });
    } catch {
      queryClient.setQueryData<EventsPageState>(pageKey, (s) => ({ ...(s ?? NO_PAGE), loadingOlder: false }));
    }
  }, [queryClient, slug, incident]);

  return { loadOlder, hasOlder: page.hasOlder, loadingOlder: page.loadingOlder };
}
