import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  configureProvider,
  healthCheck,
  listProviders,
  type Health,
  type Provider,
} from '../../api';

/**
 * `enabled: false` skips the read. `GET /o/:slug/integrations` is an
 * administrator route, so the catalog does not ask for it when it already knows
 * the person is a member (it builds its read-only cards from the marketplace
 * listings, which members may read).
 */
export function useIntegrations(
  slug: string,
  options: { enabled?: boolean } = {},
): {
  providers: Provider[];
  /** Feature 048 (task 8): surfaced so callers can render a humanized
   * message instead of nothing — the catalog load previously had no error
   * branch at all. */
  isLoading: boolean;
  error: unknown;
  test: (providerId: string, config: Record<string, string>) => Promise<Health>;
  save: (providerId: string, config: Record<string, string>) => Promise<void>;
  saving: boolean;
} {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ['integrations', slug],
    queryFn: () => listProviders(slug),
    enabled: options.enabled ?? true,
  });

  const saveMutation = useMutation({
    mutationFn: ({ providerId, config }: { providerId: string; config: Record<string, string> }) =>
      configureProvider(slug, providerId, config),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['integrations', slug] }),
  });

  return {
    providers: data ?? [],
    isLoading,
    error,
    test: (providerId, config) => healthCheck(slug, providerId, config),
    save: (providerId, config) => saveMutation.mutateAsync({ providerId, config }),
    saving: saveMutation.isPending,
  };
}
