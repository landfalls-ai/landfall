// useOrgMemory — Story 6's data-fetching hook. Mirrors
// features/integrations/useIntegrations.ts exactly (R12): React Query for the
// list, useMutation + invalidateQueries for correct/delete — not the older
// bespoke useState/useEffect pattern still present elsewhere in this app.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  correctMemoryEntry,
  deleteMemoryEntry,
  listMemoryEntries,
  type MemoryEntry,
} from '../../api';

export function useOrgMemory(slug: string): {
  entries: MemoryEntry[];
  isLoading: boolean;
  error: unknown;
  correct: (entryId: string, patch: { title?: string; summary?: string }) => Promise<MemoryEntry>;
  remove: (entryId: string) => Promise<void>;
  saving: boolean;
} {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ['org-memory', slug],
    queryFn: () => listMemoryEntries(slug),
  });

  const correctMutation = useMutation({
    mutationFn: ({ entryId, patch }: { entryId: string; patch: { title?: string; summary?: string } }) =>
      correctMemoryEntry(slug, entryId, patch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['org-memory', slug] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (entryId: string) => deleteMemoryEntry(slug, entryId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['org-memory', slug] }),
  });

  return {
    entries: data ?? [],
    isLoading,
    error,
    correct: (entryId, patch) => correctMutation.mutateAsync({ entryId, patch }),
    remove: (entryId) => deleteMutation.mutateAsync(entryId),
    saving: correctMutation.isPending || deleteMutation.isPending,
  };
}
