// heartbeat-sweep.job.spec.ts — specs/067-heartbeat-sweep (epic #199, story #226). Per-tenant
// orchestration: a silent heartbeat triggers exactly one ingestHeartbeatSilence('trigger', ...)
// call; a healthy heartbeat triggers none at all (research.md R3); a pass that throws partway
// through does not write the lastSweepAt KV stamp (FR-010).
const TENANT = 'tenant-1';
const SLUG = 'acme';

jest.mock('@landfall/persistence', () => {
  const actual = jest.requireActual('@landfall/persistence');
  return {
    ...actual,
    PrismaService: class {},
    withTenant: jest.fn(async (_p: unknown, tenantId: string, fn: (tx: unknown) => unknown) => fn((global as unknown as { __tx: unknown }).__tx)),
  };
});

import { HeartbeatSweepJob } from './heartbeat-sweep.job';

function makeJob(opts: {
  tenantIds: string[];
  heartbeats: Array<{ id: string; name: string; expectedIntervalSeconds: number; graceSeconds: number; lastSeenAt: Date | null; createdAt: Date }>;
  orgSlug?: string | null;
  throwOnTenant?: boolean;
}) {
  const ingestHeartbeatSilence = jest.fn().mockResolvedValue({ outcome: 'opened' });
  const kvSet = jest.fn().mockResolvedValue(undefined);

  (global as unknown as { __tx: unknown }).__tx = {
    organization: { findUnique: async () => (opts.orgSlug === null ? null : { slug: opts.orgSlug ?? SLUG }) },
    heartbeat: {
      findMany: async () => {
        if (opts.throwOnTenant) throw new Error('db exploded');
        return opts.heartbeats;
      },
    },
  };

  const prisma = { $queryRaw: async () => opts.tenantIds.map((tenant_id) => ({ tenant_id })) };
  const triggers = { ingestHeartbeatSilence };
  const kv = { set: kvSet, get: async () => null };

  const job = new HeartbeatSweepJob(prisma as never, triggers as never, kv as never);
  return { job, ingestHeartbeatSilence, kvSet };
}

describe('HeartbeatSweepJob', () => {
  const now = new Date('2026-09-11T12:00:00.000Z');

  it('a silent heartbeat triggers exactly one ingestHeartbeatSilence("trigger", ...) call', async () => {
    const { job, ingestHeartbeatSilence, kvSet } = makeJob({
      tenantIds: [TENANT],
      heartbeats: [
        { id: 'hb-1', name: 'nightly-backup', expectedIntervalSeconds: 60, graceSeconds: 0, lastSeenAt: null, createdAt: new Date('2026-09-11T00:00:00.000Z') },
      ],
    });
    jest.useFakeTimers().setSystemTime(now);
    try {
      await job.run();
    } finally {
      jest.useRealTimers();
    }
    expect(ingestHeartbeatSilence).toHaveBeenCalledTimes(1);
    const [normalized, org] = ingestHeartbeatSilence.mock.calls[0];
    expect(normalized.kind).toBe('trigger');
    expect(org).toEqual({ id: TENANT, slug: SLUG });
    expect(kvSet).toHaveBeenCalledTimes(1); // full success -> stamp written
  });

  it('a healthy (non-silent) heartbeat triggers NO call at all (research.md R3)', async () => {
    const { job, ingestHeartbeatSilence } = makeJob({
      tenantIds: [TENANT],
      heartbeats: [
        { id: 'hb-1', name: 'nightly-backup', expectedIntervalSeconds: 3600, graceSeconds: 300, lastSeenAt: new Date('2026-09-11T11:59:00.000Z'), createdAt: new Date('2026-09-01T00:00:00.000Z') },
      ],
    });
    // Unrelated pre-existing bug, fixed in passing: this test never faked
    // the clock (unlike its sibling above), so "not yet silent" depended on
    // the REAL wall clock staying inside lastSeenAt + interval + grace
    // (2026-09-11T13:04:00Z) — true only for a couple of hours after this
    // fixture was written, then flaky-failing for good every day after.
    jest.useFakeTimers().setSystemTime(now);
    try {
      await job.run();
    } finally {
      jest.useRealTimers();
    }
    expect(ingestHeartbeatSilence).not.toHaveBeenCalled();
  });

  it('a pass that throws partway through does NOT write the lastSweepAt KV stamp (FR-010)', async () => {
    const { job, kvSet } = makeJob({ tenantIds: [TENANT], heartbeats: [], throwOnTenant: true });
    await expect(job.run()).rejects.toThrow('db exploded');
    expect(kvSet).not.toHaveBeenCalled();
  });

  it('tenant discovery unavailable (db push schema) is tolerated — returns early, no throw', async () => {
    const prisma = { $queryRaw: async () => { throw new Error('function does not exist'); } };
    const job = new HeartbeatSweepJob(prisma as never, { ingestHeartbeatSilence: jest.fn() } as never, { set: jest.fn(), get: jest.fn() } as never);
    await expect(job.run()).resolves.toBeUndefined();
  });

  it('a tenant with no org row is skipped rather than throwing (should not normally happen)', async () => {
    const { job, ingestHeartbeatSilence } = makeJob({ tenantIds: [TENANT], heartbeats: [{ id: 'hb-1', name: 'x', expectedIntervalSeconds: 1, graceSeconds: 0, lastSeenAt: null, createdAt: new Date(0) }], orgSlug: null });
    await job.run();
    expect(ingestHeartbeatSilence).not.toHaveBeenCalled();
  });
});
