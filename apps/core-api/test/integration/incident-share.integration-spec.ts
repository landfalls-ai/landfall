// Feature 037 (US3/US4) — incident-scoped invite + human share links: mint,
// redeem as an existing member, single-use rejection, cross-incident
// rejection, and guest redemption gated by the org's guestJoinEnabled setting.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { readUrlParamFromEmail } from './mailhog';

const PASSWORD = 'correct-horse-battery-staple';

async function registerAndCreateOrg(
  server: Server,
  email: string,
  slug: string,
): Promise<{ token: string; incidentId: string }> {
  const reg = await request(server)
    .post('/auth/register')
    .send({ email, password: PASSWORD })
    .expect(201);
  const token: string = reg.body.accessToken;

  await request(server)
    .post('/onboarding/organizations')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: slug, slug })
    .expect(201);

  const incident = await request(server)
    .post(`/o/${slug}/incidents`)
    .set('Authorization', `Bearer ${token}`)
    .expect(201);

  return { token, incidentId: incident.body.id };
}

describe('incident share (US3/US4) integration', () => {
  let stack: IntegrationStack;
  let server: Server;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('mints an incident-scoped invite by email and the recipient redeems it directly into that incident', async () => {
    const { token, incidentId } = await registerAndCreateOrg(
      server,
      'invite-owner@example.com',
      'invite-org',
    );

    await request(server)
      .post(`/o/invite-org/incidents/${incidentId}/share/invite`)
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(202);

    const ticket = await readUrlParamFromEmail(
      stack.mailhogApiUrl,
      'invite-owner@example.com',
      'invited to a Landfall incident',
      'ticket',
    );

    const redeemed = await request(server)
      .post(`/o/invite-org/incidents/${incidentId}/share/redeem`)
      .send({ ticket })
      .expect(200);
    expect(redeemed.body.kind).toBe('member');
    expect(redeemed.body.accessToken).toBeDefined();

    // Single-use: redeeming again is rejected.
    await request(server)
      .post(`/o/invite-org/incidents/${incidentId}/share/redeem`)
      .send({ ticket })
      .expect(410);
  });

  it('rejects a share ticket presented against a different incident', async () => {
    const { token, incidentId } = await registerAndCreateOrg(
      server,
      'cross-owner@example.com',
      'cross-org',
    );

    const otherIncident = await request(server)
      .post('/o/cross-org/incidents')
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    const mint = await request(server)
      .post(`/o/cross-org/incidents/${incidentId}/share`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    const ticket = new URL(mint.body.shareUrl).searchParams.get('ticket')!;

    await request(server)
      .post(`/o/cross-org/incidents/${otherIncident.body.id}/share/redeem`)
      .send({ ticket })
      .expect(410);
  });

  it('gates guest redemption on the organization guestJoinEnabled setting', async () => {
    const { token, incidentId } = await registerAndCreateOrg(
      server,
      'guest-owner@example.com',
      'guest-org',
    );

    const mintDenied = await request(server)
      .post(`/o/guest-org/incidents/${incidentId}/share`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    const deniedTicket = new URL(mintDenied.body.shareUrl).searchParams.get('ticket')!;

    await request(server)
      .post(`/o/guest-org/incidents/${incidentId}/share/redeem`)
      .send({ ticket: deniedTicket, guestDisplayName: 'Visiting Responder' })
      .expect(403);

    await request(server)
      .put('/o/guest-org/guest-join')
      .set('Authorization', `Bearer ${token}`)
      .send({ guestJoinEnabled: true })
      .expect(200);

    const mintAllowed = await request(server)
      .post(`/o/guest-org/incidents/${incidentId}/share`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    const allowedTicket = new URL(mintAllowed.body.shareUrl).searchParams.get('ticket')!;

    const guestRes = await request(server)
      .post(`/o/guest-org/incidents/${incidentId}/share/redeem`)
      .send({ ticket: allowedTicket, guestDisplayName: 'Visiting Responder' })
      .expect(200);
    expect(guestRes.body.kind).toBe('guest');
    expect(guestRes.body.displayName).toBe('Visiting Responder');
  });
});
