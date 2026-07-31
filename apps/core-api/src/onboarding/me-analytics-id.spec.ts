// me-analytics-id.spec.ts — feature 038: GET /me's derived `analyticsId`.
// Offline unit coverage (no Nest, no real DB — PrismaService/AppConfigService
// are stubbed) mirroring demo-connection.service.spec.ts's pattern. NOTE: the
// tasks.md path for this test was `apps/core-api/test/…/me-analytics-id.spec.ts`,
// but this repo's convention (apps/core-api/jest.config.ts) is that UNIT specs
// live under `src/**/*.spec.ts` — `test/` is reserved for the separate
// Testcontainers `test:integration` suite. Placed here to match that
// convention instead of the literal (stale) path in tasks.md.
import { MeService } from './me.service';
import type { PrismaService } from '@landfall/persistence';
import type { AppConfigService } from '@landfall/config';

function fakePrisma(users: Array<{ id: string; email: string; displayName: string | null; keycloakSub?: string }>) {
  return {
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id?: string; keycloakSub?: string } }) => {
        if (where.id) return users.find((u) => u.id === where.id) ?? null;
        if (where.keycloakSub) return users.find((u) => u.keycloakSub === where.keycloakSub) ?? null;
        return null;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: { displayName: string } }) => {
        const u = users.find((x) => x.id === where.id)!;
        u.displayName = data.displayName;
        return u;
      }),
    },
  } as unknown as PrismaService;
}

function fakeConfig(salt: string | undefined): AppConfigService {
  return { analyticsIdSalt: salt } as unknown as AppConfigService;
}

describe('MeService — analyticsId (feature 038)', () => {
  it('omits analyticsId entirely when ANALYTICS_ID_SALT is unset', async () => {
    const prisma = fakePrisma([{ id: 'user-1', email: 'ada@example.com', displayName: 'Ada' }]);
    const svc = new MeService(prisma, fakeConfig(undefined));

    const profile = await svc.getProfile('user-1');

    expect(profile.analyticsId).toBeUndefined();
    // `undefined`-valued keys are dropped by JSON.stringify — the same
    // serialization Nest's HTTP layer uses — so the field is genuinely
    // ABSENT on the wire, not present-but-null (contracts/analytics-events.md §4).
    expect(JSON.parse(JSON.stringify(profile))).not.toHaveProperty('analyticsId');
  });

  it('derives a stable lf_<16 hex> id when the salt is set', async () => {
    const prisma = fakePrisma([{ id: 'user-1', email: 'ada@example.com', displayName: 'Ada' }]);
    const svc = new MeService(prisma, fakeConfig('0123456789abcdef0123456789abcdef'));

    const profile = await svc.getProfile('user-1');

    expect(profile.analyticsId).toMatch(/^lf_[0-9a-f]{16}$/);
  });

  it('is stable across repeated calls for the same user (same salt)', async () => {
    const prisma = fakePrisma([{ id: 'user-1', email: 'ada@example.com', displayName: 'Ada' }]);
    const svc = new MeService(prisma, fakeConfig('the-salt'));

    const first = await svc.getProfile('user-1');
    const second = await svc.getProfile('user-1');

    expect(first.analyticsId).toBe(second.analyticsId);
  });

  it('differs across two different users under the same salt', async () => {
    const prisma = fakePrisma([
      { id: 'user-1', email: 'ada@example.com', displayName: 'Ada' },
      { id: 'user-2', email: 'grace@example.com', displayName: 'Grace' },
    ]);
    const svc = new MeService(prisma, fakeConfig('the-salt'));

    const a = await svc.getProfile('user-1');
    const b = await svc.getProfile('user-2');

    expect(a.analyticsId).not.toBe(b.analyticsId);
  });

  it('differs for the same user under two different salts', async () => {
    const prisma = fakePrisma([{ id: 'user-1', email: 'ada@example.com', displayName: 'Ada' }]);
    const svcA = new MeService(prisma, fakeConfig('salt-a'));
    const svcB = new MeService(prisma, fakeConfig('salt-b'));

    const a = await svcA.getProfile('user-1');
    const b = await svcB.getProfile('user-1');

    expect(a.analyticsId).not.toBe(b.analyticsId);
  });

  it('never leaks the raw user id anywhere in the response', async () => {
    const prisma = fakePrisma([{ id: 'user-1', email: 'ada@example.com', displayName: 'Ada' }]);
    const svc = new MeService(prisma, fakeConfig('the-salt'));

    const profile = await svc.getProfile('user-1');

    expect(JSON.stringify(profile)).not.toContain('user-1');
  });
});
