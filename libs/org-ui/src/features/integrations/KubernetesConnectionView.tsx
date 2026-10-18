// KubernetesConnectionView.tsx: the Kubernetes provider's detail pane, PRESENTATIONAL
// (specs/20261003-020000-k8s-cluster-agent, tasks S2/S5). A cluster has no credential to
// type in: the administrator names the cluster, Landfall mints an agent token and shows
// one `helm install` command ONCE, and the agent inside the cluster reports in by itself.
// The pane lists each cluster with its state (one of six), when it was last heard from,
// the agent and Kubernetes versions and the node count, plus the token actions: rotate,
// revoke, and re-bind for a rebuilt cluster. Pure props in, callbacks out, so it renders
// under react-dom/server in the unit test; `KubernetesConnection.tsx` wires the data.
import React, { useState } from 'react';
import { AgentMark, Button, SectionLabel, StatusDot } from '@landfall/warroom-ui';
import type { AgentKind, ClusterAgentState, ClusterConnection, MintedAgentToken } from '../../api/kubernetes';
import { CopyField } from './CopyField';
import { ProviderLogo } from './ProviderLogo';

export interface KubernetesConnectionViewProps {
  /** Which agent product this pane is for; `kubernetes` when absent. */
  kind?: AgentKind;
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

/** The MySQL agent's published read-only user (its repository's docs/mysql-user.sql). */
export const MYSQL_USER_SQL = `CREATE USER 'landfall'@'%' IDENTIFIED BY '<password>' REQUIRE SSL WITH MAX_USER_CONNECTIONS 10;
GRANT PROCESS, REPLICATION CLIENT, REFERENCES ON *.* TO 'landfall'@'%';
GRANT SELECT ON performance_schema.* TO 'landfall'@'%';
GRANT SELECT, EXECUTE ON sys.* TO 'landfall'@'%';`;

const MYSQL_STATE_HELP: Record<ClusterAgentState, string> = {
  never: 'Mint a token and run the agent next to your databases. It reports in within a minute.',
  connected: 'The agent heartbeats every 30 seconds. Nothing about your databases leaves your network unless an investigation involves them.',
  degraded: 'The agent is heard from but reports a problem.',
  unreachable: 'No heartbeat for over 90 seconds. Check that the agent is running and can reach Landfall.',
  uninstalled: 'The agent deregistered when it was uninstalled.',
  revoked: 'The token was revoked, so the agent is refused. Mint a new one to reconnect.',
};

const DATABASE_STATE: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  connected: { label: 'Connected', tone: 'success' },
  degraded: { label: 'Degraded', tone: 'warning' },
  'auth-failed': { label: 'Sign-in refused', tone: 'danger' },
  unreachable: { label: 'Unreachable', tone: 'danger' },
};

const COPY: Record<AgentKind, { title: string; sub: string; logo: string; logoName: string; intro: string; list: string; add: string; field: string; placeholder: string; fieldHelp: string; note: string; bound: string }> = {
  kubernetes: {
    title: 'Kubernetes clusters',
    sub: 'Telemetry · in-cluster agent',
    logo: 'kubernetes',
    logoName: 'Kubernetes cluster',
    intro:
      'A small read-only agent runs inside each cluster and dials out to Landfall; nothing in the cluster has to be reachable from outside. It answers questions only for an investigation the cluster is part of, from a fixed list of reads, and strips and redacts what it sends.',
    list: 'Clusters',
    add: 'Add a cluster',
    field: 'Cluster name',
    placeholder: 'prod-eu',
    fieldHelp: 'How the room names this cluster. You get the install command next.',
    note: 'Agents in a room reach a cluster only after someone adds it to that incident, and only through the fixed list of read-only queries.',
    bound: 'cluster',
  },
  mysql: {
    title: 'MySQL agents',
    sub: 'Telemetry · standalone agent',
    logo: 'mysql',
    logoName: 'MySQL',
    intro:
      'A small read-only agent you run next to your databases dials out to Landfall; no database has to be reachable from outside, and its password never leaves your network. It answers questions only for an investigation the databases are part of: schema changes, errors, statement digests, sessions, locks and server metrics. Never a table row.',
    list: 'Agents',
    add: 'Add a MySQL agent',
    field: 'Agent name',
    placeholder: 'orders-prod',
    fieldHelp: 'How the room names this agent and its databases. You get the run command next.',
    note: 'Agents in a room reach a database only after someone adds it to that incident, and only through the fixed list of read-only queries.',
    bound: 'agent',
  },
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
  const kind = p.kind ?? 'kubernetes';
  const name = c.label ?? c.clusterName ?? c.connectionId;
  const facts = [
    c.agentVersion ? `agent ${c.agentVersion}` : '',
    c.kubernetesVersion ? `Kubernetes ${c.kubernetesVersion}` : '',
    typeof c.nodeCount === 'number' ? `${c.nodeCount} ${c.nodeCount === 1 ? 'node' : 'nodes'}` : '',
    c.logs ? 'container logs on' : '',
  ].filter(Boolean);
  return (
    <li className="k8s-cluster" data-testid={`cluster-${c.connectionId}`}>
      <div className="k8s-cluster-head">
        <span className="k8s-cluster-name">{name}</span>
        <span className={`integ-status${c.state === 'connected' ? ' integ-status--on' : ''}`}>
          <StatusDot tone={STATE_TONE[c.state]} />
          <span data-testid={`cluster-state-${c.connectionId}`}>{STATE_LABEL[c.state]}</span>
        </span>
      </div>
      {c.state !== 'never' && <div className="k8s-cluster-meta">Last heard from {heardAgo(c.lastSeenAt, p.nowMs)}</div>}
      {facts.length > 0 && <div className="k8s-cluster-facts">{facts.join(' · ')}</div>}
      {c.databases && c.databases.length > 0 && (
        <ul className="k8s-databases" data-testid={`cluster-databases-${c.connectionId}`}>
          {c.databases.map((d) => {
            const st = DATABASE_STATE[d.state] ?? { label: d.state, tone: 'neutral' as const };
            return (
              <li key={d.id}>
                <span className="k8s-db-name">{d.id}</span>
                <span className="integ-status">
                  <StatusDot tone={st.tone} />
                  {st.label}
                </span>
                {d.reason && <span className="k8s-db-reason">{d.reason}</span>}
              </li>
            );
          })}
        </ul>
      )}
      <p className="k8s-cluster-help">
        {(kind === 'mysql' ? MYSQL_STATE_HELP : STATE_HELP)[c.state]}
        {c.state === 'degraded' && c.reason ? ` ${c.reason}` : ''}
      </p>
      {c.token.live && (
        <p className="k8s-cluster-help" data-testid={`cluster-token-${c.connectionId}`}>
          Token ending <span className="mono">{c.token.lastFour}</span>
          {c.token.boundTo ? (
            <>
              , bound to {COPY[kind].bound} <span className="mono">{c.token.boundTo}</span>
            </>
          ) : (
            ', not used yet'
          )}
          {c.token.previousValidUntil ? `. The previous token works until ${new Date(c.token.previousValidUntil).toLocaleString()}.` : '.'}
        </p>
      )}
      <div className="integ-actions k8s-cluster-actions">
        <Button variant="outline" small onClick={() => p.onMint(c.connectionId)} disabled={p.busy}>
          {c.token.live ? 'Rotate token' : 'Mint token'}
        </Button>
        {c.token.live && (
          <Button variant="ghost" small onClick={() => p.onRevoke(c.connectionId)} disabled={p.busy}>
            Revoke token
          </Button>
        )}
        {c.token.live && c.token.boundTo && (
          <Button variant="ghost" small onClick={() => p.onRebind(c.connectionId)} disabled={p.busy}>
            {kind === 'mysql' ? 'Re-bind to a new agent' : 'Re-bind to a rebuilt cluster'}
          </Button>
        )}
        <Button variant="ghost" small onClick={() => p.onRemove(c.connectionId)} disabled={p.busy}>
          Remove
        </Button>
      </div>
    </li>
  );
}

export function KubernetesConnectionView(p: KubernetesConnectionViewProps): React.ReactElement {
  const [name, setName] = useState('');
  const kind = p.kind ?? 'kubernetes';
  const copy = COPY[kind];
  const connected = (p.clusters ?? []).filter((c) => c.state === 'connected').length;
  const total = p.clusters?.length ?? 0;
  return (
    <aside className="integ-detail" data-testid={kind === 'mysql' ? 'mysql-connection' : 'kubernetes-connection'}>
      <div className="integ-detail-head">
        <ProviderLogo id={copy.logo} name={copy.logoName} large />
        <div>
          <div className="integ-detail-name">{copy.title}</div>
          <div className="integ-detail-sub">{copy.sub}</div>
        </div>
        <span className={`integ-status${connected > 0 ? ' integ-status--on' : ''}`} style={{ marginLeft: 'auto', fontSize: 11.5 }}>
          <StatusDot tone={connected > 0 ? 'success' : 'neutral'} />
          {total === 0 ? 'Not configured' : `${connected} of ${total} connected`}
        </span>
      </div>
      <p className="integ-note" style={{ marginTop: 10 }}>
        {copy.intro}
      </p>
      {p.error && (
        <div className="integ-health integ-health--bad" role="alert" style={{ marginTop: 8, fontWeight: 400 }}>
          {p.error}
        </div>
      )}

      {p.minted && (
        <div className="integ-section k8s-minted" data-testid="kubernetes-minted">
          <SectionLabel>{kind === 'mysql' ? 'Run the agent' : 'Install the agent'}</SectionLabel>
          <p className="k8s-cluster-help">
            <b>Copy this now.</b> The token is shown once.
            {p.minted.rotated ? ` The previous token keeps working for 24 hours, so you can update the ${copy.bound} without a gap.` : ''}
          </p>
          {kind === 'mysql' ? (
            <>
              <p className="k8s-cluster-help">
                1. On each database, create the agent&apos;s read-only user (pick a password; it stays with you):
              </p>
              <CopyField label="Database user" value={MYSQL_USER_SQL} />
              <p className="k8s-cluster-help">
                2. Run the agent where it can reach the database, with the endpoint and that password filled in:
              </p>
              {p.minted.dockerRun && <CopyField label="Docker" value={p.minted.dockerRun} />}
              <CopyField label="Or Kubernetes" value={p.minted.helmInstall} />
            </>
          ) : (
            <CopyField label="Install command" value={p.minted.helmInstall} />
          )}
          <div className="integ-actions" style={{ marginTop: 8 }}>
            <Button variant="outline" small onClick={p.onDismissMinted}>
              I have copied it
            </Button>
          </div>
        </div>
      )}

      <div className="integ-section">
        <SectionLabel>{copy.list}</SectionLabel>
        {p.clusters === null ? (
          <p className="k8s-cluster-help">Loading…</p>
        ) : p.clusters.length === 0 ? (
          <p className="k8s-cluster-help" data-testid="kubernetes-empty">
            {kind === 'mysql' ? 'No MySQL agents yet.' : 'No clusters yet.'}
          </p>
        ) : (
          <ul className="k8s-clusters">
            {p.clusters.map((c) => (
              <ClusterRow key={c.connectionId} c={c} p={p} />
            ))}
          </ul>
        )}
      </div>

      <form
        className="integ-section"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) p.onAdd(name.trim());
          setName('');
        }}
      >
        <SectionLabel>{copy.add}</SectionLabel>
        <div className="integ-form">
          <label htmlFor="k8s-cluster-name">
            <span className="ds-field-label">{copy.field}</span>
            <input
              id="k8s-cluster-name"
              className="ds-input"
              value={name}
              placeholder={copy.placeholder}
              maxLength={63}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <span className="integ-check-help">{copy.fieldHelp}</span>
        </div>
        <div className="integ-actions">
          <Button type="submit" variant="primary" disabled={!name.trim()} busy={p.busy}>
            {kind === 'mysql' ? 'Add agent' : 'Add cluster'}
          </Button>
        </div>
      </form>

      <div className="integ-note">
        <AgentMark /> {copy.note}
      </div>
    </aside>
  );
}
