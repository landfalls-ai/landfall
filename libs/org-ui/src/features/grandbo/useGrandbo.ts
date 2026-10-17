// useGrandbo — was useOrgMemory.ts (feature 054, Story 6's data-fetching
// hook), relocated + extended for the Grandbo epic. Mirrors
// features/integrations/useIntegrations.ts exactly (R12/R6): React Query for
// the list, useMutation + invalidateQueries for correct/delete/create — not
// the older bespoke useState/useEffect pattern still present elsewhere in
// this app.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ORG_READ_STALE_MS } from '../../lib/staleness';
import {
  correctMemoryEntry,
  createMemoryEntry,
  deleteMemoryEntry,
  getMemoryEntryDetail,
  listVisibleMemoryEntries,
  retireMemoryEntry,
  type GrandboEntry,
  type MemoryEntry,
  type MemoryEntryDetail,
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
  /** Feature 20261002: an administrator retires a thought with a reason. It
   * stops being offered and stays readable, the reason in its history. */
  retire: (entryId: string, reason: string) => Promise<GrandboEntry>;
  create: (input: { subjectType: MemorySubjectType; subjectKey: string; title: string; summary: string }) => Promise<GrandboEntry>;
  saving: boolean;
} {
  const queryClient = useQueryClient();
  const queryKey = ['grandbo', slug];
  // A change to a thought changes its history too, so the open why panel
  // (`useGrandboEntryDetail`) is refreshed along with the list.
  const refresh = (): Promise<unknown> =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey }),
      queryClient.invalidateQueries({ queryKey: ['grandbo-entry', slug] }),
      // The home page's "learned" panel is drawn from the overview read.
      queryClient.invalidateQueries({ queryKey: ['org-overview', slug] }),
    ]);
  const { data, isLoading, error } = useQuery({
    queryKey,
    queryFn: () => listVisibleMemoryEntries(slug),
    staleTime: ORG_READ_STALE_MS,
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
    onSuccess: refresh,
  });

  const deleteMutation = useMutation({
    mutationFn: (entryId: string) => deleteMemoryEntry(slug, entryId),
    onSuccess: refresh,
  });

  const retireMutation = useMutation({
    mutationFn: ({ entryId, reason }: { entryId: string; reason: string }) => retireMemoryEntry(slug, entryId, reason),
    onSuccess: refresh,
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
    retire: (entryId, reason) => retireMutation.mutateAsync({ entryId, reason }),
    create: (input) => createMutation.mutateAsync(input),
    saving: correctMutation.isPending || deleteMutation.isPending || createMutation.isPending || retireMutation.isPending,
  };
}

/** Feature 20261002 (User Story 3): everything behind one thought, loaded when
 * its why panel opens. Kept apart from the list for the same reason the
 * citations were: most thoughts are never opened in a session. */
export function useGrandboEntryDetail(slug: string, entryId: string | null): { detail: MemoryEntryDetail | undefined; isLoading: boolean; error: unknown } {
  const { data, isLoading, error } = useQuery({
    queryKey: ['grandbo-entry', slug, entryId],
    queryFn: () => getMemoryEntryDetail(slug, entryId as string),
    enabled: entryId !== null,
  });
  return { detail: data, isLoading, error };
}
