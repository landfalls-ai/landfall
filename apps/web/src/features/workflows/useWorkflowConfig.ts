// useWorkflowConfig — feature 20260818 (incident-lifecycle-workflows).
// Mirrors useIntegrations.ts's load/save shape exactly.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getWorkflowConfig, getWorkflowOperations, putWorkflowConfig, type OperationDescriptor, type WorkflowConfig } from '../../api';

export function useWorkflowConfig(slug: string): {
  config: WorkflowConfig;
  isLoading: boolean;
  error: unknown;
  save: (config: WorkflowConfig) => Promise<void>;
  saving: boolean;
  saveError: unknown;
} {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ['workflow-config', slug],
    queryFn: () => getWorkflowConfig(slug),
  });

  const saveMutation = useMutation({
    mutationFn: (config: WorkflowConfig) => putWorkflowConfig(slug, config),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['workflow-config', slug] }),
  });

  return {
    config: data ?? { stages: {} },
    isLoading,
    error,
    save: (config) => saveMutation.mutateAsync(config).then(() => undefined),
    saving: saveMutation.isPending,
    saveError: saveMutation.error,
  };
}

/** Per-integration operation list, fetched lazily as the admin picks an
 * integration for a query step (senior review M6 — sourced from the live
 * plugin registry, never a hardcoded list). */
export function useWorkflowOperations(slug: string, integrationId: string | null): {
  operations: OperationDescriptor[];
  isLoading: boolean;
} {
  const { data, isLoading } = useQuery({
    queryKey: ['workflow-operations', slug, integrationId],
    queryFn: () => getWorkflowOperations(slug, integrationId!),
    enabled: !!integrationId,
  });
  return { operations: data ?? [], isLoading };
}
