import { useQuery } from '@tanstack/react-query';
import { getIncidentEvents, type IncidentEvent } from '../../../api';

export const eventsKey = (slug: string, incident: string): [string, string, string] => [
  'incident-events',
  slug,
  incident,
];

/**
 * The incident timeline, polled at the same 1s cadence the app has always
 * used. `refetchIntervalInBackground` keeps wall-mounted rooms live when the
 * tab is hidden.
 */
export function useIncidentEvents(slug: string, incident: string): IncidentEvent[] {
  const { data } = useQuery({
    queryKey: eventsKey(slug, incident),
    queryFn: () => getIncidentEvents(slug, incident),
    refetchInterval: 1000,
    refetchIntervalInBackground: true,
  });
  return data ?? [];
}
