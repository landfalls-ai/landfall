// T040 — invitation integration: owner invites, invitee accepts (token read
// from MailHog) and becomes an active member. The starter plan has no member
// limit (2026-10-06, plan language D4); a plan that still carries one refuses
// the invite past it with 402 and the member-limit sentence.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';
import { MEMBER_LIMIT_REACHED_MESSAGE } from '../../src/invitations/invitations.service';

describe('invitations (US3) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  const slug = 'invite-org';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    ownerToken = await onboardUser(stack.app, 'owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Invite Org', slug })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('invites a teammate who accepts and becomes an active member', async () => {
    const email = 'teammate@example.com';

    await request(server)
      .post(`/o/${slug}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email, role: 'responder' })
      .expect(201);

    const token = await readTokenFromEmail(stack.mailhogApiUrl, email);

    const accept = await request(server)
      .post('/invitations/accept')
      .send({ token })
      .expect(200);

    expect(accept.body.accessToken).toBeDefined();
    const memberships = accept.body.memberships as Array<{ status: string }>;
    expect(memberships.some((m) => m.status === 'active')).toBe(true);

    // An invited account starts password-less, and the response says so — the
    // accept page uses this to offer "create your password" (issue #1308's
    // sibling UX gap).
    expect(accept.body.passwordSet).toBe(false);
    // specs/20261017-oncall-contact-details (S1): the org just joined, for the contact step.
    expect(accept.body.organizationSlug).toBe(slug);

    // The guided step's backend contract (2026-10-10): the accept session
    // itself — not a bare email match — proves ownership for setting the
    // invitee's first password. `POST /auth/register` with the invited email
    // now refuses (409, account-takeover fix); `set-initial-password`,
    // authenticated by the session `accept` just minted, is the replacement.
    await request(server)
      .post('/auth/set-initial-password')
      .set('Authorization', `Bearer ${accept.body.accessToken}`)
      .send({ password: 'a-long-enough-password' })
      .expect(204);

    // The invitation is now reflected as accepted for the tenant.
    const list = await request(server)
      .get(`/o/${slug}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(
      (list.body as Array<{ email: string; status: string }>).some(
        (i) => i.email === email && i.status === 'accepted',
      ),
    ).toBe(true);
  });

  it('lets the starter plan invite past the old cap of three', async () => {
    // Owner and teammate are active (2). The old starter cap of 3 refused the
    // fourth seat; the starter plan now has no member limit.
    for (const email of ['seat3@example.com', 'seat4@example.com', 'seat5@example.com']) {
      await request(server)
        .post(`/o/${slug}/invitations`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ email, role: 'responder' })
        .expect(201);
    }
  });

  it('refuses an invite past an explicit plan limit with 402 and the member-limit sentence', async () => {
    // A plan that still carries a limit, below what this org already holds.
    const capped = await stack.prisma.plan.upsert({
      where: { key: 'capped-invitations-spec' },
      update: { seatLimit: 2 },
      create: { key: 'capped-invitations-spec', seatLimit: 2, featureFlags: {} },
    });
    const org = await stack.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
    await stack.prisma.subscription.update({ where: { tenantId: org!.id }, data: { planId: capped.id } });

    const res = await request(server)
      .post(`/o/${slug}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'over-the-limit@example.com', role: 'responder' })
      .expect(402);
    expect(res.body.message).toBe(MEMBER_LIMIT_REACHED_MESSAGE);
  });
});
