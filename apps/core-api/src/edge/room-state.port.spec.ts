// room-state.port.spec.ts — feature 116, Foundational (T005). Presence is
// best-effort: a Redis failure is a MISS, never a throw (research.md D2), and
// staleness is decided on read against DEFAULT_STALE_MS (research.md D3).
import { RoomStateService } from './room-state.port';
import type { ActorRef } from '@landfall/edge-consolidation';

const mockRedisInstance = {
  hset: jest.fn(),
  hgetall: jest.fn(),
  expire: jest.fn(),
  quit: jest.fn(),
  on: jest.fn(),
};

jest.mock('ioredis', () => ({
  Redis: jest.fn().mockImplementation(() => mockRedisInstance),
}));

function makeService(): RoomStateService {
  const config = { redisUrl: 'redis://localhost:6379', vetting: { threshold: 0.6, minVoters: 2 } } as never;
  const incidents = {} as never;
  const gate = {} as never;
  const edge = {} as never;
  return new RoomStateService(config, incidents, gate, edge);
}

describe('RoomStateService.listPresence — fail-as-miss (research.md D2)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('a Redis read error resolves to [], never throws', async () => {
    mockRedisInstance.hgetall.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const svc = makeService();
    await expect(svc.listPresence('tenant-1', 'inc-1', Date.now())).resolves.toEqual([]);
  });

  it('a corrupt entry is skipped, not fatal to the rest of the read', async () => {
    mockRedisInstance.hgetall.mockResolvedValueOnce({
      'a::1': 'not-json',
      'b::1': JSON.stringify({ humanActorId: 'b', agentInstanceId: '1', displayName: 'Dana', kind: 'member', lastActiveMs: Date.now() }),
    });
    const svc = makeService();
    const result = await svc.listPresence('tenant-1', 'inc-1', Date.now());
    expect(result).toHaveLength(1);
    expect(result[0].humanActorId).toBe('b');
  });

  it('an entry within DEFAULT_STALE_MS is active; one past it is not (research.md D3)', async () => {
    const now = Date.now();
    mockRedisInstance.hgetall.mockResolvedValueOnce({
      fresh: JSON.stringify({ humanActorId: 'fresh', agentInstanceId: '1', displayName: 'Fresh', kind: 'agent', lastActiveMs: now - 1_000 }),
      stale: JSON.stringify({ humanActorId: 'stale', agentInstanceId: '1', displayName: 'Stale', kind: 'agent', lastActiveMs: now - 60_000 }),
    });
    const svc = makeService();
    const result = await svc.listPresence('tenant-1', 'inc-1', now);
    expect(result.find((p) => p.humanActorId === 'fresh')?.active).toBe(true);
    expect(result.find((p) => p.humanActorId === 'stale')?.active).toBe(false);
  });
});

describe('RoomStateService.setPresence — best-effort write', () => {
  beforeEach(() => jest.clearAllMocks());

  it('writes the compound-key field and never throws even when Redis is unreachable', async () => {
    mockRedisInstance.hset.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const svc = makeService();
    const actor: ActorRef = { humanActorId: 'h1', agentInstanceId: 'a1', displayName: 'jhonny', kind: 'agent' };
    await expect(svc.setPresence('tenant-1', 'inc-1', actor, Date.now(), 'investigating')).resolves.toBeUndefined();
  });

  it('a successful write uses the tenant+incident-scoped key and humanActorId::agentInstanceId field', async () => {
    mockRedisInstance.hset.mockResolvedValueOnce(1);
    mockRedisInstance.expire.mockResolvedValueOnce(1);
    const svc = makeService();
    const actor: ActorRef = { humanActorId: 'h1', agentInstanceId: 'a1', displayName: 'jhonny', kind: 'agent' };
    await svc.setPresence('tenant-1', 'inc-1', actor, Date.now(), 'investigating');
    expect(mockRedisInstance.hset).toHaveBeenCalledWith('presence:tenant-1:inc-1', 'h1::a1', expect.any(String));
  });
});
