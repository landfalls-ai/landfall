// incident-share-analytics.spec.ts: 2026-08-17 analytics fix.
//
// A share-link redemption mints a session, so it IS a sign-in: feature 037
// explicitly repurposed the magic link into this flow, yet the 'magic_link'
// AuthMethod value had zero emitters anywhere. These tests drive the REAL
// mint/redeem path (real jose signing, real ticket verification) and assert
// what reaches the analytics emitter for each outcome.
import {
  HUMAN_SHARE_TICKET_AUDIENCE,
  IncidentShareService,
} from './incident-share.service';

interface Captured {
  userId: string | null;
  event: string;
  props: Record<string, unknown>;
}

const SLUG = 'landfall';
const INCIDENT = 'incident-1';
const MEMBER = { id: 'user-9', email: 'ada@example.com' };

function build(opts: { guestJoinEnabled?: boolean; accountExists?: boolean } = {}) {
  const captured: Captured[] = [];
  const analytics = {
    enabled: true,
    capture: (userId: string | null, event: string, props: Record<string, unknown>) =>
      captured.push({ userId, event, props }),
  };
  const config = {
    authSessionSecret: 'unit-test-session-secret-unit-test',
    publicBaseUrl: 'https://dev.landfalls.ai',
  };
  const prisma = {
    user: {
      findUnique: ({ where }: { where: { email?: string } }) =>
        Promise.resolve(
          (opts.accountExists ?? true) && where.email === MEMBER.email ? MEMBER : null,
        ),
    },
    organization: {
      findUnique: () => Promise.resolve({ guestJoinEnabled: opts.guestJoinEnabled ?? false }),
    },
  };
  const appended: unknown[] = [];
  const incidents = {
    getTimeline: () => Promise.resolve([]),
    appendEvent: (...args: unknown[]) => {
      appended.push(args);
      return Promise.resolve(undefined);
    },
  };
  const sessionIssuer = { signSession: () => Promise.resolve('member.session.jwt') };
  const cliRefresh = {
    mint: () => Promise.resolve({ refreshToken: 'refresh-token', expiresAt: new Date() }),
  };
  const service = new IncidentShareService(
    config as never,
    incidents as never,
    prisma as never,
    sessionIssuer as never,
    cliRefresh as never,
    analytics as never,
  );
  return { service, captured, appended };
}

describe('IncidentShareService analytics (2026-08-17)', () => {
  it('a member redemption records attempted then succeeded, attributed to the bound account', async () => {
    const { service, captured } = build();
    const { shareUrl } = await service.mint(SLUG, INCIDENT, MEMBER.email, HUMAN_SHARE_TICKET_AUDIENCE);
    const ticket = new URL(shareUrl).searchParams.get('ticket')!;

    await service.redeem(SLUG, INCIDENT, ticket);

    expect(captured).toEqual([
      { userId: null, event: 'signin.attempted', props: { method: 'magic_link' } },
      { userId: MEMBER.id, event: 'signin.succeeded', props: { method: 'magic_link' } },
    ]);
  });

  it('a guest redemption records an anonymous success, a per-link guest id is not a person', async () => {
    const { service, captured } = build({ guestJoinEnabled: true });
    const { shareUrl } = await service.mint(SLUG, INCIDENT, MEMBER.email, HUMAN_SHARE_TICKET_AUDIENCE);
    const ticket = new URL(shareUrl).searchParams.get('ticket')!;

    await service.redeem(SLUG, INCIDENT, ticket, 'Visiting Vendor');

    expect(captured).toEqual([
      { userId: null, event: 'signin.attempted', props: { method: 'magic_link' } },
      { userId: null, event: 'signin.succeeded', props: { method: 'magic_link' } },
    ]);
  });

  it('an invalid ticket records an anonymous invalid_credentials failure', async () => {
    const { service, captured } = build();
    await service.redeem(SLUG, INCIDENT, 'not-a-ticket').catch(() => undefined);
    expect(captured).toEqual([
      { userId: null, event: 'signin.attempted', props: { method: 'magic_link' } },
      { userId: null, event: 'signin.failed', props: { method: 'magic_link', reason: 'invalid_credentials' } },
    ]);
  });

  it('a policy refusal (guest join disabled) records not_a_member, never the credential class', async () => {
    const { service, captured } = build({ guestJoinEnabled: false });
    const { shareUrl } = await service.mint(SLUG, INCIDENT, MEMBER.email, HUMAN_SHARE_TICKET_AUDIENCE);
    const ticket = new URL(shareUrl).searchParams.get('ticket')!;

    await service.redeem(SLUG, INCIDENT, ticket, 'Visiting Vendor').catch(() => undefined);

    expect(captured[captured.length - 1]).toEqual({
      userId: null,
      event: 'signin.failed',
      props: { method: 'magic_link', reason: 'not_a_member' },
    });
  });

  it('a redemption bound to no account records not_a_member and leaves the link redeemable', async () => {
    const { service, captured, appended } = build({ accountExists: false });
    const { shareUrl } = await service.mint(SLUG, INCIDENT, MEMBER.email, HUMAN_SHARE_TICKET_AUDIENCE);
    const ticket = new URL(shareUrl).searchParams.get('ticket')!;

    await service.redeem(SLUG, INCIDENT, ticket).catch(() => undefined);

    expect(captured[captured.length - 1]).toEqual({
      userId: null,
      event: 'signin.failed',
      props: { method: 'magic_link', reason: 'not_a_member' },
    });
    // The pre-existing behavior this must not disturb: NOT consumed, so the
    // same link can still be redeemed as a named guest.
    expect(appended).toEqual([]);
  });
});
