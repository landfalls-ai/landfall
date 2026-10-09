// plans-seed.service.spec.ts: the starter plan has no member limit, on a fresh
// database AND on one whose starter row was seeded with the old cap of 3
// (operator decision 2026-10-06, plan language D4). The seed runs at every
// boot, so the `update` arm is what makes an existing environment converge;
// an empty `update` (the old shape) would leave the cap in place forever.
//
// A small in-memory `plan` table stands in for Prisma, implementing exactly
// the `upsert` semantics the seed relies on: `create` when no row has the key,
// otherwise merge `update` into the existing row.
import type { PrismaService } from '@landfall/persistence';
import { resolveEntitlements, seatLimitReached } from '@landfall/entitlements';

import { PlansSeedService, STARTER_SEAT_LIMIT } from './plans-seed.service';

type PlanRow = {
  key: string;
  isDefaultStarter?: boolean;
  seatLimit: number | null;
  featureFlags: unknown;
};

function fakePrisma(initial: PlanRow[]): { prisma: PrismaService; rows: Map<string, PlanRow> } {
  const rows = new Map(initial.map((row) => [row.key, { ...row }]));
  const plan = {
    upsert: jest.fn(
      async (args: { where: { key: string }; update: Partial<PlanRow>; create: PlanRow }) => {
        const existing = rows.get(args.where.key);
        const next = existing ? { ...existing, ...args.update } : { ...args.create };
        rows.set(args.where.key, next);
        return next;
      },
    ),
  };
  return { prisma: { plan } as unknown as PrismaService, rows };
}

describe('PlansSeedService: the starter plan has no member limit', () => {
  it('declares the starter limit as null, which never reaches the cap', () => {
    expect(STARTER_SEAT_LIMIT).toBeNull();
    const entitlements = resolveEntitlements({ seatLimit: STARTER_SEAT_LIMIT, featureFlags: {} });
    expect(seatLimitReached(entitlements, 10_000)).toBe(false);
  });

  it('creates the starter plan with no limit on a fresh database', async () => {
    const { prisma, rows } = fakePrisma([]);
    await new PlansSeedService(prisma).onModuleInit();
    expect(rows.get('starter')).toMatchObject({ key: 'starter', isDefaultStarter: true, seatLimit: null });
  });

  it('converges an existing starter row seeded with the old cap of 3 to no limit', async () => {
    const { prisma, rows } = fakePrisma([
      { key: 'starter', isDefaultStarter: true, seatLimit: 3, featureFlags: {} },
    ]);
    await new PlansSeedService(prisma).onModuleInit();
    const starter = rows.get('starter');
    expect(starter?.seatLimit).toBeNull();
    // Nothing else on the row is rewritten by the convergence.
    expect(starter?.isDefaultStarter).toBe(true);
    expect(starter?.featureFlags).toEqual({});
  });

  it('writes the null limit on update, not only on create', async () => {
    const { prisma } = fakePrisma([]);
    await new PlansSeedService(prisma).onModuleInit();
    const upsert = (prisma.plan.upsert as unknown as jest.Mock).mock.calls.find(
      ([args]) => args.where.key === 'starter',
    )?.[0];
    expect(upsert.update).toEqual({ seatLimit: null });
    expect(upsert.create.seatLimit).toBeNull();
  });

  it('leaves the team plan as it was: 25 seats, sso and scim', async () => {
    const { prisma, rows } = fakePrisma([]);
    await new PlansSeedService(prisma).onModuleInit();
    expect(rows.get('team')).toMatchObject({ seatLimit: 25, featureFlags: { sso: true, scim: true } });
  });

  it('is idempotent across boots', async () => {
    const { prisma, rows } = fakePrisma([
      { key: 'starter', isDefaultStarter: true, seatLimit: 3, featureFlags: {} },
    ]);
    const seed = new PlansSeedService(prisma);
    await seed.onModuleInit();
    await seed.onModuleInit();
    expect(rows.get('starter')?.seatLimit).toBeNull();
    expect(rows.size).toBe(2);
  });
});
