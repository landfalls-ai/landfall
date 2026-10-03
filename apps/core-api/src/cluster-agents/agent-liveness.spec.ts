// agent-liveness.spec.ts: specs/20261003-020000-k8s-cluster-agent (S5). The six states as
// derived from the persisted row and the hot record, the 90 s threshold, and the persist
// rule (a state change, or every 5 minutes; never on every heartbeat).
import { InMemoryKeyValueStore } from '@landfall/kv';
import type { PrismaService } from '@landfall/persistence';
import { AgentLivenessStore, deriveAgentState, persistDue, type LivenessRecord } from './agent-liveness';
import { FakeTable, fakePrisma } from './test-fixtures/fakes';

const NOW = Date.parse('2026-10-03T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms);
const TENANT = '11111111-1111-4111-8111-111111111111';

describe('deriveAgentState', () => {
  const rec = (over: Partial<LivenessRecord>): LivenessRecord => ({ state: 'connected', lastSeenAt: ago(10_000).toISOString(), ...over });

  it('never, connected, degraded, unreachable, uninstalled, revoked', () => {
    expect(deriveAgentState({ agentState: null, lastSeenAt: null }, undefined, NOW).state).toBe('never');
    expect(deriveAgentState({ agentState: 'connected', lastSeenAt: ago(400_000) }, rec({}), NOW).state).toBe('connected');
    expect(deriveAgentState({ agentState: 'connected', lastSeenAt: ago(400_000) }, rec({ state: 'degraded', reason: 'api 403' }), NOW)).toMatchObject({
      state: 'degraded',
      reason: 'api 403',
    });
    expect(deriveAgentState({ agentState: 'connected', lastSeenAt: ago(91_000) }, undefined, NOW).state).toBe('unreachable');
    expect(deriveAgentState({ agentState: 'connected', lastSeenAt: ago(400_000) }, rec({ lastSeenAt: ago(91_000).toISOString() }), NOW).state).toBe('unreachable');
    expect(deriveAgentState({ agentState: 'uninstalled', lastSeenAt: ago(5_000) }, undefined, NOW).state).toBe('uninstalled');
    expect(deriveAgentState({ agentState: 'revoked', lastSeenAt: ago(5_000) }, rec({}), NOW).state).toBe('revoked');
    // A token minted after a revoke: what was heard belonged to the old token.
    expect(deriveAgentState({ agentState: 'never', lastSeenAt: ago(5_000) }, undefined, NOW).state).toBe('never');
  });

  it('persists on a change or every 5 minutes', () => {
    expect(persistDue(undefined, 'connected', NOW)).toBe(true);
    const r = rec({ persistedAt: ago(60_000).toISOString(), persistedState: 'connected' });
    expect(persistDue(r, 'connected', NOW)).toBe(false);
    expect(persistDue(r, 'degraded', NOW)).toBe(true);
    expect(persistDue({ ...r, persistedAt: ago(300_000).toISOString() }, 'connected', NOW)).toBe(true);
  });
});

describe('AgentLivenessStore', () => {
  function build() {
    const configs = new FakeTable();
    configs.rows.push({ tenantId: TENANT, integrationId: 'kubernetes', connectionId: 'prod-eu', agentState: null, lastSeenAt: null, agentMeta: null });
    const prisma = fakePrisma({ integrationConfig: configs }) as PrismaService;
    const kv = new InMemoryKeyValueStore({ nodeEnv: 'test' });
    return { store: new AgentLivenessStore(prisma, kv), configs };
  }

  it('writes Postgres on register and on a state change, not on every heartbeat', async () => {
    const { store, configs } = build();
    const writes = jest.spyOn(configs, 'updateMany');
    await store.registered(TENANT, 'kubernetes', 'prod-eu', { agent: { version: '0.1.0' } }, new Date(NOW));
    expect(configs.rows[0]).toMatchObject({ agentState: 'connected' });
    expect(writes).toHaveBeenCalledTimes(1);
    await store.heartbeat(TENANT, 'kubernetes', 'prod-eu', { status: 'ok' }, 3, new Date(NOW + 30_000));
    await store.heartbeat(TENANT, 'kubernetes', 'prod-eu', { status: 'ok' }, 3, new Date(NOW + 60_000));
    expect(writes).toHaveBeenCalledTimes(1);
    await store.heartbeat(TENANT, 'kubernetes', 'prod-eu', { status: 'degraded', reason: 'buffer full' }, 3, new Date(NOW + 90_000));
    expect(writes).toHaveBeenCalledTimes(2);
    expect(configs.rows[0]).toMatchObject({ agentState: 'degraded', agentMeta: { agent: { version: '0.1.0' }, kubernetes: { nodeCount: 3 } } });
    const view = await store.view(TENANT, 'kubernetes', 'prod-eu', NOW + 95_000);
    expect(view).toMatchObject({ state: 'degraded', reason: 'buffer full' });
  });

  it('moves a silent agent to unreachable exactly once', async () => {
    const { store } = build();
    await store.registered(TENANT, 'kubernetes', 'prod-eu', {}, new Date(NOW));
    expect((await store.view(TENANT, 'kubernetes', 'prod-eu', NOW + 91_000))?.state).toBe('unreachable');
    expect(await store.markUnreachable(TENANT, 'kubernetes', 'prod-eu')).toBe(true);
    expect(await store.markUnreachable(TENANT, 'kubernetes', 'prod-eu')).toBe(false);
  });

  it('deregister shows uninstalled; revoke shows revoked and a fresh token resets to never', async () => {
    const { store } = build();
    await store.registered(TENANT, 'kubernetes', 'prod-eu', {}, new Date(NOW));
    await store.deregistered(TENANT, 'kubernetes', 'prod-eu', new Date(NOW + 1000));
    expect((await store.view(TENANT, 'kubernetes', 'prod-eu', NOW + 2000))?.state).toBe('uninstalled');
    await store.revoked(TENANT, 'kubernetes', 'prod-eu');
    expect((await store.view(TENANT, 'kubernetes', 'prod-eu', NOW + 3000))?.state).toBe('revoked');
    await store.reset(TENANT, 'kubernetes', 'prod-eu');
    expect((await store.view(TENANT, 'kubernetes', 'prod-eu', NOW + 4000))?.state).toBe('never');
  });
});
