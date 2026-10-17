// useBusinessImpact (specs/20261017-business-process-impact) — the room's business-impact read and
// the member's report/withdraw. The read answers `null` when the feature is off, so the panel
// renders nothing; it is re-read on a slow interval because an incident's canvas and reports change
// while people are in the room.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getBusinessImpact, reportProcessImpact, type ImpactLevel, type IncidentBusinessImpact } from '../../api/businessImpact';

export const businessImpactKey = (slug: string, incident: string): [string, string, string] => ['business-impact', slug, incident];

/** The read's polling policy, exported so it is testable without rendering. */
export function businessImpactQueryOptions(slug: string, incident: string) {
  return {
    queryKey: businessImpactKey(slug, incident),
    queryFn: () => getBusinessImpact(slug, incident),
    // A `null` answer means the feature is off for this deployment: the route is not registered, so asking again
    // every 30 seconds would only add a 404 per open room. Stop polling and keep the answer fresh for the session.
    refetchInterval: (query: { state: { data: unknown } }) => (query.state.data === null ? (false as const) : 30_000),
    staleTime: (query: { state: { data: unknown } }) => (query.state.data === null ? Infinity : 0),
    retry: 1,
  };
}

export interface UseBusinessImpact {
  data: IncidentBusinessImpact | null | undefined;
  isLoading: boolean;
  /** Report one process at a level, or withdraw the member's report of it. */
  report: (processId: string, change: { withdrawn?: boolean; level?: ImpactLevel; startedAt?: string }) => void;
  busy: boolean;
}

export function useBusinessImpact(slug: string, incident: string): UseBusinessImpact {
  const qc = useQueryClient();
  const key = businessImpactKey(slug, incident);
  const { data, isLoading } = useQuery(businessImpactQueryOptions(slug, incident));
  const m = useMutation({
    mutationFn: (v: { processId: string; change: { withdrawn?: boolean; level?: ImpactLevel; startedAt?: string } }) => reportProcessImpact(slug, incident, v.processId, v.change),
    onSettled: () => void qc.invalidateQueries({ queryKey: key }),
  });
  return { data, isLoading, report: (processId, change) => m.mutate({ processId, change }), busy: m.isPending };
}
