import { useQuery } from '@tanstack/react-query';
import { getIncidentState } from '../../../api';

export interface IncidentMeta {
  title: string | null;
  status: string | null;
  severity: string | null;
}

/** Projected incident state (title/status/severity) for the header, 5s poll. */
export function useIncidentMeta(slug: string, incident: string): IncidentMeta {
  const { data } = useQuery({
    queryKey: ['incident-state', slug, incident],
    queryFn: () => getIncidentState(slug, incident),
    refetchInterval: 5000,
  });
  const inner = data?.state ?? {};
  return {
    title: (inner.title as string | null | undefined) ?? null,
    status: (inner.status as string | null | undefined) ?? null,
    severity: (inner.severity as string | null | undefined) ?? null,
  };
}
