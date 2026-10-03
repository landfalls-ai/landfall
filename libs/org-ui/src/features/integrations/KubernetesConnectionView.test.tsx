// KubernetesConnectionView.test.tsx: specs/20261003-020000-k8s-cluster-agent (S2/S5). The
// pane's shape, rendered with react-dom/server: each of the six states with its label and
// the agent and Kubernetes versions, the token facts without the token, the install command
// shown once after a mint, and the token actions.
import { renderToStaticMarkup } from 'react-dom/server';
import { KubernetesConnectionView, STATE_LABEL, heardAgo } from './KubernetesConnectionView';
import type { ClusterConnection, MintedAgentToken } from '../../api/kubernetes';

const noop = () => undefined;
const handlers = { onAdd: noop, onMint: noop, onRevoke: noop, onRebind: noop, onRemove: noop, onDismissMinted: noop };
const NOW = Date.parse('2026-10-03T12:00:00.000Z');

const cluster = (over: Partial<ClusterConnection> = {}): ClusterConnection => ({
  connectionId: 'prod-eu',
  label: 'prod-eu',
  clusterName: 'prod-eu',
  state: 'connected',
  lastSeenAt: '2026-10-03T11:59:40.000Z',
  agentVersion: '0.1.0',
  kubernetesVersion: 'v1.31.4+k3s1',
  nodeCount: 3,
  token: { live: true, lastFour: 'wxyz', boundTo: 'a1b2c3d4', createdAt: '2026-10-03T11:00:00.000Z' },
  ...over,
});

const render = (clusters: ClusterConnection[] | null, minted: MintedAgentToken | null = null) =>
  renderToStaticMarkup(<KubernetesConnectionView clusters={clusters} busy={false} nowMs={NOW} minted={minted} {...handlers} />);

describe('KubernetesConnectionView', () => {
  it('shows a connected cluster with when it was heard from, versions and node count', () => {
    const html = render([cluster()]);
    expect(html).toContain('Connected');
    expect(html).toContain('Last heard from 20 s ago');
    expect(html).toContain('agent 0.1.0 · Kubernetes v1.31.4+k3s1 · 3 nodes');
    expect(html).toContain('Token ending <span class="mono">wxyz</span>, bound to cluster <span class="mono">a1b2c3d4</span>.');
    expect(html).toContain('Rotate token');
    expect(html).toContain('Re-bind to a rebuilt cluster');
  });

  it.each(['never', 'degraded', 'unreachable', 'uninstalled', 'revoked'] as const)('labels the %s state', (state) => {
    expect(render([cluster({ state, token: state === 'revoked' ? { live: false } : cluster().token })])).toContain(STATE_LABEL[state]);
  });

  it('a revoked cluster offers a new token and no revoke', () => {
    const html = render([cluster({ state: 'revoked', token: { live: false } })]);
    expect(html).toContain('Mint token');
    expect(html).not.toContain('Revoke token');
  });

  it('shows the install command once after a mint, never the token in the list', () => {
    const minted: MintedAgentToken = {
      token: 'lfa_secret',
      lastFour: 'cret',
      rotated: true,
      apiUrl: 'https://api.landfalls.ai',
      connectionId: 'prod-eu',
      helmInstall: 'helm install landfall-agent oci://public.ecr.aws/r9i3z7v6/charts/landfall-agent --set token=lfa_secret',
    };
    const html = render([cluster()], minted);
    expect(html).toContain('The token is shown once.');
    expect(html).toContain('previous token keeps working for 24 hours');
    expect(html).toContain('helm install landfall-agent');
    expect(render([cluster()])).not.toContain('lfa_');
  });

  it('an empty organization sees the add form', () => {
    const html = render([]);
    expect(html).toContain('No clusters yet.');
    expect(html).toContain('Add cluster');
  });

  it('heardAgo', () => {
    expect(heardAgo(undefined, NOW)).toBe('never');
    expect(heardAgo('2026-10-03T11:55:00.000Z', NOW)).toBe('5 min ago');
  });

  // specs/20261003-030000-mysql-signals: the same pane for the standalone MySQL agent.
  it('a MySQL agent shows each database with its state, and its run commands with the user SQL once', () => {
    const agent = cluster({
      connectionId: 'orders',
      label: 'orders prod',
      clusterName: 'orders prod',
      kubernetesVersion: undefined,
      nodeCount: undefined,
      databases: [
        { id: 'orders-db', state: 'connected' },
        { id: 'orders-replica', state: 'auth-failed', reason: 'the server refused the user (1045)' },
      ],
    });
    const minted: MintedAgentToken = {
      token: 'lfa_x',
      lastFour: 'abcd',
      rotated: false,
      apiUrl: 'https://api.landfalls.ai',
      connectionId: 'orders',
      helmInstall: 'helm install landfall-mysql-agent oci://public.ecr.aws/r9i3z7v6/charts/landfall-mysql-agent',
      dockerRun: 'docker run -d --name landfall-mysql-agent public.ecr.aws/r9i3z7v6/landfall-mysql-agent:0.1.0',
    };
    const html = renderToStaticMarkup(
      <KubernetesConnectionView kind="mysql" clusters={[agent]} busy={false} nowMs={NOW} minted={minted} {...handlers} />,
    );
    expect(html).toContain('MySQL agents');
    expect(html).toContain('orders-db');
    expect(html).toContain('Sign-in refused');
    expect(html).toContain('the server refused the user (1045)');
    expect(html).toContain('docker run -d --name landfall-mysql-agent');
    expect(html).toContain('GRANT PROCESS, REPLICATION CLIENT, REFERENCES ON *.*');
    expect(html).toContain('bound to agent');
    expect(html).not.toContain('Kubernetes v');
    expect(renderToStaticMarkup(<KubernetesConnectionView kind="mysql" clusters={[]} busy={false} nowMs={NOW} {...handlers} />)).toContain(
      'No MySQL agents yet.',
    );
  });
});
