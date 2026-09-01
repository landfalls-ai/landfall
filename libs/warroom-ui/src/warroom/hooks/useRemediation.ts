import { useMutation, useQueryClient } from '@tanstack/react-query';
import { approveRemediation, executeRemediation } from '../../api/warroom';
import { eventsKey } from './useIncidentEvents';

/**
 * Feature 007 — approve a remediation proposal, then execute it through the
 * gated executor (execution is dry-run/simulated). #1034: two distinct
 * mutations, not one combined call — "Approve" and "Run (dry-run)" are two
 * real, separately clickable steps, matching the two distinct timeline events
 * (remediation.approved, then remediation.executing/.executed) the backend
 * already emits for them.
 */
export function useRemediation(
  slug: string,
  incident: string,
): {
  approve: (remediationId: string, version: string) => void;
  execute: (remediationId: string) => void;
  pendingId: string | null;
} {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: eventsKey(slug, incident) });

  const approveMutation = useMutation({
    mutationFn: ({ remediationId, version }: { remediationId: string; version: string }) =>
      approveRemediation(slug, incident, remediationId, version),
    onSettled: invalidate,
  });
  const executeMutation = useMutation({
    mutationFn: ({ remediationId }: { remediationId: string }) => executeRemediation(slug, incident, remediationId),
    onSettled: invalidate,
  });

  const pendingId =
    (approveMutation.isPending ? approveMutation.variables?.remediationId : null) ??
    (executeMutation.isPending ? executeMutation.variables?.remediationId : null) ??
    null;

  return {
    approve: (remediationId, version) => approveMutation.mutate({ remediationId, version }),
    execute: (remediationId) => executeMutation.mutate({ remediationId }),
    pendingId,
  };
}
