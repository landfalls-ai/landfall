import { useQuery } from '@tanstack/react-query';
import { getActivitySummary, getPresence, type Activity, type Presence } from '../../api/warroom';

/** Edge presence + the "who's doing what" summary (feature 006), 5s poll. */
export function usePresence(
  slug: string,
  incident: string,
): { presence: Presence[]; summary: Activity[] } {
  const presenceQuery = useQuery({
    queryKey: ['edge-presence', slug, incident],
    queryFn: () => getPresence(slug, incident),
    refetchInterval: 5000,
  });
  const summaryQuery = useQuery({
    queryKey: ['edge-summary', slug, incident],
    queryFn: () => getActivitySummary(slug, incident),
    refetchInterval: 5000,
  });
  return { presence: presenceQuery.data ?? [], summary: summaryQuery.data ?? [] };
}
