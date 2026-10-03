// KubernetesConnectionView.tsx: the Kubernetes provider's detail pane, PRESENTATIONAL
// (specs/20261003-020000-k8s-cluster-agent, tasks S2/S5). A cluster has no credential to
// type in: the administrator names the cluster, Landfall mints an agent token and shows
// one `helm install` command ONCE, and the agent inside the cluster reports in by itself.
// The pane lists each cluster with its state (one of six), when it was last heard from,
// the agent and Kubernetes versions and the node count, plus the token actions: rotate,
// revoke, and re-bind for a rebuilt cluster. Pure props in, callbacks out, so it renders
// under react-dom/server in the unit test; `KubernetesConnection.tsx` wires the data.
import React, { useState } from 'react';
import { StatusDot } from '@landfall/warroom-ui';
import type { ClusterAgentState, ClusterConnection, MintedAgentToken } from '../../api/kubernetes';
import { CopyField } from './CopyField';

export interface KubernetesConnectionViewProps {
  clusters: ClusterConnection[] | null;
  busy: boolean;
  error?: string | null;
  /** The token just minted: shown once, until dismissed. */
  minted?: MintedAgentToken | null;
  nowMs: number;
  onAdd: (name: string) => void;
  onMint: (connectionId: string) => void;
  onRevoke: (connectionId: string) => void;
  onRebind: (connectionId: string) => void;
  onRemove: (connectionId: string) => void;
  onDismissMinted: () => void;
}

export const STATE_LABEL: Record<ClusterAgentState, string> = {
  never: 'Waiting for the agent',
  connected: 'Connected',
  degraded: 'Degraded',
  unreachable: 'Unreachable',
  uninstalled: 'Uninstalled',
  revoked: 'Token revoked',
};

const STATE_TONE: Record<ClusterAgentState, 'success' | 'warning' | 'danger' | 'neutral'> = {
  never: 'neutral',
  connected: 'success',
  degraded: 'warning',
  unreachable: 'danger',
  uninstalled: 'neutral',
  revoked: 'neutral',
};

const STATE_HELP: Record<ClusterAgentState, string> = {
  never: 'Mint a token and run the install command in the cluster. It reports in within a minute.',
  connected: 'The agent heartbeats every 30 seconds. Nothing about your workloads leaves the cluster unless an investigation involves it.',
  degraded: 'The agent is heard from but reports a problem.',
  unreachable: 'No heartbeat for over 90 seconds. Check that the agent pod is running and can reach Landfall.',
  uninstalled: 'The agent deregistered when its Helm release was deleted.',
  revoked: 'The token was revoked, so the agent is refused. Mint a new one to reconnect.',
};

/** "20 s ago", "4 min ago", "3 h ago". */
export function heardAgo(lastSeenAt: string | undefined, nowMs: number): string {
  if (!lastSeenAt) return 'never';
  const seconds = Math.max(0, Math.round((nowMs - Date.parse(lastSeenAt)) / 1000));
  if (seconds < 120) return `${seconds} s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 120) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)} h ago`;
}

function ClusterRow({ c, p }: { c: ClusterConnection; p: KubernetesConnectionViewProps }): React.ReactElement {
  const name = c.label ?? c.clusterName ?? c.connectionId;
  const facts = [
    c.agentVersion ? `agent ${c.agentVersion}` : '',
    c.kubernetesVersion ? `Kubernetes ${c.kubernetesVersion}` : '',
    typeof c.nodeCount === 'number' ? `${c.nodeCount} ${c.nodeCount === 1 ? 'node' : 'nodes'}` : '',
    c.logs ? 'container logs on' : '',
  ].filter(Boolean);
  return (
    <li className="integ-field" data-testid={`cluster-${c.connectionId}`}>
      <div className="integ-status-line">
        <StatusDot tone={STATE_TONE[c.state]} />
        <b>{name}</b> <span data-testid={`cluster-state-${c.connectionId}`}>{STATE_LABEL[c.state]}</span>
        {c.state !== 'never' && <span className="muted small"> · last heard from {heardAgo(c.lastSeenAt, p.nowMs)}</span>}
      </div>
      {facts.length > 0 && <p className="muted small">{facts.join(' · ')}</p>}
      <p className="muted small">
        {STATE_HELP[c.state]}
        {c.state === 'degraded' && c.reason ? ` ${c.reason}` : ''}
      </p>
      {c.token.live && (
        <p className="muted small" data-testid={`cluster-token-${c.connectionId}`}>
          Token ending {c.token.lastFour}
          {c.token.boundTo ? `, bound to cluster ${c.token.boundTo}` : ', not used yet'}
          {c.token.previousValidUntil ? `. The previous token works until ${new Date(c.token.previousValidUntil).toLocaleString()}.` : '.'}
        </p>
      )}
      <div className="integ-actions">
        <button type="button" className="btn btn-sm" onClick={() => p.onMint(c.connectionId)} disabled={p.busy}>
          {c.token.live ? 'Rotate token' : 'Mint token'}
        </button>
        {c.token.live && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => p.onRevoke(c.connectionId)} disabled={p.busy}>
            Revoke token
          </button>
        )}
        {c.token.live && c.token.boundTo && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => p.onRebind(c.connectionId)} disabled={p.busy}>
            Re-bind to a rebuilt cluster
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => p.onRemove(c.connectionId)} disabled={p.busy}>
          Remove
        </button>
      </div>
    </li>
  );
}

export function KubernetesConnectionView(p: KubernetesConnectionViewProps): React.ReactElement {
  const [name, setName] = useState('');
  return (
    <section className="integ-detail" data-testid="kubernetes-connection">
      <h2>Kubernetes clusters</h2>
      <p className="muted">
        A small read-only agent runs inside each cluster and dials out to Landfall; nothing in the cluster has to be
        reachable from outside. It answers questions only for an investigation the cluster is part of, from a fixed list of
        reads, and strips and redacts what it sends.
      </p>
      {p.error && (
        <p className="error" role="alert">
          {p.error}
        </p>
      )}

      {p.minted && (
        <div className="integ-field" data-testid="kubernetes-minted">
          <p className="small">
            <b>Copy this now.</b> The token is shown once.
            {p.minted.rotated ? ' The previous token keeps working for 24 hours, so you can update the cluster without a gap.' : ''}
          </p>
          <CopyField label="Install command" value={p.minted.helmInstall} />
          <button type="button" className="btn btn-ghost btn-sm" onClick={p.onDismissMinted}>
            I have copied it
          </button>
        </div>
      )}

      {p.clusters === null ? (
        <p className="muted">Loading…</p>
      ) : p.clusters.length === 0 ? (
        <p className="muted" data-testid="kubernetes-empty">
          No clusters yet.
        </p>
      ) : (
        <ul className="integ-list" style={{ listStyle: 'none', padding: 0 }}>
          {p.clusters.map((c) => (
            <ClusterRow key={c.connectionId} c={c} p={p} />
          ))}
        </ul>
      )}

      <form
        className="integ-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) p.onAdd(name.trim());
          setName('');
        }}
      >
        <div className="integ-field">
          <label htmlFor="k8s-cluster-name">Add a cluster</label>
          <input
            id="k8s-cluster-name"
            value={name}
            placeholder="prod-eu"
            maxLength={63}
            onChange={(e) => setName(e.target.value)}
          />
          <p className="muted small">How the room names this cluster. You get the install command next.</p>
        </div>
        <button type="submit" className="btn btn-primary" disabled={p.busy || !name.trim()}>
          Add cluster
        </button>
      </form>
    </section>
  );
}
