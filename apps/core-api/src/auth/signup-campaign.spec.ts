// signup-campaign.spec.ts: campaign codes carried through password
// registration (paid-test measurement, 2026-10-06, item M5).
//
// What has to be true for the paid test to be readable at all:
//   1. valid codes are STORED with the new account and STAMPED on the
//      server-side `signup.completed`, which no ad blocker can drop;
//   2. the codes are validated AGAIN here: only the five campaign keys, only
//      short lowercase values, everything else dropped;
//   3. nothing about them can fail a registration;
//   4. they are written once: an account that already holds codes keeps them.
import { AuthService } from './auth.service';

const PASSWORD = 'correct-horse-battery-staple';

interface Captured {
  userId: string | null;
  event: string;
  props: Record<string, unknown>;
}

type UserRow = {
  id: string;
  email: string;
  passwordHash: string | null;
  emailVerified: boolean;
  signupCampaign: unknown;
};

function build(existing: UserRow | null = null) {
  const captured: Captured[] = [];
  const writes: { op: 'create' | 'update'; data: Record<string, unknown> }[] = [];
  const analytics = {
    enabled: true,
    capture: (userId: string | null, event: string, props: Record<string, unknown>) =>
      captured.push({ userId, event, props }),
  };
  const prisma = {
    user: {
      findUnique: () => Promise.resolve(existing),
      create: ({ data }: { data: Record<string, unknown> }) => {
        writes.push({ op: 'create', data });
        return Promise.resolve({ id: 'u-new', emailVerified: false, ...data });
      },
      update: ({ data }: { data: Record<string, unknown> }) => {
        writes.push({ op: 'update', data });
        return Promise.resolve({ ...existing, ...data });
      },
    },
    // recordUserIdentity's upsert; best-effort, so a minimal stub is enough.
    userIdentity: { upsert: () => Promise.resolve({}) },
  };
  const sessions = { signSession: () => Promise.resolve('access-token') };
  const branches = { resolveBranch: () => Promise.resolve({ organization: null, resolution: { branches: [] } }) };
  const organizations = {
    listForUser: () => Promise.resolve([]),
    listMembershipsForUser: () => Promise.resolve([]),
  };
  const cliRefresh = { mint: () => Promise.resolve({ refreshToken: 'refresh-token', expiresAt: new Date() }) };
  const auth = new AuthService(
    prisma as never,
    sessions as never,
    branches as never,
    organizations as never,
    analytics as never,
    cliRefresh as never,
  );
  return { auth, captured, writes };
}

const PAID = {
  utm_source: 'reddit',
  utm_medium: 'paid_social',
  utm_campaign: 'poc1-rd-sre-a',
  utm_content: 'a-img1',
  utm_term: 'sre',
};

function completed(captured: Captured[]) {
  return captured.filter((c) => c.event === 'signup.completed');
}

describe('campaign codes through password registration (M5)', () => {
  it('stores valid codes with the new account and stamps them on signup.completed', async () => {
    const { auth, captured, writes } = build();
    const result = await auth.register('a@b.com', PASSWORD, PAID);

    expect(result.accessToken).toBe('access-token');
    expect(writes).toEqual([
      { op: 'create', data: expect.objectContaining({ email: 'a@b.com', signupCampaign: PAID }) },
    ]);
    expect(completed(captured)).toEqual([
      { userId: 'u-new', event: 'signup.completed', props: { method: 'password', ...PAID } },
    ]);
  });

  it('validates again: only the five keys, only valid values, nothing else reaches storage or the event', async () => {
    const { auth, captured, writes } = build();
    await auth.register('a@b.com', PASSWORD, {
      utm_source: 'reddit',
      utm_medium: 'Paid Social', // uppercase and a space
      utm_campaign: 'x'.repeat(65), // too long
      utm_content: 7, // not a string
      gclid: 'g1', // a click id
      email: 'a@b.com', // anything else at all
    });

    expect(writes[0].data.signupCampaign).toEqual({ utm_source: 'reddit' });
    expect(completed(captured)[0].props).toEqual({ method: 'password', utm_source: 'reddit' });
  });

  it.each([
    ['absent', undefined],
    ['null', null],
    ['a string', 'utm_source=reddit'],
    ['an array', ['reddit']],
    ['an object with nothing valid', { utm_source: 'Not Valid', other: 'x' }],
  ])('a campaign that is %s stores nothing and never fails the registration', async (_label, campaign) => {
    const { auth, captured, writes } = build();
    const result = await auth.register('a@b.com', PASSWORD, campaign);

    expect(result.accessToken).toBe('access-token');
    expect(writes[0].data).not.toHaveProperty('signupCampaign');
    expect(completed(captured)[0].props).toEqual({ method: 'password' });
  });

  it('claiming a password on a passwordless account stores codes it does not hold yet', async () => {
    const existing: UserRow = {
      id: 'u-invited',
      email: 'a@b.com',
      passwordHash: null,
      emailVerified: true,
      signupCampaign: null,
    };
    const { auth, captured, writes } = build(existing);
    await auth.register('a@b.com', PASSWORD, PAID);

    expect(writes).toEqual([{ op: 'update', data: expect.objectContaining({ signupCampaign: PAID }) }]);
    expect(completed(captured)[0].props).toEqual({ method: 'password', ...PAID });
  });

  it('is written once: an account that already holds codes keeps them, and the event carries the stored ones', async () => {
    const stored = { utm_source: 'linkedin', utm_campaign: 'poc1-li-il' };
    const existing: UserRow = {
      id: 'u-existing',
      email: 'a@b.com',
      passwordHash: null,
      emailVerified: true,
      signupCampaign: stored,
    };
    const { auth, captured, writes } = build(existing);
    await auth.register('a@b.com', PASSWORD, PAID);

    expect(writes).toHaveLength(1);
    expect(writes[0].data).not.toHaveProperty('signupCampaign');
    expect(completed(captured)[0].props).toEqual({ method: 'password', ...stored });
  });

  it('a taken email is still refused with the same 409, codes or not, and nothing is stored', async () => {
    const existing: UserRow = {
      id: 'u-taken',
      email: 'a@b.com',
      passwordHash: '$argon2id$taken',
      emailVerified: true,
      signupCampaign: null,
    };
    const { auth, captured, writes } = build(existing);
    await expect(auth.register('a@b.com', PASSWORD, PAID)).rejects.toMatchObject({ status: 409 });

    expect(writes).toEqual([]);
    expect(captured.map((c) => c.event)).toEqual(['signup.failed']);
    expect(captured[0].props).toEqual({ method: 'password', reason: 'email_taken' });
  });
});
