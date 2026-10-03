// Kubernetes clusters (specs/20261003-020000-k8s-cluster-agent, tasks S2/S3/S5): the
// organization's cluster connections, each a cluster running the Landfall cluster agent.
// Every route is admin-only server-side. The only call that ever carries a secret is
// `mintAgentToken`, whose answer holds the token and the install command ONCE.
import { fetchJson, orgPath } from '@landfall/warroom-ui';

/** The six states a cluster connection shows. */
export type ClusterAgentState = 'never' | 'connected' | 'degraded' | 'unreachable' | 'uninstalled' | 'revoked';

export interface ClusterConnection {
  connectionId: string;
  label?: string;
  clusterName?: string;
  state: ClusterAgentState;
  lastSeenAt?: string;
  reason?: string;
  agentVersion?: string;
  kubernetesVersion?: string;
  nodeCount?: number;
  logs?: boolean;
  token: {
    live: boolean;
    lastFour?: string;
    createdAt?: string;
    lastUsedAt?: string;
    /** First 8 characters of the cluster's kube-system UID, once an agent bound the token. */
    boundTo?: string;
    previousValidUntil?: string;
  };
}

export interface MintedAgentToken {
  token: string;
  lastFour: string;
  rotated: boolean;
  previousValidUntil?: string;
  apiUrl: string;
  connectionId: string;
  helmInstall: string;
}

const base = (slug: string) => `${orgPath(slug)}/integrations/kubernetes`;
const connection = (slug: string, connectionId: string) => `${base(slug)}/connections/${encodeURIComponent(connectionId)}`;

export async function listClusters(slug: string): Promise<ClusterConnection[]> {
  const r = await fetchJson<{ clusters?: ClusterConnection[] }>(`${base(slug)}/clusters`);
  return r.clusters ?? [];
}

/** Adds a cluster connection named `name` (its connection id is derived from the name server-side). */
export function addCluster(slug: string, name: string): Promise<{ connectionId: string }> {
  return fetchJson(`${base(slug)}/connections`, { method: 'POST', body: { label: name, config: { clusterName: name } } });
}

export function mintAgentToken(slug: string, connectionId: string): Promise<MintedAgentToken> {
  return fetchJson(`${connection(slug, connectionId)}/agent-token`, { method: 'POST' });
}

export function revokeAgentToken(slug: string, connectionId: string): Promise<{ revoked: boolean }> {
  return fetchJson(`${connection(slug, connectionId)}/agent-token`, { method: 'DELETE' });
}

export function rebindAgentToken(slug: string, connectionId: string): Promise<{ rebound: true }> {
  return fetchJson(`${connection(slug, connectionId)}/agent-token/rebind`, { method: 'POST' });
}
