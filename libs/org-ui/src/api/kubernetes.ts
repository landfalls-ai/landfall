// Agent connections (specs/20261003-020000-k8s-cluster-agent, specs/20261003-030000-mysql-signals):
// the organization's Kubernetes clusters, each running the Landfall cluster agent, and its MySQL
// agents, each a standalone Landfall MySQL agent next to the databases it reads. Both are the
// same shape and the same routes under their own integration. Every route is admin-only
// server-side. The only call that ever carries a secret is
// `mintAgentToken`, whose answer holds the token and the install command ONCE.
import { fetchJson, orgPath } from '@landfall/warroom-ui';

/** The six states a cluster connection shows. */
export type ClusterAgentState = 'never' | 'connected' | 'degraded' | 'unreachable' | 'uninstalled' | 'revoked';

/** The two agent products. */
export type AgentKind = 'kubernetes' | 'mysql';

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
  /** A MySQL agent's databases, as its last heartbeat reported them. */
  databases?: Array<{ id: string; state: 'connected' | 'auth-failed' | 'unreachable' | 'degraded' | string; reason?: string }>;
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
  /** The MySQL agent also runs as a plain container. */
  dockerRun?: string;
}

const base = (slug: string, kind: AgentKind = 'kubernetes') => `${orgPath(slug)}/integrations/${kind}`;
const connection = (slug: string, connectionId: string, kind: AgentKind = 'kubernetes') =>
  `${base(slug, kind)}/connections/${encodeURIComponent(connectionId)}`;

export async function listClusters(slug: string, kind: AgentKind = 'kubernetes'): Promise<ClusterConnection[]> {
  const r = await fetchJson<{ clusters?: ClusterConnection[] }>(`${base(slug, kind)}/agents`);
  return r.clusters ?? [];
}

/** Adds an agent connection named `name` (its connection id is derived from the name server-side). */
export function addCluster(slug: string, name: string, kind: AgentKind = 'kubernetes'): Promise<{ connectionId: string }> {
  const config = kind === 'mysql' ? { name } : { clusterName: name };
  return fetchJson(`${base(slug, kind)}/connections`, { method: 'POST', body: { label: name, config } });
}

export function mintAgentToken(slug: string, connectionId: string, kind: AgentKind = 'kubernetes'): Promise<MintedAgentToken> {
  return fetchJson(`${connection(slug, connectionId, kind)}/agent-token`, { method: 'POST' });
}

export function revokeAgentToken(slug: string, connectionId: string, kind: AgentKind = 'kubernetes'): Promise<{ revoked: boolean }> {
  return fetchJson(`${connection(slug, connectionId, kind)}/agent-token`, { method: 'DELETE' });
}

export function rebindAgentToken(slug: string, connectionId: string, kind: AgentKind = 'kubernetes'): Promise<{ rebound: true }> {
  return fetchJson(`${connection(slug, connectionId, kind)}/agent-token/rebind`, { method: 'POST' });
}
