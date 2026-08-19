// useGrandbo — was useOrgMemory.ts (feature 054, Story 6's data-fetching
// hook), relocated + extended for the Grandbo epic. Mirrors
// features/integrations/useIntegrations.ts exactly (R12/R6): React Query for
// the list, useMutation + invalidateQueries for correct/delete/create — not
// the older bespoke useState/useEffect pattern still present elsewhere in
// this app.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  correctMemoryEntry,
  createMemoryEntry,
  deleteMemoryEntry,
  getMemoryEntryCitations,
  listVisibleMemoryEntries,
  type Citation,
  type GrandboEntry,
  type MemoryEntry,
  type MemorySubjectType,
} from '../../api';

export function useGrandbo(slug: string): {
  entries: GrandboEntry[];
  canAdminister: boolean;
  isLoading: boolean;
  error: unknown;
  // `correct`/`remove` still go through 054's original admin routes, which
  // return the plain `MemoryEntry` shape (bare `sourceIncidentIds`) — not
  // `GrandboEntry`. The return value is unused by any caller here (only the
  // query-invalidation side effect matters), so the shape difference is
  // inert, but the type must say what these functions actually return.
  correct: (entryId: string, patch: { title?: string; summary?: string }) => Promise<MemoryEntry>;
  remove: (entryId: string) => Promise<void>;
  create: (input: { subjectType: MemorySubjectType; subjectKey: string; title: string; summary: string }) => Promise<GrandboEntry>;
  saving: boolean;
} {
  const queryClient = useQueryClient();
  const queryKey = ['grandbo', slug];
  const { data, isLoading, error } = useQuery({
    queryKey,
    queryFn: () => listVisibleMemoryEntries(slug),
  });

  const correctMutation = useMutation({
    // Grandbo's member route (`listVisibleMemoryEntries`) returns a
    // `GrandboEntry`; the mutation write endpoints (`correctMemoryEntry`/
    // `deleteMemoryEntry`) are still 054's original admin routes, which
    // return the plain `MemoryEntry` shape (bare `sourceIncidentIds`) — the
    // return value isn't used for display here, only for the invalidation
    // below, so the shape difference is inert.
    mutationFn: ({ entryId, patch }: { entryId: string; patch: { title?: string; summary?: string } }) =>
      correctMemoryEntry(slug, entryId, patch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });

  const deleteMutation = useMutation({
    mutationFn: (entryId: string) => deleteMemoryEntry(slug, entryId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });

  const createMutation = useMutation({
    mutationFn: (input: { subjectType: MemorySubjectType; subjectKey: string; title: string; summary: string }) =>
      createMemoryEntry(slug, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });

  return {
    entries: data?.entries ?? [],
    canAdminister: data?.canAdminister ?? false,
    isLoading,
    error,
    correct: (entryId, patch) => correctMutation.mutateAsync({ entryId, patch }),
    remove: (entryId) => deleteMutation.mutateAsync(entryId),
    create: (input) => createMutation.mutateAsync(input),
    saving: correctMutation.isPending || deleteMutation.isPending || createMutation.isPending,
  };
}

/** Grandbo epic (Story 4) — an entry's citation backlinks, fetched
 * independently (only when a detail view is actually opened, not bundled
 * into the list query — a citations list is per-entry and most entries in a
 * large org will never be expanded in a given session). */
export function useGrandboCitations(slug: string, entryId: string | null): { citations: Citation[]; isLoading: boolean } {
  const { data, isLoading } = useQuery({
    queryKey: ['grandbo-citations', slug, entryId],
    queryFn: () => getMemoryEntryCitations(slug, entryId as string),
    enabled: entryId !== null,
  });
  return { citations: data ?? [], isLoading };
}
