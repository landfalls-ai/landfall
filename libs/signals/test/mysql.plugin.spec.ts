// mysql.plugin.spec.ts: specs/20261003-030000-mysql-signals. The `mysql` source over a fake
// agent relay: its own integration (one connection = one standalone MySQL agent), the closed
// operation list narrowed to what the agent registered, the databases named in `target`,
// reads handed to the relay as `mysql` with the incident, an unknown database refused before
// anything is queued, the factory refusing an agent with no database yet, and the shapes.
import {
  MYSQL_OPERATIONS,
  MysqlSourceFactory,
  MysqlSourcePlugin,
  SOURCE_KINDS,
  SourceConfigError,
  createDefaultSourceFactoryRegistry,
  mysqlToSeries,
  shapeRawBySource,
  type AgentRelay,
  type AgentRelayRequest,
} from '../src';

const TENANT = '11111111-1111-4111-8111-111111111111';
const ALL_OPS = MYSQL_OPERATIONS.map((d) => d.operation);
const TARGETS = [
  { id: 'orders-db', state: 'connected' },
  { id: 'orders-replica', state: 'degraded', reason: 'performance_schema is off' },
];

function fakeRelay(describe: Awaited<ReturnType<AgentRelay['describe']>> = { state: 'connected', operations: ALL_OPS, logs: false, targets: TARGETS }) {
  const calls: AgentRelayRequest[] = [];
  const modules: Array<string | undefined> = [];
  const relay: AgentRelay = {
    invoke: async (req) => {
      calls.push(req);
      return { ok: true, result: { raw: { target: 'orders-db', changes: [] }, fetchedAt: '2026-10-03T12:00:00.000Z' } };
    },
    describe: async (_t, _c, module) => {
      modules.push(module);
      return describe;
    },
  };
  return { relay, calls, modules };
}

function plugin(relay: AgentRelay, registered: string[] = ALL_OPS) {
  return new MysqlSourcePlugin({ tenantId: TENANT, connectionId: 'orders', agentName: 'orders prod', registered, targets: TARGETS, relay });
}

describe('MysqlSourcePlugin', () => {
  it('advertises the closed list the agent registered, with valid kinds and the databases named', () => {
    const { relay } = fakeRelay();
    const ops = plugin(relay, [...ALL_OPS, 'mysql.drop_table']).operations();
    expect(ops.map((d) => d.operation)).toEqual(ALL_OPS);
    for (const d of ops) expect(SOURCE_KINDS).toContain(d.kind);
    expect(ops[0]?.params['target']).toContain('orders-db, orders-replica');
  });

  it('hands a read to the relay as mysql, with the incident, and returns the raw verbatim', async () => {
    const { relay, calls } = fakeRelay();
    const result = await plugin(relay).invoke('mysql.schema_changes', { target: 'orders-db' }, { tenantId: TENANT, actorId: 'u', incidentId: 'inc-1' });
    expect(calls).toEqual([
      {
        tenantId: TENANT,
        integrationId: 'mysql',
        connectionId: 'orders',
        incidentId: 'inc-1',
        operation: 'mysql.schema_changes',
        params: { target: 'orders-db' },
        timeoutMs: 15_000,
      },
    ]);
    expect(result).toMatchObject({ source: 'mysql', operation: 'mysql.schema_changes', raw: { target: 'orders-db', changes: [] } });
  });

  it('refuses an unknown database and an unknown operation before queueing anything', async () => {
    const { relay, calls } = fakeRelay();
    await expect(plugin(relay).invoke('mysql.sessions', { target: 'billing' }, { tenantId: TENANT, actorId: 'u', incidentId: 'i' })).rejects.toThrow(
      /no database "billing".*orders-db, orders-replica/,
    );
    await expect(plugin(relay).invoke('mysql.drop_table', {}, { tenantId: TENANT, actorId: 'u', incidentId: 'i' })).rejects.toThrow(/unknown operation/);
    expect(calls).toEqual([]);
  });
});

describe('MysqlSourceFactory', () => {
  const factory = new MysqlSourceFactory();
  const target = { tenantId: TENANT, connectionId: 'orders' };

  it('is its own integration, involvement-gated, and registered among the defaults', () => {
    expect(factory.integrationId).toBe('mysql');
    expect(factory.requiresInvolvement).toBe(true);
    const registry = createDefaultSourceFactoryRegistry();
    expect(registry.get('mysql')?.integrationId).toBe('mysql');
    expect([...registry.involvementGated()]).toEqual(expect.arrayContaining(['kubernetes', 'mysql']));
  });

  it('builds from what the agent registered and heartbeat, asking the relay for the mysql module', async () => {
    const { relay, modules } = fakeRelay();
    const built = await factory.buildFrom({ name: 'orders prod' }, {}, { agentRelay: relay }, target);
    expect(built.source).toBe('mysql');
    expect(built.operations()).toHaveLength(ALL_OPS.length);
    expect(modules).toEqual(['mysql']);
  });

  it('refuses an agent that never registered or has reported no database yet', async () => {
    const never: AgentRelay = { invoke: async () => ({ ok: false, code: 'agent-not-connected', message: '' }), describe: async () => undefined };
    await expect(factory.buildFrom({ name: 'x' }, {}, { agentRelay: never }, target)).rejects.toBeInstanceOf(SourceConfigError);
    const none = fakeRelay({ state: 'connected', operations: ALL_OPS, logs: false, targets: [] }).relay;
    await expect(factory.buildFrom({ name: 'x' }, {}, { agentRelay: none }, target)).rejects.toThrow(/no database yet/);
    await expect(factory.buildFrom({}, {}, { agentRelay: fakeRelay().relay }, target)).rejects.toBeInstanceOf(SourceConfigError);
  });
});

describe('mysql shapes', () => {
  it('turns mysql.status series and error spikes into series, and nothing else', () => {
    const status = {
      series: [
        { metric: 'mysql.threads', attributes: { kind: 'running' }, unit: '{thread}', kind: 'gauge', points: [['2026-10-03T12:00:30Z', 4], ['2026-10-03T12:00:00Z', 3]] },
        { metric: 'mysql.operations', attributes: { operation: 'read' }, unit: '1', kind: 'rate', points: [['2026-10-03T12:00:30Z', 120.5]] },
      ],
    };
    const series = mysqlToSeries(status);
    expect(series?.map((s) => s.label)).toEqual(['mysql.threads {kind=running}', 'mysql.operations {operation=read}']);
    expect(series?.[0]?.points.map((p) => p.v)).toEqual([3, 4]);
    expect(series?.[1]?.unit).toBe('1/s');
    const errors = { window: { errors: [{ number: 1054, name: 'ER_BAD_FIELD_ERROR', raised: 240, series: [['2026-10-03T12:00:30Z', 240]] }] } };
    expect(mysqlToSeries(errors)?.[0]).toMatchObject({ label: '1054 ER_BAD_FIELD_ERROR', points: [{ v: 240 }] });
    expect(mysqlToSeries({ changes: [] })).toBeUndefined();
    expect(shapeRawBySource('mysql', status)?.series).toHaveLength(2);
  });
});
