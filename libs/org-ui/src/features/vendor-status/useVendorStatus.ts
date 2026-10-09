// specs/20260825-vendor-status-watch (epic #2029). Mirrors useIntegrations.ts's shape.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  declareVendorStatusMatch,
  listVendorStatusMatches,
  listVendorStatusProviders,
  unsubscribeVendorStatusProvider,
  upsertVendorStatusProvider,
  type VendorStatusMatchView,
  type VendorStatusProvider,
  type VendorStatusProviderView,
} from '../../api';

export function useVendorStatusProviders(slug: string): {
  providers: VendorStatusProviderView[];
  isLoading: boolean;
  error: unknown;
  save: (provider: VendorStatusProvider, input: { responseLevel: 'notify' | 'auto-incident'; severityThreshold?: string; enabled?: boolean }) => Promise<void>;
  saving: boolean;
  unsubscribe: (provider: VendorStatusProvider) => Promise<void>;
} {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ['vendor-status-providers', slug],
    queryFn: () => listVendorStatusProviders(slug),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['vendor-status-providers', slug] });

  const saveMutation = useMutation({
    mutationFn: ({ provider, input }: { provider: VendorStatusProvider; input: Parameters<typeof upsertVendorStatusProvider>[2] }) =>
      upsertVendorStatusProvider(slug, provider, input),
    onSuccess: invalidate,
  });
  const unsubscribeMutation = useMutation({
    mutationFn: (provider: VendorStatusProvider) => unsubscribeVendorStatusProvider(slug, provider),
    onSuccess: invalidate,
  });

  return {
    providers: data ?? [],
    isLoading,
    error,
    save: (provider, input) => saveMutation.mutateAsync({ provider, input }),
    saving: saveMutation.isPending,
    unsubscribe: (provider) => unsubscribeMutation.mutateAsync(provider),
  };
}

/** FR-012: the "notified matches" inbox — one action to declare the incident. */
export function useVendorStatusMatches(slug: string): {
  matches: VendorStatusMatchView[];
  isLoading: boolean;
  error: unknown;
  declare: (matchId: string) => Promise<{ outcome: string; incidentId: string; workspaceUrl: string }>;
  declaring: boolean;
} {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ['vendor-status-matches', slug],
    queryFn: () => listVendorStatusMatches(slug, 'notified'),
  });

  const declareMutation = useMutation({
    mutationFn: (matchId: string) => declareVendorStatusMatch(slug, matchId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['vendor-status-matches', slug] }),
  });

  return {
    matches: data ?? [],
    isLoading,
    error,
    declare: (matchId) => declareMutation.mutateAsync(matchId),
    declaring: declareMutation.isPending,
  };
}
