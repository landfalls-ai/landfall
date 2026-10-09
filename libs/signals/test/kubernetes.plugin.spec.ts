// kubernetes.plugin.spec.ts: specs/20261003-020000-k8s-cluster-agent (task S7, S10). The
// `kubernetes` source over a fake agent relay: the closed operation list narrowed to what the
// agent registered (logs only when enabled), reads handed to the relay with the incident on
// the context, an agent-side error folded into `partial` + `error`, a relay refusal thrown
// (the registry folds it), the shape adapters, and the factory refusing a connection whose
// agent never registered.
import {
  KubernetesSourceFactory,
  KubernetesSourcePlugin,
  KUBERNETES_OPERATIONS,
  PluginRegistry,
  SourceConfigError,
  SOURCE_KINDS,
  createDefaultSourceFactoryRegistry,
  kubernetesToEntries,
  kubernetesToSeries,
  shapeRawBySource,
  type AgentRelay,
  type AgentRelayRequest,
} from '../src';

const TENANT = '11111111-1111-4111-8111-111111111111';
const ALL_OPS = KUBERNETES_OPERATIONS.map((d) => d.operation);

function fakeRelay(answer: Awaited<ReturnType<AgentRelay['invoke']>> = { ok: true, result: { raw: { events: [] }, fetchedAt: '2026-10-03T12:00:00.000Z' } }) {
  const calls: AgentRelayRequest[] = [];
  const relay: AgentRelay = {
    invoke: async (req) => {
      calls.push(req);
      return answer;
    },
    describe: async () => ({ state: 'connected', operations: ALL_OPS, logs: false }),
  };
  return { relay, calls };
}

function plugin(relay: AgentRelay, logs = false, registered: string[] = ALL_OPS) {
  return new KubernetesSourcePlugin({ tenantId: TENANT, connectionId: 'prod-eu', clusterName: 'prod-eu', registered, logs, relay });
}

describe('KubernetesSourcePlugin', () => {
  it('advertises the closed list the agent registered, every descriptor with a valid kind, logs only when enabled', () => {
    const { relay } = fakeRelay();
    const ops = plugin(relay).operations().map((d) => d.operation);
    expect(ops).toEqual(ALL_OPS.filter((o) => o !== 'k8s.logs'));
    expect(plugin(relay, true).operations().map((d) => d.operation)).toContain('k8s.logs');
    expect(plugin(relay, true, ['k8s.events', 'k8s.exec']).operations().map((d) => d.operation)).toEqual(['k8s.events']);
    for (const d of plugin(relay, true).operations()) expect(SOURCE_KINDS).toContain(d.kind);
    // topology is a change list, never a new kind (senior design review M2).
    expect(KUBERNETES_OPERATIONS.find((d) => d.operation === 'k8s.topology')?.kind).toBe('changes');
  });

  it('hands a read to the relay with the incident and connection, and returns the raw verbatim', async () => {
    const { relay, calls } = fakeRelay({ ok: true, result: { raw: { events: [{ at: '2026-10-03T11:59:00Z', reason: 'BackOff' }] }, fetchedAt: '2026-10-03T12:00:00.000Z' } });
    const result = await plugin(relay).invoke('k8s.events', { namespace: 'shop' }, { tenantId: TENANT, actorId: 'u', incidentId: 'inc-1' });
    expect(calls).toEqual([
      { tenantId: TENANT, connectionId: 'prod-eu', incidentId: 'inc-1', operation: 'k8s.events', params: { namespace: 'shop' }, timeoutMs: 15_000 },
    ]);
    expect(result).toEqual({
      source: 'kubernetes',
      operation: 'k8s.events',
      params: { namespace: 'shop' },
      fetchedAt: '2026-10-03T12:00:00.000Z',
      raw: { events: [{ at: '2026-10-03T11:59:00Z', reason: 'BackOff' }] },
    });
  });

  it("folds an agent-side error object into partial + error", async () => {
    const { relay } = fakeRelay({ ok: true, result: { raw: null, error: { code: 'not-found', message: 'metrics-server is absent' } } });
    const result = await plugin(relay).invoke('k8s.resources', { kind: 'pods' }, { tenantId: TENANT, actorId: 'u', incidentId: 'inc-1' });
    expect(result.partial).toBe(true);
    expect(result.error).toBe('not-found: metrics-server is absent');
    expect(result.raw).toBeUndefined();
  });

  it('maps the agent error codes to the Source Protocol string; an unknown code reads as internal', async () => {
    for (const [code, expected] of [
      ['forbidden', 'forbidden: logs are off'],
      ['invalid-params', 'invalid-params: logs are off'],
      ['made-up', 'internal: logs are off'],
    ] as const) {
      const { relay } = fakeRelay({ ok: true, result: { raw: null, partial: true, error: { code, message: 'logs are off' } } });
      const result = await plugin(relay).invoke('k8s.events', {}, { tenantId: TENANT, actorId: 'u', incidentId: 'i' });
      expect(result).toMatchObject({ partial: true, error: expected });
    }
  });

  it('refuses an operation outside the list, another tenant, and a relay refusal, all as a registry partial', async () => {
    const { relay, calls } = fakeRelay({ ok: false, code: 'cluster-not-involved', message: 'not part of this investigation' });
    const registry = new PluginRegistry();
    registry.register(plugin(relay));
    const ctx = { tenantId: TENANT, actorId: 'u', incidentId: 'inc-1' };
    expect((await registry.invoke('kubernetes', 'k8s.exec', {}, ctx)).error).toMatch(/unknown operation "k8s.exec"/);
    expect((await registry.invoke('kubernetes', 'k8s.events', {}, { ...ctx, tenantId: '22222222-2222-4222-8222-222222222222' })).error).toMatch(/another organization/);
    expect(calls).toHaveLength(0);
    const refused = await registry.invoke('kubernetes', 'k8s.events', {}, ctx);
    expect(refused).toMatchObject({ partial: true, error: 'cluster-not-involved: not part of this investigation' });
  });

  it('canonical logs read container logs when logs are on, events otherwise', async () => {
    const { relay, calls } = fakeRelay();
    const window = { fromMs: Date.now() - 600_000, toMs: Date.now() };
    await plugin(relay, true).logs.range({ query: 'shop/checkout-api-7d9/app', window, limit: 50 }, { tenantId: TENANT, actorId: 'u', incidentId: 'i' });
    await plugin(relay, false).logs.range({ query: 'shop/checkout-api-7d9', window }, { tenantId: TENANT, actorId: 'u', incidentId: 'i' });
    expect(calls[0]).toMatchObject({ operation: 'k8s.logs', params: { namespace: 'shop', pod: 'checkout-api-7d9', container: 'app', tailLines: 50 } });
    expect(calls[1]).toMatchObject({ operation: 'k8s.events', params: { namespace: 'shop' } });
  });
});

describe('kubernetes shape adapters', () => {
  it('toSeries: the busiest items, cpu and memory as separate one-point series', () => {
    const series = kubernetesToSeries({
      source: 'kubernetes',
      operation: 'k8s.resources',
      fetchedAt: '2026-10-03T12:00:00.000Z',
      raw: { items: [{ kind: 'Pod', namespace: 'shop', name: 'a', cpuMillicores: 5, memoryBytes: 100 }, { kind: 'Pod', namespace: 'shop', name: 'b', cpuMillicores: 50, memoryBytes: 200 }] },
    });
    expect(series?.map((s) => s.label)).toEqual(['shop/b cpu', 'shop/b memory', 'shop/a cpu', 'shop/a memory']);
    expect(series?.[0]).toEqual({ label: 'shop/b cpu', unit: 'millicores', points: [{ t: '2026-10-03T12:00:00.000Z', v: 50 }] });
    expect(kubernetesToSeries({ events: [] })).toBeUndefined();
  });

  it('toSeries: workload status as available replicas, then restarts, one point each', () => {
    const series = kubernetesToSeries({
      source: 'kubernetes',
      operation: 'k8s.workloads.status',
      fetchedAt: '2026-10-03T12:00:00.000Z',
      raw: { workloads: [{ kind: 'Deployment', namespace: 'shop', name: 'checkout-api', replicas: 2, ready: 2, available: 2, restarts: 9 }] },
    });
    expect(series).toEqual([
      { label: 'shop/checkout-api available', unit: 'replicas', points: [{ t: '2026-10-03T12:00:00.000Z', v: 2 }] },
      { label: 'shop/checkout-api restarts', unit: 'restarts', points: [{ t: '2026-10-03T12:00:00.000Z', v: 9 }] },
    ]);
    expect(kubernetesToSeries({ workloads: [] })).toBeUndefined();
  });

  it('toEntries: events and log lines, time-ordered', () => {
    const entries = kubernetesToEntries({
      events: [
        { at: '2026-10-03T12:00:05Z', type: 'Warning', reason: 'BackOff', message: 'Back-off restarting failed container', object: { kind: 'Pod', namespace: 'shop', name: 'checkout-api-7d9' }, count: 4 },
        { at: '2026-10-03T12:00:01Z', type: 'Normal', reason: 'Pulled', message: 'pulled', object: { kind: 'Pod', namespace: 'shop', name: 'checkout-api-7d9' }, count: 1 },
      ],
    });
    expect(entries?.map((e) => e.line)).toEqual([
      'Normal Pulled Pod shop/checkout-api-7d9: pulled',
      'Warning BackOff Pod shop/checkout-api-7d9: Back-off restarting failed container (x4)',
    ]);
    expect(entries?.[1].labels).toEqual({ type: 'Warning', reason: 'BackOff', kind: 'Pod', namespace: 'shop' });
    expect(kubernetesToEntries({ lines: [{ at: '2026-10-03T12:00:00Z', line: 'panic: config missing' }] })).toEqual([
      { t: '2026-10-03T12:00:00.000Z', line: 'panic: config missing' },
    ]);
    expect(shapeRawBySource('kubernetes', { lines: [{ at: '2026-10-03T12:00:00Z', line: 'x' }] })).toEqual({ entries: [{ t: '2026-10-03T12:00:00.000Z', line: 'x' }] });
  });
});

describe('KubernetesSourceFactory', () => {
  const factory = new KubernetesSourceFactory();
  const target = { tenantId: TENANT, connectionId: 'prod-eu' };

  it('is involvement-gated and registered among the defaults', () => {
    expect(factory.requiresInvolvement).toBe(true);
    const registry = createDefaultSourceFactoryRegistry();
    expect(registry.get('kubernetes')?.integrationId).toBe('kubernetes');
    expect([...registry.involvementGated()]).toEqual(expect.arrayContaining(['kubernetes', 'mysql']));
  });

  it('builds from what the agent registered', async () => {
    const { relay } = fakeRelay();
    const built = await factory.buildFrom({ clusterName: 'prod-eu' }, {}, { agentRelay: relay }, target);
    expect(built.source).toBe('kubernetes');
    expect(built.operations().length).toBe(ALL_OPS.length - 1);
  });

  it('refuses without a relay, without a resolved connection, and for an agent that never registered or was uninstalled', async () => {
    const { relay } = fakeRelay();
    await expect(factory.buildFrom({ clusterName: 'prod-eu' }, {}, {}, target)).rejects.toBeInstanceOf(SourceConfigError);
    await expect(factory.buildFrom({ clusterName: 'prod-eu' }, {}, { agentRelay: relay }, {})).rejects.toBeInstanceOf(SourceConfigError);
    await expect(factory.buildFrom({}, {}, { agentRelay: relay }, target)).rejects.toThrow(/clusterName missing/);
    const never: AgentRelay = { invoke: relay.invoke, describe: async () => undefined };
    await expect(factory.buildFrom({ clusterName: 'prod-eu' }, {}, { agentRelay: never }, target)).rejects.toThrow(/not registered yet/);
    const gone: AgentRelay = { invoke: relay.invoke, describe: async () => ({ state: 'uninstalled', operations: ALL_OPS, logs: false }) };
    await expect(factory.buildFrom({ clusterName: 'prod-eu' }, {}, { agentRelay: gone }, target)).rejects.toThrow(/uninstalled/);
  });
});
