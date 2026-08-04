// Feature 037 (US3/US4) — incident-scoped invite + human share links: mint,
// redeem as an existing member, single-use rejection, cross-incident
// rejection, and guest redemption gated by the org's guestJoinEnabled setting.
//
// Also the impersonation regression tests: a ticket is bound to the email it
// was minted FOR, and the member redeem path resolves that email to an
// account fresh at redeem time — it must NEVER yield the minter's session to
// a different recipient, and must refuse (without consuming the ticket) when
// the bound email has no account.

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

  // Shared by the two impersonation-regression tests below (the second reuses
  // this org rather than registering another owner — `/auth/register` allows
  // 5 per 15 minutes per IP, and this suite is at that budget).
  let sharerToken: string;

  it('an invite emailed to a teammate yields the RECIPIENT\'s session, never the minter\'s', async () => {
    const { token, incidentId } = await registerAndCreateOrg(
      server,
      'sharer@example.com',
      'recipient-org',
    );
    sharerToken = token;

    // The recipient has their own account (no org membership needed — the
    // member path only requires the account to exist).
    await request(server)
      .post('/auth/register')
      .send({ email: 'recipient@example.com', password: PASSWORD })
      .expect(201);

    await request(server)
      .post(`/o/recipient-org/incidents/${incidentId}/share/invite`)
      .set('Authorization', `Bearer ${token}`)
      .send({ email: 'recipient@example.com' })
      .expect(202);

    const ticket = await readUrlParamFromEmail(
      stack.mailhogApiUrl,
      'recipient@example.com',
      'invited to a Landfall incident',
      'ticket',
    );

    const redeemed = await request(server)
      .post(`/o/recipient-org/incidents/${incidentId}/share/redeem`)
      .send({ ticket })
      .expect(200);
    expect(redeemed.body.kind).toBe('member');

    // The minted session must belong to the recipient — the exact defect
    // being regression-tested is this call returning the SHARER's identity.
    const me = await request(server)
      .get('/me')
      .set('Authorization', `Bearer ${redeemed.body.accessToken}`)
      .expect(200);
    expect(me.body.email).toBe('recipient@example.com');
    expect(me.body.email).not.toBe('sharer@example.com');
  });

  it('refuses the member path for an invite to an address with no account — without consuming the ticket', async () => {
    // Reuses the previous test's org and owner (see `sharerToken` above); a
    // fresh incident keeps the two tests' tickets apart.
    const incident = await request(server)
      .post('/o/recipient-org/incidents')
      .set('Authorization', `Bearer ${sharerToken}`)
      .expect(201);
    const incidentId: string = incident.body.id;

    // Guest join on, so the same ticket can prove it is still redeemable
    // after the member-path refusal.
    await request(server)
      .put('/o/recipient-org/guest-join')
      .set('Authorization', `Bearer ${sharerToken}`)
      .send({ guestJoinEnabled: true })
      .expect(200);

    await request(server)
      .post(`/o/recipient-org/incidents/${incidentId}/share/invite`)
      .set('Authorization', `Bearer ${sharerToken}`)
      .send({ email: 'stranger@example.com' })
      .expect(202);

    const ticket = await readUrlParamFromEmail(
      stack.mailhogApiUrl,
      'stranger@example.com',
      'invited to a Landfall incident',
      'ticket',
    );

    // No account owns the bound email → the member path must refuse…
    await request(server)
      .post(`/o/recipient-org/incidents/${incidentId}/share/redeem`)
      .send({ ticket })
      .expect(403);

    // …and must NOT have consumed the single-use ticket: the guest path
    // still works with the very same link.
    const guest = await request(server)
      .post(`/o/recipient-org/incidents/${incidentId}/share/redeem`)
      .send({ ticket, guestDisplayName: 'Stranger Responder' })
      .expect(200);
    expect(guest.body.kind).toBe('guest');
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
