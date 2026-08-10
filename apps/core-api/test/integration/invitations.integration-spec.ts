// T040 — invitation integration: owner invites, invitee accepts (token read
// from MailHog) and becomes an active member; invites past the plan seat limit
// are rejected with 402.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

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

    // The guided step's backend contract: registering with the invited email
    // sets a password on the existing password-less account rather than
    // conflicting.
    await request(server)
      .post('/auth/register')
      .send({ email, password: 'a-long-enough-password' })
      .expect(201);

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

  it('rejects an invite that exceeds the plan seat limit with 402', async () => {
    // Starter plan seats = 3. After owner (active) + teammate (active) = 2,
    // one more pending invite fills the third seat; the next one is over-limit.
    await request(server)
      .post(`/o/${slug}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'seat3@example.com', role: 'responder' })
      .expect(201);

    await request(server)
      .post(`/o/${slug}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'seat4@example.com', role: 'responder' })
      .expect(402);
  });
});
