import { useQueries } from '@tanstack/react-query';
import { getWidgetData } from '../../api/warroom';
import { fromProjected, type ProjWidget, type WidgetStatus, type WidgetVM } from '../../widgets';

/**
 * US3 — live per-viewer refresh: for every validated widget, re-resolve its
 * data from GET widgets/:id/data on a 15s interval (the credential wall
 * re-runs per viewer each call). Query-cache keys give latest-wins for free.
 * Live data is merged over the timeline projection (live wins once present).
 */
export function useLiveWidgets(
  slug: string,
  incident: string,
  projected: ProjWidget[],
): WidgetVM[] {
  const validated = projected.filter((w) => w.moduleId);
  const results = useQueries({
    queries: validated.map((w) => ({
      queryKey: ['widget-data', slug, incident, w.widgetId] as const,
      queryFn: () => getWidgetData(slug, incident, w.widgetId),
      refetchInterval: 15000,
      refetchIntervalInBackground: true,
    })),
  });
  const liveById = new Map<string, { status: WidgetStatus; data: Record<string, unknown> | null; error?: string }>();
  validated.forEach((w, i) => {
    const d = results[i]?.data;
    if (!d) return;
    const status = ((d.status as WidgetStatus | undefined) ?? (d.error ? 'failed' : 'rendered')) as WidgetStatus;
    liveById.set(w.widgetId, { status, data: d.data ?? null, error: d.error?.message });
  });
  return projected.map((w) => {
    const vm = fromProjected(w);
    const live = liveById.get(w.widgetId);
    return live
      ? { ...vm, status: live.status, data: live.data, error: live.error ?? vm.error }
      : vm;
  });
}
