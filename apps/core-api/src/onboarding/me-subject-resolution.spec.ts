// Feature 043, task T014 — THE IMPERSONATION FIX, asserted early so it cannot
// regress. This is battery case 10, pulled forward out of the integration
// battery into a millisecond-fast unit test.
//
// Before this feature, `MeService.findUser` did:
//
//     const byId = await prisma.user.findUnique({ where: { id: sub } });
//     if (byId) return byId;
//     return prisma.user.findUnique({ where: { keycloakSub: sub } });
//
// An external identity provider that emits a victim's Landfall `User.id` as
// its `sub` would have resolved straight to the victim. That was unreachable
// only because subjects were never attacker-chosen — a property this entire
// feature removes.

import { MeService } from './me.service';

const VICTIM_ID = '01890000-0000-7000-8000-000000000abc';

/** A Prisma double that records exactly which lookups were attempted. */
function fakePrisma() {
  const lookups: Array<{ table: string; where: unknown }> = [];
  return {
    lookups,
    user: {
      findUnique: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
        lookups.push({ table: 'user', where });
        if (where['id'] === VICTIM_ID) {
          return {
            id: VICTIM_ID,
            email: 'victim@acme.test',
            displayName: 'Victim',
            emailVerified: true,
          };
        }
        return null;
      }),
      update: jest.fn(),
    },
    userIdentity: {
      findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
        lookups.push({ table: 'userIdentity', where });
        return null;
      }),
    },
  };
}

const config = { analyticsIdSalt: undefined } as never;

describe('MeService.findUser — an external subject is never matched against a primary key', () => {
  it('does NOT resolve a Keycloak subject that equals a victim’s User.id', async () => {
    const prisma = fakePrisma();
    const svc = new MeService(prisma as never, config);

    // The attack: `sub` is a valid uuid AND is an existing `User.id`.
    const resolved = await svc.resolveUserId(VICTIM_ID, 'keycloak');

    expect(resolved).toBeNull();
    // The stronger assertion: the primary-key lookup was never even attempted.
    // A test that only checked the return value would still pass if the code
    // tried `users.id` first and the row happened not to exist.
    expect(prisma.lookups.some((l) => l.table === 'user')).toBe(false);
    expect(prisma.lookups).toEqual([
      { table: 'userIdentity', where: { provider: 'keycloak', subject: VICTIM_ID } },
    ]);
  });

  it('resolves a Keycloak subject only through UserIdentity', async () => {
    const prisma = fakePrisma();
    prisma.userIdentity.findFirst = jest.fn(async () => ({
      user: { id: 'real-user', email: 'real@acme.test', displayName: 'Real' },
    })) as never;
    const svc = new MeService(prisma as never, config);
    expect(await svc.resolveUserId('kc-subject-42', 'keycloak')).toBe('real-user');
  });

  it('still resolves a LANDFALL-MINTED session sub by primary key — it is our own id', async () => {
    // Native and tenant-OIDC sessions carry `User.id` as `sub` because Landfall
    // minted them. The value was never attacker-chosen, so a primary-key lookup
    // is correct — and is the only lookup performed.
    for (const issuer of ['native', 'tenant-oidc', undefined] as const) {
      const prisma = fakePrisma();
      const svc = new MeService(prisma as never, config);
      expect(await svc.resolveUserId(VICTIM_ID, issuer)).toBe(VICTIM_ID);
      expect(prisma.lookups.every((l) => l.table === 'user')).toBe(true);
    }
  });

  it('never reads the deprecated keycloakSub column (task T017, the read flip)', async () => {
    const prisma = fakePrisma();
    const svc = new MeService(prisma as never, config);
    await svc.resolveUserId('native:whatever', 'native');
    await svc.resolveUserId('some-kc-subject', 'keycloak');
    for (const lookup of prisma.lookups) {
      expect(JSON.stringify(lookup.where)).not.toContain('keycloakSub');
    }
  });
});
