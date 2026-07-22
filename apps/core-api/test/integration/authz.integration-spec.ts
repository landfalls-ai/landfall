// T047 — authorization integration: the OpenFGA-backed PoliciesGuard on the SSO
// admin routes. The org owner (admin tuple) may configure SSO; an invited
// viewer (member tuple only) is denied on both read and write.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

const SSO_CONFIG = {
  issuer: 'https://idp.example.com',
  clientId: 'landfall-client',
  clientSecret: 'super-secret',
};

describe('authorization (US4) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  let viewerToken: string;
  const slug = 'authz-org';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    // Owner onboards and creates the org (gets the OpenFGA `admin` tuple).
    ownerToken = await onboardUser(
      stack.app,
      stack.mailhogApiUrl,
      'admin-owner@example.com',
    );
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Authz Org', slug })
      .expect(201);

    // Invite a plain viewer and have them accept (gets a `member` tuple only).
    const viewerEmail = 'viewer@example.com';
    await request(server)
      .post(`/o/${slug}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: viewerEmail, role: 'viewer' })
      .expect(201);

    const inviteToken = await readTokenFromEmail(
      stack.mailhogApiUrl,
      viewerEmail,
    );
    const accept = await request(server)
      .post('/invitations/accept')
      .send({ token: inviteToken })
      .expect(200);
    viewerToken = accept.body.accessToken as string;
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('lets an org admin (owner) configure SSO', async () => {
    const res = await request(server)
      .put(`/o/${slug}/sso`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send(SSO_CONFIG)
      .expect(200);

    expect(res.body.ssoEnabled).toBe(true);
    expect(res.body.issuer).toBe(SSO_CONFIG.issuer);
  });

  it('denies a viewer reading the SSO config (403)', async () => {
    await request(server)
      .get(`/o/${slug}/sso`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(403);
  });

  it('denies a viewer writing the SSO config (403)', async () => {
    await request(server)
      .put(`/o/${slug}/sso`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send(SSO_CONFIG)
      .expect(403);
  });
});
