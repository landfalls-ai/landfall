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
import { parseWindow } from '@landfall/widget-catalog';
import { requestWindowFor, windowKeyFor, type CanvasView } from '../state/canvasView';

import { overrideKeyFor } from '../../widgets/viz/brush';

/** Feature 20260921-102919: a viewer's per-widget windows (brush to zoom). */
export type WindowOverrides = Record<string, { from: string; to: string }>;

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
  /** `windowOverride`: the window to use for THIS request when the caller has just
   * changed it (the ref updates on the next render): an object zooms, `null` means
   * the canvas window, `undefined` means whatever the current override is. */
  refetchOne: (widgetId: string, windowOverride?: { from: string; to: string } | null) => void;
  /** Widgets with a single-widget refresh in flight (per-card dimming). */
  fetchingIds: Set<string>;
  /**
   * How many query-backed widgets the canvas reads (the refresh cycle). It does NOT drop to zero
   * when the viewer turns Live off: the toolbar renders nothing at zero, so counting only while
   * Live is on would hide the very control that turns it back on (and the window and Refresh).
   */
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
  /** 20260921-102919: widgets requested for their own window instead of the canvas's. */
  overrides?: WindowOverrides;
}

/** The last-good key a widget's data belongs under: its own window when overridden, else the canvas's. */
export function goodKeyFor(widgetId: string, windowKey: string, overrides: WindowOverrides | undefined): string {
  const o = overrides?.[widgetId];
  return lastGoodKey(widgetId, o ? overrideKeyFor(o) : windowKey);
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
    // in for a 24-hour one (senior review of PR #2180). 20260921-102919: an
    // overridden widget's window is its own, so its key is its own too.
    const override = opts.overrides?.[w.widgetId];
    const good = lastGood.get(goodKeyFor(w.widgetId, opts.windowKey, opts.overrides));
    const live: WidgetDataResult | undefined = response?.widgets[w.widgetId];
    const stamp = (out: WidgetVM): WidgetVM => (override ? { ...out, override } : out);
    if (!live) {
      // Not in this cycle (not requested, or the first response has not landed):
      // whatever the timeline carries is a snapshot until a live result arrives.
      return stamp(
        good
          ? { ...vm, status: 'rendered', data: good.data, fetchedAt: good.fetchedAt, window: good.window, refresh: inCycle.has(w.widgetId) && opts.live ? 'stale' : 'snapshot' }
          : { ...vm, refresh: vm.status === 'pending' ? 'building' : 'snapshot', fetchedAt: w.fetchedAt, window: vm.window },
      );
    }
    // A zoomed widget's window is labelled from ITS window, never the batch's.
    const label = override ? overrideLabel(override) : response?.window.label;
    // 20260921-092354: the last render's provenance rides along for the info view.
    const lastRender: WidgetVM['lastRender'] = {
      fetchedAt: live.fetchedAt ?? response?.fetchedAt,
      ...(live.window ? { window: live.window } : {}),
      ...(live.provenance ? { provenance: live.provenance } : {}),
    };
    if (live.status === 'rendered' && live.data) {
      return stamp({ ...vm, status: 'rendered', data: live.data, error: undefined, stale: false, refresh: fresh, fetchedAt: live.fetchedAt ?? response?.fetchedAt, window: windowVm(live.window, label), lastRender });
    }
    if (live.status === 'no-data') {
      return stamp({ ...vm, status: 'no-data', data: null, error: live.error?.message, stale: false, refresh: fresh, fetchedAt: live.fetchedAt ?? response?.fetchedAt, window: windowVm(live.window ?? response?.window, label), lastRender });
    }
    // failed: keep the last good data for THIS window if any, marked stale with the reason
    if (good) {
      return stamp({ ...vm, status: 'rendered', data: good.data, error: live.error?.message ?? 'refresh failed', stale: true, refresh: 'stale', fetchedAt: good.fetchedAt, window: good.window, lastRender });
    }
    return stamp({ ...vm, status: 'failed', error: live.error?.message ?? vm.error ?? 'widget failed', refresh: 'stale', window: windowVm(live.window, label), lastRender });
  });
}

function overrideLabel(o: { from: string; to: string }): string {
  const parsed = parseWindow(o);
  return 'error' in parsed ? `${o.from} → ${o.to}` : parsed.label;
}

export function useLiveWidgets(
  slug: string,
  incident: string,
  projected: ProjWidget[],
  view?: CanvasView,
  openedAt?: string,
  /** 20260921-102919: this viewer's per-widget windows. Read through a ref by the
   * request, NEVER part of the query key: a brush must not re-fetch the canvas. */
  overrides?: WindowOverrides,
): LiveWidgetsResult {
  const live = view?.live ?? true;
  const intervalMs = view?.intervalMs ?? 15000;
  const choice = view?.window ?? 'incident';
  const ids = React.useMemo(() => projected.filter((w) => w.moduleId).map((w) => w.widgetId).slice(0, MAX_LIVE_WIDGETS), [projected]);
  const idsKey = ids.join(',');
  const windowKey = windowKeyFor(choice);
  const lastGood = React.useRef<LastGood>(new Map());
  const queryClient = useQueryClient();
  const queryKey = React.useMemo(() => ['widgets-data', slug, incident, idsKey, windowKey] as const, [slug, incident, idsKey, windowKey]);
  const overridesRef = React.useRef<WindowOverrides>(overrides ?? {});
  overridesRef.current = overrides ?? {};
  const windowsFor = (subset: readonly string[]): WindowOverrides => {
    const out: WindowOverrides = {};
    for (const id of subset) {
      const o = overridesRef.current[id];
      if (o) out[id] = o;
    }
    return out;
  };

  const query = useQuery({
    queryKey,
    queryFn: () => getWidgetsData(slug, incident, ids, requestWindowFor(choice, openedAt), windowsFor(ids)),
    enabled: ids.length > 0,
    refetchInterval: live ? intervalMs : false,
    refetchIntervalInBackground: true,
    placeholderData: keepPreviousData,
  });

  // Remember the last good data per (widget, window) across cycles; drop entries
  // for widgets that left the canvas so the map cannot grow for a session's lifetime.
  // 20260921-102919: an overridden widget's data is filed under ITS window key, so a
  // zoomed read never stands in for the canvas read after zoom out (design review 3).
  const response = query.data;
  React.useEffect(() => {
    if (!response) return;
    for (const [id, r] of Object.entries(response.widgets)) {
      if (r.status === 'rendered' && r.data) {
        const o = overridesRef.current[id];
        const label = o ? overrideLabel(o) : response.window.label;
        lastGood.current.set(goodKeyFor(id, windowKey, overridesRef.current), { data: r.data, fetchedAt: r.fetchedAt ?? response.fetchedAt, window: windowVm(r.window, label) });
      }
    }
    const present = new Set(ids);
    for (const key of [...lastGood.current.keys()]) if (!present.has(key.split('|')[0])) lastGood.current.delete(key);
  }, [response, windowKey, idsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const inCycle = React.useMemo(() => new Set(ids), [idsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const widgets = React.useMemo(
    () => mergeLiveWidgets(projected, response, lastGood.current, inCycle, { windowKey, live, overrides }),
    [projected, response, inCycle, windowKey, live, overrides],
  );
  const refetch = React.useCallback(() => {
    void query.refetch();
  }, [query]);

  // Feature 20260921-092354 (US3): one widget, one request, one cache patch.
  // 20260921-102919: carries the widget's own window; a per-widget sequence token
  // drops a superseded response (two quick brushes: the later one wins).
  const [fetchingIds, setFetchingIds] = React.useState<Set<string>>(() => new Set());
  const seqRef = React.useRef<Map<string, number>>(new Map());
  const refetchOne = React.useCallback(
    (widgetId: string, windowOverride?: { from: string; to: string } | null) => {
      if (!inCycle.has(widgetId)) return;
      const seq = (seqRef.current.get(widgetId) ?? 0) + 1;
      seqRef.current.set(widgetId, seq);
      setFetchingIds((prev) => new Set(prev).add(widgetId));
      const windows = windowOverride === undefined ? windowsFor([widgetId]) : windowOverride ? { [widgetId]: windowOverride } : {};
      if (windowOverride !== undefined) {
        // Keep the ref current for the last-good effect that runs when this lands.
        const next = { ...overridesRef.current };
        if (windowOverride) next[widgetId] = windowOverride;
        else delete next[widgetId];
        overridesRef.current = next;
      }
      void getWidgetsData(slug, incident, [widgetId], requestWindowFor(choice, openedAt), windows)
        .then((one) => {
          if (seqRef.current.get(widgetId) !== seq) return; // superseded by a later brush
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
          if (seqRef.current.get(widgetId) !== seq) return; // a later request owns the in-flight mark
          setFetchingIds((prev) => {
            const next = new Set(prev);
            next.delete(widgetId);
            return next;
          });
        });
    },
    [inCycle, slug, incident, choice, openedAt, queryClient, queryKey], // eslint-disable-line react-hooks/exhaustive-deps
  );

  return { widgets, isFetching: query.isFetching, fetchedAt: response?.fetchedAt, window: response?.window, refetch, refetchOne, fetchingIds, liveCount: ids.length };
}
