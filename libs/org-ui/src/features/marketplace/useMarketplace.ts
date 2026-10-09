// useMarketplace — the marketplace listing plus the two admin writes
// (20260906-204144-data-source-sdk, US5). Shaped like `useIntegrations`.
//
// A write invalidates BOTH query keys: uninstalling a source removes it from
// the Integrations catalog too (`IntegrationsService.listProviders` filters
// uninstalled telemetry providers), so a stale integrations cache would keep
// showing a card the server no longer serves.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { installSource, listListings, uninstallSource, type MarketplaceListing } from '../../api';

export function useMarketplace(slug: string): {
  listings: MarketplaceListing[];
  isLoading: boolean;
  error: unknown;
  install: (sourceId: string) => Promise<void>;
  uninstall: (sourceId: string) => Promise<void>;
  /** The source id of the write in flight, if any. */
  busyId: string | null;
} {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ['marketplace', slug],
    queryFn: () => listListings(slug),
  });

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['marketplace', slug] });
    void queryClient.invalidateQueries({ queryKey: ['integrations', slug] });
  };

  const installMutation = useMutation({
    mutationFn: (sourceId: string) => installSource(slug, sourceId),
    onSuccess: invalidate,
  });
  const uninstallMutation = useMutation({
    mutationFn: (sourceId: string) => uninstallSource(slug, sourceId),
    onSuccess: invalidate,
  });

  const busyId = installMutation.isPending
    ? (installMutation.variables ?? null)
    : uninstallMutation.isPending
      ? (uninstallMutation.variables ?? null)
      : null;

  return {
    listings: data ?? [],
    isLoading,
    error,
    install: async (sourceId) => {
      await installMutation.mutateAsync(sourceId);
    },
    uninstall: async (sourceId) => {
      await uninstallMutation.mutateAsync(sourceId);
    },
    busyId,
  };
}
