// useBusinessImpact (specs/20261017-business-process-impact) — the room's business-impact read and
// the member's report/withdraw. The read answers `null` when the feature is off, so the panel
// renders nothing; it is re-read on a slow interval because an incident's canvas and reports change
// while people are in the room.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getBusinessImpact, reportProcessImpact, type IncidentBusinessImpact } from '../../api/businessImpact';

export const businessImpactKey = (slug: string, incident: string): [string, string, string] => ['business-impact', slug, incident];

export interface UseBusinessImpact {
  data: IncidentBusinessImpact | null | undefined;
  isLoading: boolean;
  /** Report (or, with `withdrawn`, withdraw) one process as affected. */
  report: (processId: string, withdrawn: boolean) => void;
  busy: boolean;
}

export function useBusinessImpact(slug: string, incident: string): UseBusinessImpact {
  const qc = useQueryClient();
  const key = businessImpactKey(slug, incident);
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => getBusinessImpact(slug, incident), refetchInterval: 30_000, retry: 1 });
  const m = useMutation({
    mutationFn: (v: { processId: string; withdrawn: boolean }) => reportProcessImpact(slug, incident, v.processId, v.withdrawn),
    onSettled: () => void qc.invalidateQueries({ queryKey: key }),
  });
  return { data, isLoading, report: (processId, withdrawn) => m.mutate({ processId, withdrawn }), busy: m.isPending };
}
