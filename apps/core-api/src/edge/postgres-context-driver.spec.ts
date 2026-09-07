// postgres-context-driver.spec.ts — feature 117. Fast, Jest-mocked-Redis unit
// coverage for the presence half (fail-as-miss, corrupt-entry-skip, write
// shape) — this is the SAME coverage room-state.port.spec.ts used to carry
// before this feature re-homed the Redis mechanics here (research.md R4).
// The append half (idempotency/advisory-lock/retry) needs a REAL Postgres —
// covered by postgres-context-driver.conformance.spec.ts (Testcontainers).
import { PostgresContextDriver } from './postgres-context-driver';

// Since pluggable-core T045 the driver takes the shared REDIS_CLIENT as a
// constructor argument, so the mock is handed in directly.
const mockRedisInstance = {
  hset: jest.fn(),
  hgetall: jest.fn(),
  expire: jest.fn(),
};

function makeDriver(client: unknown = mockRedisInstance): PostgresContextDriver {
  const prisma = {} as never;
  const incidents = {} as never;
  const realtime = { publishIncidentEvent: jest.fn() } as never;
  return new PostgresContextDriver(client as never, prisma, incidents, realtime);
}

const SCOPE = { tenantId: 'tenant-1', incidentId: 'inc-1' };

describe('PostgresContextDriver.listPresence — fail-as-miss (research.md D2, re-homed by 117)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('a Redis read error resolves to [], never throws', async () => {
    mockRedisInstance.hgetall.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const driver = makeDriver();
    await expect(driver.listPresence(SCOPE)).resolves.toEqual([]);
  });

  it('with no Redis client (KV_STORE=memory) a read resolves to [] rather than throwing', async () => {
    await expect(makeDriver(null).listPresence(SCOPE)).resolves.toEqual([]);
  });

  it('a corrupt entry is skipped, not fatal to the rest of the read', async () => {
    mockRedisInstance.hgetall.mockResolvedValueOnce({
      'a::1': 'not-json',
      'b::1': JSON.stringify({
        record: { humanActorId: 'b', agentInstanceId: '1', displayName: 'Dana', kind: 'member', lastActiveMs: Date.now() },
        expiresAtMs: Date.now() + 60_000,
      }),
    });
    const driver = makeDriver();
    const result = await driver.listPresence(SCOPE);
    expect(result).toHaveLength(1);
    expect(result[0].humanActorId).toBe('b');
  });

  it('an entry past its own expiresAtMs is filtered out (real per-record TTL, not just a coarse hash-level expiry)', async () => {
    mockRedisInstance.hgetall.mockResolvedValueOnce({
      'fresh::1': JSON.stringify({
        record: { humanActorId: 'fresh', agentInstanceId: '1', displayName: 'Fresh', kind: 'agent', lastActiveMs: Date.now() },
        expiresAtMs: Date.now() + 60_000,
      }),
      'stale::1': JSON.stringify({
        record: { humanActorId: 'stale', agentInstanceId: '1', displayName: 'Stale', kind: 'agent', lastActiveMs: Date.now() - 120_000 },
        expiresAtMs: Date.now() - 1_000, // already past its own deadline
      }),
    });
    const driver = makeDriver();
    const result = await driver.listPresence(SCOPE);
    expect(result.map((r) => r.humanActorId)).toEqual(['fresh']);
  });
});

describe('PostgresContextDriver.setPresence — best-effort write, never throws (contracts/cxi-driver-interface.md)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('never throws even when Redis is unreachable', async () => {
    mockRedisInstance.hset.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const driver = makeDriver();
    const record = { humanActorId: 'h1', agentInstanceId: 'a1', displayName: 'jhonny', kind: 'agent' as const, lastActiveMs: Date.now() };
    await expect(driver.setPresence(SCOPE, record, 60_000)).resolves.toBeUndefined();
  });

  it('writes the tenant+incident-scoped key and humanActorId::agentInstanceId field', async () => {
    mockRedisInstance.hset.mockResolvedValueOnce(1);
    mockRedisInstance.expire.mockResolvedValueOnce(1);
    const driver = makeDriver();
    const record = { humanActorId: 'h1', agentInstanceId: 'a1', displayName: 'jhonny', kind: 'agent' as const, lastActiveMs: Date.now() };
    await driver.setPresence(SCOPE, record, 60_000);
    expect(mockRedisInstance.hset).toHaveBeenCalledWith('presence:tenant-1:inc-1', 'h1::a1', expect.any(String));
  });
});

describe('PostgresContextDriver.capabilities()', () => {
  it('declares nativeTenantIsolation: true, honestly (backed by real RLS)', () => {
    expect(makeDriver().capabilities()).toEqual({ logConditionalAppend: true, presence: true, nativeTenantIsolation: true });
  });
});
