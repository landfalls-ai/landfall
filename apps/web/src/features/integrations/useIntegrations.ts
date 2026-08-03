import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  configureProvider,
  healthCheck,
  listProviders,
  type Health,
  type Provider,
} from '../../api';

export function useIntegrations(slug: string): {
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
