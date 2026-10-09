// useWidgetDetail — feature 20260921-092354 (T014). The info panel's read of a
// widget's recorded build inputs. Keyed by moduleId too: a re-upserted widget
// under the same id gets a new `validated` event, and the panel must not show
// the previous module's query for it. Data-only widgets (no moduleId: edge
// contributions, the status card) never ask — they have no build record.
import { useQuery } from '@tanstack/react-query';
import { getWidgetDetail, type WidgetDetail } from '../../api/warroom';

export type WidgetDetailState = 'n/a' | 'loading' | 'ok' | 'unavailable';

export function useWidgetDetail(
  slug: string,
  incident: string,
  widgetId: string | null,
  moduleId: string | undefined,
): { detail: WidgetDetail | undefined; state: WidgetDetailState } {
  const enabled = Boolean(widgetId && moduleId);
  const query = useQuery({
    queryKey: ['widget-detail', slug, incident, widgetId ?? '', moduleId ?? ''] as const,
    queryFn: () => getWidgetDetail(slug, incident, widgetId as string),
    enabled,
    staleTime: 5 * 60_000,
    retry: 1,
  });
  if (!enabled) return { detail: undefined, state: 'n/a' };
  if (query.data) return { detail: query.data, state: 'ok' };
  if (query.isError) return { detail: undefined, state: 'unavailable' };
  return { detail: undefined, state: 'loading' };
}
