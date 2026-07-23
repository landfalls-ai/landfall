import { useMutation, useQueryClient } from '@tanstack/react-query';
import { approveAndExecuteRemediation } from '../../../api';
import { eventsKey } from './useIncidentEvents';

/**
 * Feature 007 — approve then execute a remediation proposal through the gated
 * executor (propose-only until a human approves; execution is dry-run/simulated).
 */
export function useRemediation(
  slug: string,
  incident: string,
): { approveAndExecute: (remediationId: string, version: string) => void; pendingId: string | null } {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: ({ remediationId, version }: { remediationId: string; version: string }) =>
      approveAndExecuteRemediation(slug, incident, remediationId, version),
    onSettled: () => queryClient.invalidateQueries({ queryKey: eventsKey(slug, incident) }),
  });
  return {
    approveAndExecute: (remediationId, version) => mutation.mutate({ remediationId, version }),
    pendingId: mutation.isPending ? mutation.variables?.remediationId ?? null : null,
  };
}
