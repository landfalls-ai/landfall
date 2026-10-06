// org-created-campaign.spec.ts: `org.created` carries the owner's stored
// campaign codes (paid-test measurement, 2026-10-06, item M5).
//
// The codes were stored with the account at registration
// (`users.signup_campaign`). Stamping them on the server-side `org.created`
// lets the paid test count organizations per campaign with an event no ad
// blocker can drop. The read is best-effort: it can never fail a creation.
// It lives beside the analytics emitter rather than beside OrganizationsService
// because what it pins is the analytics event, not organization creation.
import { OrganizationsService } from '../organizations/organizations.service';

interface Captured {
  userId: string | null;
  event: string;
  props: Record<string, unknown>;
}

const OWNER = '0192f0a0-0000-7000-8000-000000000001';

function build(owner: { signupCampaign: unknown } | null | Error) {
  const captured: Captured[] = [];
  const userReads: unknown[] = [];

  // The transaction client: every write the creation makes, answered with
  // plausible rows. Only the shape create() reads back matters here.
  const tx = {
    $executeRaw: () => Promise.resolve(1),
    organization: {
      create: ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          id: data.id,
          slug: data.slug,
          name: data.name,
          ownerUserId: data.ownerUserId,
          ssoEnabled: false,
          scimEnabled: false,
          guestJoinEnabled: false,
        }),
    },
    role: {
      upsert: () => Promise.resolve({}),
      findUnique: () => Promise.resolve({ id: 'role-owner' }),
    },
    membership: { create: () => Promise.resolve({}) },
    subscription: { create: () => Promise.resolve({}) },
  };

  const prisma = {
    plan: { findUnique: () => Promise.resolve({ id: 'plan-starter' }) },
    $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    user: {
      findUnique: (args: unknown) => {
        userReads.push(args);
        return owner instanceof Error ? Promise.reject(owner) : Promise.resolve(owner);
      },
    },
  };
  const audit = { record: () => Promise.resolve() };
  const outbox = { enqueue: () => Promise.resolve() };
  const config = { publicBaseUrl: 'https://app.example.invalid' };
  const authz = { writeTuples: () => Promise.resolve() };
  const demoSeed = { seedFirstRunDemo: () => Promise.resolve() };
  const analytics = {
    enabled: true,
    capture: (userId: string | null, event: string, props: Record<string, unknown>) =>
      captured.push({ userId, event, props }),
  };

  const service = new OrganizationsService(
    prisma as never,
    audit as never,
    outbox as never,
    config as never,
    authz as never,
    demoSeed as never,
    analytics as never,
  );
  return { service, captured, userReads };
}

function orgCreated(captured: Captured[]) {
  return captured.filter((c) => c.event === 'org.created');
}

describe('org.created carries the owner campaign codes (M5)', () => {
  it('stamps the codes stored with the owner account', async () => {
    const stored = { utm_source: 'reddit', utm_medium: 'paid_social', utm_campaign: 'poc1-rd-sre-a' };
    const { service, captured, userReads } = build({ signupCampaign: stored });
    const org = await service.create(OWNER, { name: 'Acme', slug: 'acme' });

    expect(org.slug).toBe('acme');
    expect(userReads).toEqual([{ where: { id: OWNER }, select: { signupCampaign: true } }]);
    expect(orgCreated(captured)).toEqual([
      { userId: OWNER, event: 'org.created', props: { source: 'onboarding', ...stored } },
    ]);
  });

  it('carries no codes for an owner who registered without any', async () => {
    const { service, captured } = build({ signupCampaign: null });
    await service.create(OWNER, { name: 'Acme', slug: 'acme' });
    expect(orgCreated(captured)[0].props).toEqual({ source: 'onboarding' });
  });

  it('validates the stored value again, so a hand-written column cannot leak anything else', async () => {
    const { service, captured } = build({
      signupCampaign: { utm_source: 'reddit', gclid: 'g1', utm_term: 'Not Valid' },
    });
    await service.create(OWNER, { name: 'Acme', slug: 'acme' });
    expect(orgCreated(captured)[0].props).toEqual({ source: 'onboarding', utm_source: 'reddit' });
  });

  it('a failed read costs the codes, never the organization', async () => {
    const { service, captured } = build(new Error('connection reset'));
    const org = await service.create(OWNER, { name: 'Acme', slug: 'acme' });
    expect(org.slug).toBe('acme');
    expect(orgCreated(captured)[0].props).toEqual({ source: 'onboarding' });
  });

  it('an owner row that does not exist yields no codes', async () => {
    const { service, captured } = build(null);
    await service.create(OWNER, { name: 'Acme', slug: 'acme' });
    expect(orgCreated(captured)[0].props).toEqual({ source: 'onboarding' });
  });
});
