// slack-identity.spec.ts — reverse identity resolution (Landfall Edge US8,
// T201; spec.md FR-053).
//
// ⚠️ THIS IS THE HIGHEST-RISK SINGLE ITEM IN US8 AND ITS FAILURE IS SILENT.
// `voterKey` collapses a panel vote and a chat vote into one voter if and only
// if both carry the same `humanActorId`. Fudge that with a Slack-scoped
// synthetic id and the same human votes twice under two keys, the denominator
// is unchanged, and the proposal reaches a majority nobody gave it — a
// correctness failure that LOOKS LIKE CONSENSUS. Nothing errors, nothing logs.
//
// So the assertions here are mostly about what the service REFUSES to do.

import { SlackIdentityService } from './slack-identity.service';

const TENANT = '22222222-2222-4222-8222-222222222222';
const USER_ID = '33333333-3333-4333-8333-333333333333';

function services(options: {
  profile?: { email?: string; displayName?: string; unmatched?: true } | undefined;
  profileThrows?: boolean;
  user?: { id: string; displayName: string | null; email: string } | null;
  membership?: boolean;
}) {
  const readSlackUser = jest.fn(async () => {
    if (options.profileThrows) throw new Error('slack unreachable');
    return options.profile;
  });
  const findFirst = jest.fn(async () => (options.membership ?? true ? { id: 'm-1' } : null));
  const prisma = {
    user: { findUnique: jest.fn(async () => options.user ?? null) },
    // `withTenant` opens a transaction and sets the `app.tenant_id` GUC on the
    // transaction handle before running its callback, so the handle this double
    // yields must carry `$executeRaw` as well as the model it is asked for. A
    // handle missing it throws INSIDE `withTenant`, which the service's own
    // `.catch()` turns into `not-a-member` — a double that would have made the
    // membership assertions pass for the wrong reason.
    $transaction: jest.fn(async (fn: (tx: unknown) => unknown) =>
      fn({ membership: { findFirst }, $executeRaw: jest.fn(async () => 0) }),
    ),
  };
  const service = new SlackIdentityService(
    prisma as never,
    { readSlackUser } as never,
  );
  return { service, readSlackUser, findFirst, prisma };
}

describe('a Slack user who IS a member of this tenant', () => {
  it('resolves to the User.id a panel vote would carry — the whole of FR-053', async () => {
    const { service } = services({
      profile: { email: 'Dana@Acme.example', displayName: 'Dana Ops' },
      user: { id: USER_ID, displayName: 'Dana Ops', email: 'dana@acme.example' },
    });
    await expect(service.resolve('acme', TENANT, 'U0DANA')).resolves.toEqual({
      resolved: true,
      // ⚠️ THE `User.id`, NOT a Slack id and NOT a composite. This equality IS
      // the duplicate-vote guard: `ParticipantActorService.resolve` takes
      // `humanActorId` from the verified session subject, which is this same id.
      humanActorId: USER_ID,
      displayName: 'Dana Ops',
    });
  });

  it('matches the email case-insensitively — a workspace’s casing is not identity', async () => {
    const { service, prisma } = services({
      profile: { email: '  DANA@ACME.EXAMPLE  ' },
      user: { id: USER_ID, displayName: null, email: 'dana@acme.example' },
    });
    await expect(service.resolve('acme', TENANT, 'U0DANA')).resolves.toMatchObject({ resolved: true });
    expect(prisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { email: 'dana@acme.example' } }),
    );
  });
});

describe('every failure REFUSES, and none of them invents an identity', () => {
  const cases: Array<[string, Parameters<typeof services>[0], string]> = [
    ['Slack is not configured for this tenant', { profile: undefined }, 'not-configured'],
    ['the Slack call failed outright', { profileThrows: true }, 'not-configured'],
    ['the profile carries no email (a missing users:read.email scope)', { profile: { unmatched: true } }, 'no-email'],
    [
      'the email matches no Landfall user',
      { profile: { email: 'stranger@example.com' }, user: null },
      'unknown-user',
    ],
    [
      'the user exists but holds no membership in THIS tenant',
      {
        profile: { email: 'dana@acme.example' },
        user: { id: USER_ID, displayName: 'Dana', email: 'dana@acme.example' },
        membership: false,
      },
      'not-a-member',
    ],
  ];

  for (const [name, options, reason] of cases) {
    it(`refuses when ${name}`, async () => {
      const { service } = services(options);
      const result = await service.resolve('acme', TENANT, 'U0DANA');
      expect(result.resolved).toBe(false);
      // The reason exists for the OPERATOR — a log line, an audit record, the
      // room's own timeline — so "my vote did nothing" is diagnosable. It never
      // reaches the HTTP response; see the controller.
      expect(result).toEqual({ resolved: false, reason });
      // And nothing resembling an id came back under any name.
      expect(JSON.stringify(result)).not.toContain('U0DANA');
    });
  }

  it('the "not a member" refusal is the one that carries the authority', async () => {
    // An email on a Slack profile is a CLAIM by a workspace, and a workspace can
    // put any string there. What makes it an identity is a membership row in
    // THIS tenant, which a workspace cannot manufacture. Asserted explicitly
    // because it is the check most likely to be dropped as redundant: the user
    // record was found, so it "obviously" is them.
    const { service, findFirst } = services({
      profile: { email: 'dana@acme.example' },
      user: { id: USER_ID, displayName: 'Dana', email: 'dana@acme.example' },
      membership: false,
    });
    await service.resolve('acme', TENANT, 'U0DANA');
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ tenantId: TENANT, userId: USER_ID }) }),
    );
  });
});

describe('the cache', () => {
  it('caches a RESOLVED identity per (tenant, slack user)', async () => {
    const { service, readSlackUser } = services({
      profile: { email: 'dana@acme.example' },
      user: { id: USER_ID, displayName: 'Dana', email: 'dana@acme.example' },
    });
    await service.resolve('acme', TENANT, 'U0DANA');
    await service.resolve('acme', TENANT, 'U0DANA');
    expect(readSlackUser).toHaveBeenCalledTimes(1);
  });

  it('caches a REFUSAL too — the most likely repeated caller is a stranger', async () => {
    const { service, readSlackUser } = services({ profile: { email: 'stranger@example.com' }, user: null });
    await service.resolve('acme', TENANT, 'U0GHOST');
    await service.resolve('acme', TENANT, 'U0GHOST');
    expect(readSlackUser).toHaveBeenCalledTimes(1);
  });

  it('NEVER shares an entry across tenants', async () => {
    // Two tenants' workspaces issue user ids independently, so a cross-tenant
    // hit would attribute one organization's vote to another's member. Keyed on
    // the pair, never on the Slack id alone.
    const { service, readSlackUser } = services({
      profile: { email: 'dana@acme.example' },
      user: { id: USER_ID, displayName: 'Dana', email: 'dana@acme.example' },
    });
    await service.resolve('acme', TENANT, 'U0DANA');
    await service.resolve('other', '44444444-4444-4444-8444-444444444444', 'U0DANA');
    expect(readSlackUser).toHaveBeenCalledTimes(2);
  });
});
