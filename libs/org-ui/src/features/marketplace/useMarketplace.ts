// useMarketplace — the marketplace listing plus the two admin writes
// (20260906-204144-data-source-sdk, US5). Shaped like `useIntegrations`. Since
// specs/20261018-ui-overhaul (T057) the writes are the "Use in investigations"
// switch in a provider's detail; the Marketplace tab itself is gone.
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

  // Refreshed one after the other, in the order that never leaves a gap. Core-api
  // drops a source an administrator turned off from the provider list, and the
  // open detail is found in the provider list or, failing that, the listings. So
  // turning off refreshes the listings first (the card is rebuilt from its
  // listing while the old row is still there), and turning on refreshes the
  // providers first (the real row is back before the listing stops mentioning
  // it). Either way the pane the person is looking at never closes under them.
  const refresh = async (first: 'marketplace' | 'integrations'): Promise<void> => {
    const second = first === 'marketplace' ? 'integrations' : 'marketplace';
    await queryClient.invalidateQueries({ queryKey: [first, slug] });
    await queryClient.invalidateQueries({ queryKey: [second, slug] });
  };

  const installMutation = useMutation({
    mutationFn: (sourceId: string) => installSource(slug, sourceId),
    onSuccess: () => refresh('integrations'),
  });
  const uninstallMutation = useMutation({
    mutationFn: (sourceId: string) => uninstallSource(slug, sourceId),
    onSuccess: () => refresh('marketplace'),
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
