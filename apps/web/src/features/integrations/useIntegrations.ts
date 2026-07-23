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
  test: (providerId: string, config: Record<string, string>) => Promise<Health>;
  save: (providerId: string, config: Record<string, string>) => Promise<void>;
  saving: boolean;
} {
  const queryClient = useQueryClient();
  const { data } = useQuery({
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
    test: (providerId, config) => healthCheck(slug, providerId, config),
    save: (providerId, config) => saveMutation.mutateAsync({ providerId, config }),
    saving: saveMutation.isPending,
  };
}
