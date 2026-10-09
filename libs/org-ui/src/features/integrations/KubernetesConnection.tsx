// KubernetesConnection.tsx: the Kubernetes provider's detail pane, data wiring
// (specs/20261003-020000-k8s-cluster-agent). Rendered by IntegrationsPanel.tsx INSTEAD OF
// the generic ProviderDetail form, like Buzz and GitHub. Admin-gated: a member who is not
// an owner or admin sees `SettingsManagedByAdmins`, and the server refuses every route for
// them regardless. Refreshes every 15 s so a cluster that was just installed turns
// Connected without a reload.
import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { addCluster, listClusters, mintAgentToken, rebindAgentToken, revokeAgentToken, type AgentKind, type MintedAgentToken } from '../../api/kubernetes';
import { removeConnection } from '../../api/integrations';
import { useMyRole } from '../../hooks/useMyRole';
import { SettingsManagedByAdmins } from '../settings/SettingsManagedByAdmins';
import { KubernetesConnectionView } from './KubernetesConnectionView';

/** Also the MySQL provider's pane (`kind="mysql"`): a MySQL agent is the same shape. */
export function KubernetesConnection({ slug, kind = 'kubernetes' }: { slug: string; kind?: AgentKind }): React.ReactElement {
  const role = useMyRole(slug);
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [minted, setMinted] = useState<MintedAgentToken | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const clusters = useQuery({
    queryKey: ['agent-connections', kind, slug],
    queryFn: () => listClusters(slug, kind),
    enabled: role.isAdmin,
    refetchInterval: 15_000,
  });
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 5_000);
    return () => clearInterval(t);
  }, []);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['agent-connections', kind, slug] });
  const onError = (e: Error) => setError(e.message);

  const mint = useMutation({
    mutationFn: (connectionId: string) => mintAgentToken(slug, connectionId, kind),
    onMutate: () => setError(null),
    onSuccess: (m) => {
      setMinted(m);
      void refresh();
    },
    onError,
  });
  const add = useMutation({
    mutationFn: (name: string) => addCluster(slug, name, kind),
    onMutate: () => setError(null),
    // A new cluster gets its token straight away: the command is the next thing anyone needs.
    onSuccess: (r) => mint.mutate(r.connectionId),
    onError,
  });
  const revoke = useMutation({ mutationFn: (id: string) => revokeAgentToken(slug, id, kind), onMutate: () => setError(null), onSuccess: () => void refresh(), onError });
  const rebind = useMutation({ mutationFn: (id: string) => rebindAgentToken(slug, id, kind), onMutate: () => setError(null), onSuccess: () => void refresh(), onError });
  const remove = useMutation({
    mutationFn: (id: string) => removeConnection(slug, kind, id),
    onMutate: () => setError(null),
    onSuccess: () => void refresh(),
    onError,
  });

  if (!role.ready) return <p className="muted">Loading…</p>;
  if (!role.isAdmin) return <SettingsManagedByAdmins slug={slug} />;

  const busy = [mint, add, revoke, rebind, remove].some((m) => m.isPending);
  return (
    <KubernetesConnectionView
      kind={kind}
      clusters={clusters.data ?? (clusters.isLoading ? null : [])}
      busy={busy}
      error={error ?? (clusters.error ? (clusters.error as Error).message : null)}
      minted={minted}
      nowMs={nowMs}
      onAdd={(name) => add.mutate(name)}
      onMint={(id) => mint.mutate(id)}
      onRevoke={(id) => revoke.mutate(id)}
      onRebind={(id) => rebind.mutate(id)}
      onRemove={(id) => remove.mutate(id)}
      onDismissMinted={() => setMinted(null)}
    />
  );
}
