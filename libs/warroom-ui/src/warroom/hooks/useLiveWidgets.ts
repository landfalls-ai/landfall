// useLiveWidgets — feature 005 (US3) live per-viewer refresh, rebuilt by feature
// 20260904-130050 (FR-010, FR-013, FR-014, FR-015): ONE batched request per
// refresh cycle for every query-backed widget (moduleId), against the viewer's
// chosen window, on the viewer's chosen interval; previous data is held while a
// refetch is in flight; a widget whose refresh failed keeps its last good data
// and is marked stale (the hook keeps its own last-good map — a per-widget
// failure arrives inside a 200, which react-query's keepPreviousData cannot see);
// data-only widgets are snapshots and never enter the cycle. The credential wall
// still re-runs server-side per render (with a short per-tenant cache).
import React from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { getWidgetsData, type WidgetDataResult, type WidgetsDataResponse } from '../../api/warroom';
import { fromProjected, type ProjWidget, type WidgetVM } from '../../widgets';
import { requestWindowFor, windowKeyFor, type CanvasView } from '../state/canvasView';

export const MAX_LIVE_WIDGETS = 40;

export interface LiveWidgetsResult {
  widgets: WidgetVM[];
  isFetching: boolean;
  fetchedAt?: string;
  window?: WidgetsDataResponse['window'];
  refetch: () => void;
  /**
   * Feature 20260921-092354 (US3, research R8): re-query ONE widget. Patches
   * that widget's entry in the batched response's cache; the batch's own
   * `fetchedAt`/`window` are untouched, so the toolbar's "updated Ns ago" does
   * not reset. Ignores an id outside the current cycle.
   */
  refetchOne: (widgetId: string) => void;
  /** Widgets with a single-widget refresh in flight (per-card dimming). */
  fetchingIds: Set<string>;
  /** How many widgets are in the refresh cycle. */
  liveCount: number;
}

/** Keyed by `${widgetId}|${windowKey}`: last good data is only good for the window it was read for. */
export type LastGood = Map<string, { data: Record<string, unknown>; fetchedAt?: string; window?: WidgetVM['window'] }>;
export const lastGoodKey = (widgetId: string, windowKey: string): string => `${widgetId}|${windowKey}`;

function windowVm(w: { from: string; to: string } | undefined, label: string | undefined): WidgetVM['window'] | undefined {
  return w ? { from: w.from, to: w.to, label: label ?? '' } : undefined;
}

/**
 * Pure merge of the batched response over the timeline projection. Exported and
 * tested on its own: the badge honesty rules (FR-014) live here.
 */
export interface MergeOptions {
  /** The cache key of the window the response was requested for. */
  windowKey: string;
  /** Live refresh is on: a rendered result may claim "live". Off → every result is a snapshot. */
  live: boolean;
}

export function mergeLiveWidgets(
  projected: ProjWidget[],
  response: WidgetsDataResponse | undefined,
  lastGood: LastGood,
  inCycle: Set<string>,
  opts: MergeOptions = { windowKey: 'incident', live: true },
): WidgetVM[] {
  // A rendered result is "live" only while the refresh cycle is actually running
  // (senior review of PR #2180: with Live off, a card kept saying live for hours).
  const fresh: WidgetVM['refresh'] = opts.live ? 'live' : 'snapshot';
  return projected.map((w) => {
    const vm = fromProjected(w);
    if (!w.moduleId) {
      // Data-only (status, remediation, code finding, older stream widgets): a snapshot.
      return { ...vm, refresh: vm.status === 'pending' ? 'building' : 'snapshot', capturedAt: vm.capturedAt ?? w.fetchedAt };
    }
    // Last good data counts only for the SAME window: a 15-minute read never stands
    // in for a 24-hour one (senior review of PR #2180).
    const good = lastGood.get(lastGoodKey(w.widgetId, opts.windowKey));
    const live: WidgetDataResult | undefined = response?.widgets[w.widgetId];
    if (!live) {
      // Not in this cycle (not requested, or the first response has not landed):
      // whatever the timeline carries is a snapshot until a live result arrives.
      return good
        ? { ...vm, status: 'rendered', data: good.data, fetchedAt: good.fetchedAt, window: good.window, refresh: inCycle.has(w.widgetId) && opts.live ? 'stale' : 'snapshot' }
        : { ...vm, refresh: vm.status === 'pending' ? 'building' : 'snapshot', fetchedAt: w.fetchedAt, window: vm.window };
    }
    const label = response?.window.label;
    // 20260921-092354: the last render's provenance rides along for the info view.
    const lastRender: WidgetVM['lastRender'] = {
      fetchedAt: live.fetchedAt ?? response?.fetchedAt,
      ...(live.window ? { window: live.window } : {}),
      ...(live.provenance ? { provenance: live.provenance } : {}),
      ...(live.connection !== undefined ? { connection: live.connection } : {}),
    };
    if (live.status === 'rendered' && live.data) {
      return { ...vm, status: 'rendered', data: live.data, error: undefined, stale: false, refresh: fresh, fetchedAt: live.fetchedAt ?? response?.fetchedAt, window: windowVm(live.window, label), lastRender };
    }
    if (live.status === 'no-data') {
      return { ...vm, status: 'no-data', data: null, error: live.error?.message, stale: false, refresh: fresh, fetchedAt: live.fetchedAt ?? response?.fetchedAt, window: windowVm(live.window ?? response?.window, label), lastRender };
    }
    // failed: keep the last good data for THIS window if any, marked stale with the reason
    if (good) {
      return { ...vm, status: 'rendered', data: good.data, error: live.error?.message ?? 'refresh failed', stale: true, refresh: 'stale', fetchedAt: good.fetchedAt, window: good.window, lastRender };
    }
    return { ...vm, status: 'failed', error: live.error?.message ?? vm.error ?? 'widget failed', refresh: 'stale', window: windowVm(live.window, label), lastRender };
  });
}

export function useLiveWidgets(slug: string, incident: string, projected: ProjWidget[], view?: CanvasView, openedAt?: string): LiveWidgetsResult {
  const live = view?.live ?? true;
  const intervalMs = view?.intervalMs ?? 15000;
  const choice = view?.window ?? 'incident';
  const ids = React.useMemo(() => projected.filter((w) => w.moduleId).map((w) => w.widgetId).slice(0, MAX_LIVE_WIDGETS), [projected]);
  const idsKey = ids.join(',');
  const windowKey = windowKeyFor(choice);
  const lastGood = React.useRef<LastGood>(new Map());
  const queryClient = useQueryClient();
  const queryKey = React.useMemo(() => ['widgets-data', slug, incident, idsKey, windowKey] as const, [slug, incident, idsKey, windowKey]);

  const query = useQuery({
    queryKey,
    queryFn: () => getWidgetsData(slug, incident, ids, requestWindowFor(choice, openedAt)),
    enabled: ids.length > 0,
    refetchInterval: live ? intervalMs : false,
    refetchIntervalInBackground: true,
    placeholderData: keepPreviousData,
  });

  // Remember the last good data per (widget, window) across cycles; drop entries
  // for widgets that left the canvas so the map cannot grow for a session's lifetime.
  const response = query.data;
  React.useEffect(() => {
    if (!response) return;
    for (const [id, r] of Object.entries(response.widgets)) {
      if (r.status === 'rendered' && r.data) {
        lastGood.current.set(lastGoodKey(id, windowKey), { data: r.data, fetchedAt: r.fetchedAt ?? response.fetchedAt, window: windowVm(r.window, response.window.label) });
      }
    }
    const present = new Set(ids);
    for (const key of [...lastGood.current.keys()]) if (!present.has(key.split('|')[0])) lastGood.current.delete(key);
  }, [response, windowKey, idsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const inCycle = React.useMemo(() => new Set(ids), [idsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const widgets = React.useMemo(
    () => mergeLiveWidgets(projected, response, lastGood.current, inCycle, { windowKey, live }),
    [projected, response, inCycle, windowKey, live],
  );
  const refetch = React.useCallback(() => {
    void query.refetch();
  }, [query]);

  // Feature 20260921-092354 (US3): one widget, one request, one cache patch.
  const [fetchingIds, setFetchingIds] = React.useState<Set<string>>(() => new Set());
  const refetchOne = React.useCallback(
    (widgetId: string) => {
      if (!inCycle.has(widgetId)) return;
      setFetchingIds((prev) => new Set(prev).add(widgetId));
      void getWidgetsData(slug, incident, [widgetId], requestWindowFor(choice, openedAt))
        .then((one) => {
          const result = one.widgets[widgetId];
          if (!result) return;
          queryClient.setQueryData<WidgetsDataResponse>(queryKey, (prev) =>
            prev
              ? { ...prev, widgets: { ...prev.widgets, [widgetId]: result } }
              : { window: one.window, fetchedAt: one.fetchedAt, widgets: { [widgetId]: result } },
          );
        })
        .catch(() => {
          // A transport failure leaves the previous result in place; the card keeps
          // its last state rather than flashing an error the batch cycle will retry.
        })
        .finally(() => {
          setFetchingIds((prev) => {
            const next = new Set(prev);
            next.delete(widgetId);
            return next;
          });
        });
    },
    [inCycle, slug, incident, choice, openedAt, queryClient, queryKey],
  );

  return { widgets, isFetching: query.isFetching, fetchedAt: response?.fetchedAt, window: response?.window, refetch, refetchOne, fetchingIds, liveCount: live ? ids.length : 0 };
}
