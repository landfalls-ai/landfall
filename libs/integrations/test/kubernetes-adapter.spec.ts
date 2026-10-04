// kubernetes-adapter.spec.ts: specs/20261003-020000-k8s-cluster-agent (task S2). The wizard
// shape (one field, no secret), and verify READING the agent's liveness for the stored
// connection rather than probing: connected and degraded pass, the other four states fail
// with a reason, a pre-save check (no connection) says what to do, and the cluster name is
// validated.
import { IntegrationRegistry, KubernetesIntegrationAdapter, type ClusterAgentLiveness } from '../src';

const TENANT = '11111111-1111-4111-8111-111111111111';
const NOW = Date.parse('2026-10-03T12:00:00.000Z');

function adapterWith(live: ClusterAgentLiveness | undefined) {
  const reads: Array<[string, string]> = [];
  const adapter = new KubernetesIntegrationAdapter(async (tenantId, connectionId) => {
    reads.push([tenantId, connectionId]);
    return live;
  });
  return { adapter, reads };
}

describe('KubernetesIntegrationAdapter', () => {
  it('has one non-secret field and the telemetry capability', () => {
    const { adapter } = adapterWith(undefined);
    expect(adapter.id).toBe('kubernetes');
    expect(adapter.capabilities).toEqual(['telemetry']);
    expect(adapter.configSchema.fields.map((f) => [f.key, f.type, f.required])).toEqual([['clusterName', 'text', true]]);
  });

  it('reads the stored connection and passes a connected or degraded agent', async () => {
    const connected = adapterWith({ state: 'connected', lastSeenAt: new Date(NOW - 20_000).toISOString() });
    const ok = await connected.adapter.verify({ clusterName: 'prod-eu' }, { tenantId: TENANT, connectionId: 'prod-eu', nowMs: NOW });
    expect(ok).toEqual({ ok: true, status: 'connected', detail: 'agent heard from 20 s ago' });
    expect(connected.reads).toEqual([[TENANT, 'prod-eu']]);

    const degraded = adapterWith({ state: 'degraded', lastSeenAt: new Date(NOW - 5_000).toISOString(), reason: 'memory limiter dropping data' });
    const d = await degraded.adapter.verify({ clusterName: 'prod-eu' }, { tenantId: TENANT, connectionId: 'prod-eu', nowMs: NOW });
    expect(d.status).toBe('connected');
    expect(d.detail).toMatch(/degraded: memory limiter dropping data/);
  });

  it.each(['never', 'unreachable', 'uninstalled', 'revoked'] as const)('fails for a %s agent, with a reason', async (state) => {
    const { adapter } = adapterWith({ state });
    const r = await adapter.verify({ clusterName: 'prod-eu' }, { tenantId: TENANT, connectionId: 'prod-eu', nowMs: NOW });
    expect(r.ok).toBe(false);
    expect(r.detail).toMatch(/^Kubernetes: /);
  });

  it('never probes: a pre-save check reads nothing and says what to do; no reader fails closed', async () => {
    const { adapter, reads } = adapterWith({ state: 'connected' });
    const r = await adapter.verify({ clusterName: 'prod-eu' }, { tenantId: TENANT });
    expect(r).toMatchObject({ ok: false, status: 'failed' });
    expect(r.detail).toMatch(/mint an agent token/);
    expect(reads).toEqual([]);
    const bare = await new KubernetesIntegrationAdapter().verify({ clusterName: 'prod-eu' }, { tenantId: TENANT, connectionId: 'x' });
    expect(bare.ok).toBe(false);
  });

  it('validates the cluster name, through the registry too', async () => {
    const { adapter } = adapterWith({ state: 'connected' });
    expect((await adapter.verify({ clusterName: '../etc' }, { tenantId: TENANT, connectionId: 'x' })).ok).toBe(false);
    const registry = new IntegrationRegistry().register(adapter);
    const missing = await registry.runHealthCheck('kubernetes', {}, { tenantId: TENANT });
    expect(missing.detail).toMatch(/missing required: clusterName/);
  });
});
