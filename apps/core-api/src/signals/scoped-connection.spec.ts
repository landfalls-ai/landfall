// scoped-connection.spec.ts — specs/20261002-124029-practice-rooms (Demo sandbox).
//
// A demo room's data source is an ordinary AWS connection that exists for that ONE
// incident room. Three rules carry it, and this file is their truth table:
//
//   R1  `ConfigStore.list()` returns organization-level connections only.
//   R2  A read that carries an incident id and names no connection resolves to that
//       incident's scoped connection. A room that has one reads through it only.
//   R3  A named connection id resolves a scoped connection too (the widget wall
//       renders with a connection id and no incident).
//
// And the one that matters most: a REAL room in an organization that happens to
// have a demo running resolves exactly as it would without the demo.
import {
  AwsIntegrationAdapter,
  InMemoryConfigStore,
  type StoredIntegrationWithSecrets,
} from '@landfall/integrations';
import {
  CREDENTIAL_CACHE_TTL_MS,
  DEMO_ENDED_REASON,
  SCOPED_CONNECTION_CACHE_MAX,
  TenantCredentialResolver,
} from './tenant-credential-resolver';
import { TenantPluginRegistry } from './tenant-plugin-registry';
import { mapWidgetRequest, type AgentWidgetSpec } from '../dashboards/widget-request';

const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG = '22222222-2222-4222-8222-222222222222';
const DEMO_ROOM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const REAL_ROOM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const RUN_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const DEMO_CONNECTION = 'demo-418204776193';

function aws(connectionId: string, scopeIncidentId?: string): StoredIntegrationWithSecrets {
  return {
    integrationId: 'aws',
    connectionId,
    ...(scopeIncidentId ? { label: 'Demo sandbox', scopeIncidentId } : {}),
    configured: true,
    nonSecrets: { authMode: 'keys', region: 'us-east-1', endpoint: `http://${connectionId}.test`, accessKeyId: `AKIA-${connectionId}` },
    secretKeys: ['secretAccessKey'],
    secrets: { secretAccessKey: `secret-${connectionId}` },
    configuredAt: '2026-10-02T00:00:00.000Z',
  };
}

/** What End leaves of the demo's connection: the same row, no secret, not configured, still scoped to the room. */
function tombstone(): StoredIntegrationWithSecrets {
  return {
    integrationId: 'aws',
    connectionId: DEMO_CONNECTION,
    label: 'Demo sandbox (ended)',
    scopeIncidentId: DEMO_ROOM,
    configured: false,
    nonSecrets: { provenance: 'demo-sandbox' },
    secretKeys: [],
    secrets: {},
    configuredAt: '2026-10-02T01:00:00.000Z',
  };
}

function datadog(): StoredIntegrationWithSecrets {
  return {
    integrationId: 'datadog',
    connectionId: 'default',
    configured: true,
    nonSecrets: { site: 'datadoghq.com' },
    secretKeys: ['apiKey', 'appKey'],
    secrets: { apiKey: 'k', appKey: 'a' },
    configuredAt: '2026-10-02T00:00:00.000Z',
  };
}

function build(now: () => number = Date.now) {
  const store = new InMemoryConfigStore();
  const listScoped = jest.spyOn(store, 'listScoped');
  const list = jest.spyOn(store, 'list');
  const get = jest.spyOn(store, 'get');
  const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter(), now);
  return { store, resolver, registry: new TenantPluginRegistry(resolver, store), listScoped, list, get };
}

/** An organization with its own AWS and Datadog, and a demo running in one room. */
async function withDemo(now?: () => number) {
  const built = build(now);
  await built.store.save(ORG, aws('default'));
  await built.store.save(ORG, datadog());
  await built.store.save(ORG, aws(DEMO_CONNECTION, DEMO_ROOM));
  return built;
}

const cacheKeys = (resolver: TenantCredentialResolver): string[] => [...(resolver as unknown as { cache: Map<string, unknown> }).cache.keys()];
const scopedCacheSize = (resolver: TenantCredentialResolver): number => (resolver as unknown as { scopedCache: Map<string, unknown> }).scopedCache.size;

describe('R1: a room-scoped connection is not an organization-level connection', () => {
  it('ConfigStore.list() leaves it out; listScoped() returns it for its incident only', async () => {
    const { store } = await withDemo();
    expect((await store.list(ORG)).map((c) => `${c.integrationId}/${c.connectionId}`).sort()).toEqual(['aws/default', 'datadog/default']);
    expect((await store.listScoped(ORG, DEMO_ROOM)).map((c) => c.connectionId)).toEqual([DEMO_CONNECTION]);
    expect(await store.listScoped(ORG, REAL_ROOM)).toEqual([]);
    expect(await store.listScoped(OTHER_ORG, DEMO_ROOM)).toEqual([]);
    // Never a secret value, scoped or not.
    expect(JSON.stringify(await store.listScoped(ORG, DEMO_ROOM))).not.toContain('secret-');
  });

  it('the capability set, the connection listing and the per-provider listing never see it', async () => {
    const { resolver, registry } = await withDemo();
    expect(await resolver.configuredSources(ORG)).toContain('cloudwatch');
    expect((await resolver.configuredConnections(ORG)).map((c) => c.connectionId)).not.toContain(DEMO_CONNECTION);
    expect((await resolver.connectionsFor(ORG, 'aws')).map((c) => c.connectionId)).toEqual(['default']);
    const listed = await registry.listFor(ORG);
    expect(new Set(listed.map((p) => p.connectionId))).toEqual(new Set(['default']));
    expect(listed.some((p) => p.roomScoped)).toBe(false);
  });

  it('an organization whose ONLY AWS connection is a demo sandbox has no AWS connection', async () => {
    const { store, resolver, registry } = build();
    await store.save(ORG, aws(DEMO_CONNECTION, DEMO_ROOM));
    expect(await resolver.configuredSources(ORG)).toEqual([]);
    expect(await registry.listFor(ORG)).toEqual([]);
    expect(await resolver.resolve(ORG, 'cloudwatch')).toMatchObject({ status: 'not-configured' });
    // A real room there is not handed the demo's sandbox either.
    expect(await resolver.resolve(ORG, 'cloudwatch', undefined, undefined, REAL_ROOM)).toMatchObject({ status: 'not-configured' });
  });

  it('a second, scoped AWS connection does not make the organization ambiguous', async () => {
    const { resolver } = await withDemo();
    expect(await resolver.resolve(ORG, 'cloudwatch')).toMatchObject({ status: 'ok', connectionId: 'default' });
  });
});

describe('R2: an unnamed read that carries an incident id', () => {
  it('in the demo room resolves to the room own scoped connection', async () => {
    const { resolver } = await withDemo();
    const resolved = await resolver.resolve(ORG, 'cloudwatch', undefined, undefined, DEMO_ROOM);
    expect(resolved).toMatchObject({ status: 'ok', integrationId: 'aws', connectionId: DEMO_CONNECTION });
  });

  it('in a REAL room of the same organization still resolves to the organization own connection', async () => {
    const { resolver } = await withDemo();
    const resolved = await resolver.resolve(ORG, 'cloudwatch', undefined, undefined, REAL_ROOM);
    expect(resolved).toMatchObject({ status: 'ok', connectionId: 'default' });
    // And through the same cache entry an incident-less read uses: the key is unchanged.
    expect(cacheKeys(resolver)).toEqual([`${ORG}|cloudwatch||`]);
    const again = await resolver.resolve(ORG, 'cloudwatch');
    expect(again).toBe(resolved);
  });

  it('every source served by the scoped connection resolves through it in the demo room', async () => {
    const { resolver } = await withDemo();
    for (const source of ['cloudwatch', 'guardduty', 'securityhub', 'wafv2']) {
      expect(await resolver.resolve(ORG, source, undefined, undefined, DEMO_ROOM)).toMatchObject({ status: 'ok', connectionId: DEMO_CONNECTION });
    }
  });

  it('the demo room reads its sandbox only: an integration it does not have is refused, not answered from the organization', async () => {
    const { resolver } = await withDemo();
    expect(await resolver.resolve(ORG, 'datadog')).toMatchObject({ status: 'ok', connectionId: 'default' });
    const refused = await resolver.resolve(ORG, 'datadog', undefined, undefined, DEMO_ROOM);
    expect(refused).toMatchObject({ status: 'not-configured' });
    expect((refused as { reason: string }).reason).toMatch(/demo sandbox/);
  });

  it('the demo room cannot read the organization real connection by naming it', async () => {
    const { resolver } = await withDemo();
    expect(await resolver.resolve(ORG, 'cloudwatch', 'default', undefined, DEMO_ROOM)).toMatchObject({ status: 'unknown-connection' });
    expect(await resolver.resolve(ORG, 'cloudwatch', DEMO_CONNECTION, undefined, DEMO_ROOM)).toMatchObject({ status: 'ok', connectionId: DEMO_CONNECTION });
  });

  it('another organization gets nothing from this one demo room', async () => {
    const { resolver } = await withDemo();
    expect(await resolver.resolve(OTHER_ORG, 'cloudwatch', undefined, undefined, DEMO_ROOM)).toMatchObject({ status: 'not-configured' });
    expect(await resolver.resolve(OTHER_ORG, 'cloudwatch', DEMO_CONNECTION)).toMatchObject({ status: 'unknown-connection' });
  });

  it('a connection created with a placeholder scope is not visible to any incident until it is re-pointed', async () => {
    const { store, resolver } = build();
    await store.save(ORG, aws('default'));
    await store.save(ORG, aws(DEMO_CONNECTION, RUN_ID));
    // The incident does not exist yet, so nothing has asked about it. The first read
    // after the re-point (inside the incident creation transaction) finds the row.
    await store.save(ORG, aws(DEMO_CONNECTION, DEMO_ROOM));
    expect(await store.listScoped(ORG, RUN_ID)).toEqual([]);
    expect(await resolver.resolve(ORG, 'cloudwatch', undefined, undefined, DEMO_ROOM)).toMatchObject({ status: 'ok', connectionId: DEMO_CONNECTION });
  });

  it('remembers the answer per incident for the cache TTL, including "none"', async () => {
    let t = 1_000_000;
    const { resolver, listScoped } = await withDemo(() => t);
    for (let i = 0; i < 5; i += 1) {
      await resolver.resolve(ORG, 'cloudwatch', undefined, undefined, DEMO_ROOM);
      await resolver.resolve(ORG, 'cloudwatch', undefined, undefined, REAL_ROOM);
    }
    expect(listScoped).toHaveBeenCalledTimes(2);
    t += CREDENTIAL_CACHE_TTL_MS + 1;
    await resolver.resolve(ORG, 'cloudwatch', undefined, undefined, REAL_ROOM);
    expect(listScoped).toHaveBeenCalledTimes(3);
  });

  it('a read with no incident never asks which connections are scoped', async () => {
    const { resolver, registry, listScoped } = await withDemo();
    await resolver.resolve(ORG, 'cloudwatch');
    await resolver.resolve(ORG, 'cloudwatch', 'default');
    await registry.listFor(ORG);
    await registry.pluginFor({ tenantId: ORG, actorId: 'a' }, 'cloudwatch');
    expect(listScoped).not.toHaveBeenCalled();
  });

  it('the incident lookup is bounded: the oldest answers are dropped, never an unbounded map', async () => {
    const { resolver } = await withDemo();
    for (let i = 0; i < SCOPED_CONNECTION_CACHE_MAX + 50; i += 1) {
      await resolver.scopedConnections(ORG, `incident-${i}`);
    }
    expect(scopedCacheSize(resolver)).toBe(SCOPED_CONNECTION_CACHE_MAX);
  });

  it('invalidation forgets which incidents of that organization have a scoped connection', async () => {
    const { store, resolver, listScoped } = await withDemo();
    expect(await resolver.resolve(ORG, 'cloudwatch', undefined, undefined, DEMO_ROOM)).toMatchObject({ connectionId: DEMO_CONNECTION });
    // The demo ends: the connection is removed and the store invalidates.
    await store.remove(ORG, 'aws', DEMO_CONNECTION);
    resolver.invalidate(ORG, 'aws');
    expect(scopedCacheSize(resolver)).toBe(0);
    await resolver.scopedConnections(ORG, DEMO_ROOM);
    expect(listScoped).toHaveBeenCalledTimes(2);
    // The removed connection is refused by name from then on, never repointed.
    expect(await resolver.resolve(ORG, 'cloudwatch', DEMO_CONNECTION)).toMatchObject({ status: 'unknown-connection' });
  });
});

describe('R3: a named connection id resolves a scoped connection too', () => {
  it('with no incident at all, which is how the widget wall renders', async () => {
    const { resolver } = await withDemo();
    expect(await resolver.resolve(ORG, 'cloudwatch', DEMO_CONNECTION)).toMatchObject({ status: 'ok', connectionId: DEMO_CONNECTION });
  });

  it('a named id that names nothing is still an error, never a fallback', async () => {
    const { resolver } = await withDemo();
    expect(await resolver.resolve(ORG, 'cloudwatch', 'no-such')).toMatchObject({ status: 'unknown-connection' });
  });

  it('with no scoped rows anywhere, a named read makes the same store calls as before plus nothing that finds a row', async () => {
    const { store, resolver, list, get, listScoped } = build();
    await store.save(ORG, aws('default'));
    list.mockClear();
    get.mockClear();
    expect(await resolver.resolve(ORG, 'cloudwatch', 'default')).toMatchObject({ status: 'ok', connectionId: 'default' });
    expect(list).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(1);
    expect(listScoped).not.toHaveBeenCalled();
  });

  it('an unscoped row is never accepted through the scoped path', async () => {
    // A store whose list() is stale (does not show a row get() returns): the row is
    // not scoped, so the named read keeps its refusal rather than widening.
    const { store, resolver, list } = build();
    await store.save(ORG, aws('default'));
    list.mockResolvedValueOnce([]);
    expect(await resolver.resolve(ORG, 'cloudwatch', 'default')).toMatchObject({ status: 'unknown-connection' });
  });
});

describe('the capability listing for a room', () => {
  it('a demo room is listed its sandbox connection only, marked roomScoped', async () => {
    const { registry } = await withDemo();
    const listed = await registry.listFor(ORG, DEMO_ROOM);
    expect(listed.length).toBeGreaterThan(0);
    expect(new Set(listed.map((p) => p.connectionId))).toEqual(new Set([DEMO_CONNECTION]));
    expect(listed.every((p) => p.roomScoped === true)).toBe(true);
    expect(listed.map((p) => p.source)).toContain('cloudwatch');
    expect(listed.map((p) => p.source)).not.toContain('datadog');
    expect(listed.find((p) => p.source === 'cloudwatch')?.label).toBe('Demo sandbox');
  });

  it('a real room is listed exactly what the organization is listed', async () => {
    const { registry } = await withDemo();
    expect(await registry.listFor(ORG, REAL_ROOM)).toEqual(await registry.listFor(ORG));
  });

  it('pluginFor and invoke resolve through the room when the context carries the incident', async () => {
    const { registry, resolver } = await withDemo();
    const resolve = jest.spyOn(resolver, 'resolve');
    expect(await registry.pluginFor({ tenantId: ORG, actorId: 'a', incidentId: DEMO_ROOM }, 'cloudwatch')).toHaveProperty('plugin');
    expect(resolve).toHaveBeenLastCalledWith(ORG, 'cloudwatch', undefined, undefined, DEMO_ROOM);
    await expect(resolve.mock.results[0].value).resolves.toMatchObject({ connectionId: DEMO_CONNECTION });

    // Without an incident the resolver is called with exactly the arguments it always was.
    await registry.pluginFor({ tenantId: ORG, actorId: 'a' }, 'cloudwatch');
    expect(resolve).toHaveBeenLastCalledWith(ORG, 'cloudwatch', undefined, undefined);

    const refused = await registry.invoke('datadog', 'queryMetrics', {}, { tenantId: ORG, actorId: 'a', incidentId: DEMO_ROOM });
    expect(refused).toMatchObject({ partial: true });
    expect(refused.error).toContain('not-configured');
  });
});

describe('the widget mapper pins a room-scoped connection', () => {
  const spec = (connection?: string): AgentWidgetSpec => ({
    widgetId: 'w-5xx',
    type: 'chart',
    title: '5xx by region',
    request: {
      query: { source: 'cloudwatch', operation: 'getMetricData', resource: 'cloudwatch/query', ...(connection ? { connection } : {}) },
      transform: 'passthrough',
    },
  });
  const ops = [{ operation: 'getMetricData' }];

  it('when the run has exactly one room-scoped connection for the source and the agent named none', () => {
    const mapped = mapWidgetRequest(spec(), ORG, { capabilities: [{ source: 'cloudwatch', connectionId: DEMO_CONNECTION, roomScoped: true, operations: ops }] });
    expect(mapped).toMatchObject({ ok: true, scope: { connectionId: DEMO_CONNECTION } });
  });

  it('never for an organization-level connection, however many there are', () => {
    const one = mapWidgetRequest(spec(), ORG, { capabilities: [{ source: 'cloudwatch', connectionId: 'default', operations: ops }] });
    expect(one.ok && one.scope.connectionId).toBeUndefined();
    const none = mapWidgetRequest(spec(), ORG, { capabilities: [{ source: 'cloudwatch', operations: ops }] });
    expect(none.ok && none.scope.connectionId).toBeUndefined();
    expect(mapWidgetRequest(spec(), ORG).ok).toBe(true);
  });

  it('a connection the agent named that is not the room own is rejected: the organization account never lands on a demo wall', () => {
    const roomScope = { capabilities: [{ source: 'cloudwatch', connectionId: DEMO_CONNECTION, roomScoped: true, operations: ops }] };
    const named = mapWidgetRequest(spec('default'), ORG, roomScope);
    expect(named).toMatchObject({ ok: false, stage: 'scope' });
    expect((named as { error: string }).error).toMatch(/not this demo room's sandbox connection/);
    // Naming the room's own connection is fine.
    expect(mapWidgetRequest(spec(DEMO_CONNECTION), ORG, roomScope)).toMatchObject({ ok: true, scope: { connectionId: DEMO_CONNECTION, connectionEvidence: 'named by the agent' } });
  });

  it('in a real room a connection the agent named still wins, and a room-scoped connection of another source is not used', () => {
    const named = mapWidgetRequest(spec('chosen'), ORG, { capabilities: [{ source: 'cloudwatch', connectionId: 'default', operations: ops }] });
    expect(named).toMatchObject({ ok: true, scope: { connectionId: 'chosen', connectionEvidence: 'named by the agent' } });
    const other = mapWidgetRequest(spec(), ORG, {
      capabilities: [
        { source: 'cloudwatch', connectionId: 'default', operations: ops },
        { source: 'guardduty', connectionId: DEMO_CONNECTION, roomScoped: true, operations: ops },
      ],
    });
    expect(other.ok && other.scope.connectionId).toBeUndefined();
  });

  it('two room-scoped connections for one source and none named is rejected, never left unpinned', () => {
    const roomScope = {
      capabilities: [
        { source: 'cloudwatch', connectionId: 'demo-a', roomScoped: true, operations: ops },
        { source: 'cloudwatch', connectionId: 'demo-b', roomScoped: true, operations: ops },
      ],
    };
    expect(mapWidgetRequest(spec(), ORG, roomScope)).toMatchObject({ ok: false, stage: 'scope' });
    expect(mapWidgetRequest(spec('demo-b'), ORG, roomScope)).toMatchObject({ ok: true, scope: { connectionId: 'demo-b' } });
  });

  it('after the demo has ended the room has no capabilities, so no widget can be built there at all', async () => {
    const { store, registry } = await withDemo();
    await store.save(ORG, tombstone());
    const capabilities = (await registry.listFor(ORG, DEMO_ROOM)).map((p) => ({ source: p.source, connectionId: p.connectionId, roomScoped: p.roomScoped, operations: p.operations }));
    expect(capabilities).toEqual([]);
    expect(mapWidgetRequest(spec(), ORG, { capabilities })).toMatchObject({ ok: false, stage: 'scope' });
    expect(mapWidgetRequest(spec('default'), ORG, { capabilities })).toMatchObject({ ok: false, stage: 'scope' });
  });
});

describe('after End: the connection is a tombstone and the room stays sandbox-only', () => {
  /** The organization, with its demo ended: the scoped row is kept, with no secret and not configured. */
  async function ended(now?: () => number) {
    const built = await withDemo(now);
    await built.store.save(ORG, tombstone());
    built.resolver.clearCache();
    return built;
  }

  it('an unnamed read from the ended room fails closed, and never reaches the organization own connection', async () => {
    const { resolver, registry } = await ended();
    const refused = await resolver.resolve(ORG, 'cloudwatch', undefined, undefined, DEMO_ROOM);
    expect(refused).toMatchObject({ status: 'not-configured' });
    expect((refused as { reason: string }).reason).toBe(DEMO_ENDED_REASON);
    expect(DEMO_ENDED_REASON).toMatch(/this demo has ended/);
    // Every source, not only the sandbox's: the organization's Datadog too.
    expect(await resolver.resolve(ORG, 'datadog', undefined, undefined, DEMO_ROOM)).toMatchObject({ status: 'not-configured', reason: DEMO_ENDED_REASON });
    // And through the registry, in the envelope every reader already handles.
    const result = await registry.invoke('cloudwatch', 'describeLogGroups', {}, { tenantId: ORG, actorId: 'beacon', incidentId: DEMO_ROOM });
    expect(result).toMatchObject({ partial: true, error: DEMO_ENDED_REASON });
    expect(await registry.pluginFor({ tenantId: ORG, actorId: 'beacon', incidentId: DEMO_ROOM }, 'cloudwatch')).toEqual({ reason: DEMO_ENDED_REASON });
  });

  it('a read from the ended room that NAMES the organization connection is refused too', async () => {
    const { resolver, registry } = await ended();
    expect(await resolver.resolve(ORG, 'cloudwatch', 'default', undefined, DEMO_ROOM)).toMatchObject({ status: 'not-configured', reason: DEMO_ENDED_REASON });
    const result = await registry.invoke('cloudwatch', 'describeLogGroups', {}, { tenantId: ORG, actorId: 'agent', connectionId: 'default', incidentId: DEMO_ROOM });
    expect(result).toMatchObject({ partial: true, error: DEMO_ENDED_REASON });
  });

  it('a widget rendering after End (its connection id, no incident) is refused, never repointed', async () => {
    const { resolver, registry } = await ended();
    expect(await resolver.resolve(ORG, 'cloudwatch', DEMO_CONNECTION)).toMatchObject({ status: 'unknown-connection' });
    const result = await registry.invoke('cloudwatch', 'getMetricData', {}, { tenantId: ORG, actorId: 'viewer', connectionId: DEMO_CONNECTION });
    expect(result.partial).toBe(true);
    expect(result.error).toContain('unknown-connection');
    expect(result.raw).toBeUndefined();
  });

  it('the ended room is listed nothing, and offered nothing', async () => {
    const { resolver, registry } = await ended();
    expect(await registry.listFor(ORG, DEMO_ROOM)).toEqual([]);
    expect(await resolver.configuredConnections(ORG, DEMO_ROOM)).toEqual([]);
  });

  it('the tombstone is invisible to every organization-level listing, and a real room is untouched', async () => {
    const { store, resolver, registry } = await ended();
    expect((await store.list(ORG)).map((c) => `${c.integrationId}/${c.connectionId}`).sort()).toEqual(['aws/default', 'datadog/default']);
    expect((await resolver.connectionsFor(ORG, 'aws')).map((c) => c.connectionId)).toEqual(['default']);
    expect((await resolver.configuredConnections(ORG)).map((c) => c.connectionId)).not.toContain(DEMO_CONNECTION);
    expect(new Set((await registry.listFor(ORG)).map((p) => p.connectionId))).toEqual(new Set(['default']));
    expect(await resolver.resolve(ORG, 'cloudwatch')).toMatchObject({ status: 'ok', connectionId: 'default' });
    expect(await resolver.resolve(ORG, 'cloudwatch', undefined, undefined, REAL_ROOM)).toMatchObject({ status: 'ok', connectionId: 'default' });
    // The tombstone holds no secret.
    expect((await store.get(ORG, 'aws', DEMO_CONNECTION))?.secrets).toEqual({});
  });

  it('Beacon still investigating when a member clicks End: the first read after the cache expires is refused, not answered from the organization', async () => {
    let t = 1_000_000;
    const { store, resolver } = await withDemo(() => t);
    // Mid-investigation, the room reads its sandbox.
    expect(await resolver.resolve(ORG, 'cloudwatch', undefined, undefined, DEMO_ROOM)).toMatchObject({ status: 'ok', connectionId: DEMO_CONNECTION });
    // End, in ANOTHER process: this one is not told, so it keeps its cache.
    await store.save(ORG, tombstone());
    expect(await resolver.resolve(ORG, 'cloudwatch', undefined, undefined, DEMO_ROOM)).toMatchObject({ status: 'ok', connectionId: DEMO_CONNECTION });
    // A minute later the cache has expired. The room still has a scoped row.
    t += CREDENTIAL_CACHE_TTL_MS + 1;
    expect(await resolver.resolve(ORG, 'cloudwatch', undefined, undefined, DEMO_ROOM)).toMatchObject({ status: 'not-configured', reason: DEMO_ENDED_REASON });
  });
});
