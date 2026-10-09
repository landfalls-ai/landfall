import { useQuery } from '@tanstack/react-query';
import { getActivitySummary, getPresence, type Activity, type Presence } from '../../api/warroom';
import { useWarroomStore } from '../state/warroomStore';
import { roomRefetchInterval } from './roomPolling';

/** Edge presence + the "who's doing what" summary (feature 006). Polled every
 * 5s only while the socket is down; `presence.updated` pushes refresh it
 * otherwise (see roomPolling.ts). */
export function usePresence(
  slug: string,
  incident: string,
): { presence: Presence[]; summary: Activity[] } {
  const refetchInterval = roomRefetchInterval(useWarroomStore((s) => s.realtimeConnected));
  const presenceQuery = useQuery({
    queryKey: ['edge-presence', slug, incident],
    queryFn: () => getPresence(slug, incident),
    refetchInterval,
  });
  const summaryQuery = useQuery({
    queryKey: ['edge-summary', slug, incident],
    queryFn: () => getActivitySummary(slug, incident),
    refetchInterval,
  });
  return { presence: presenceQuery.data ?? [], summary: summaryQuery.data ?? [] };
}
