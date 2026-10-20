// T047 — authorization integration: the OpenFGA-backed PoliciesGuard on the SSO
// admin routes. The org owner (admin tuple) may configure SSO; an invited
// viewer (member tuple only) is denied on both read and write.
//
// Issue #2408 (specs/20261020-viewer-read-only): the viewer holds the same
// OpenFGA tuple as a responder, so the SSO checks above cannot tell them apart.
// The last block checks the stored role instead: a viewer reads an incident and
// changes nothing on it, and a responder still can.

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
    ownerToken = await onboardUser(stack.app, 'admin-owner@example.com');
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

  describe('a viewer reads an incident and writes nothing on it (issue #2408)', () => {
    let responderToken: string;
    let incidentId: string;
    const incidentBase = (): string => `/o/${slug}/incidents/${incidentId}`;
    const as = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` });

    async function nextSeq(token: string): Promise<number> {
      const events = (await request(server).get(`${incidentBase()}/events`).set(as(token)).expect(200)).body as Array<{ seq?: number }>;
      return events.length ? Math.max(...events.map((e) => e.seq ?? 0)) + 1 : 0;
    }

    beforeAll(async () => {
      const responderEmail = 'responder@example.com';
      await request(server)
        .post(`/o/${slug}/invitations`)
        .set(as(ownerToken))
        .send({ email: responderEmail, role: 'responder' })
        .expect(201);
      const inviteToken = await readTokenFromEmail(stack.mailhogApiUrl, responderEmail);
      const accept = await request(server).post('/invitations/accept').send({ token: inviteToken }).expect(200);
      responderToken = accept.body.accessToken as string;

      const created = await request(server).post(`/o/${slug}/incidents`).set(as(ownerToken)).expect(201);
      incidentId = created.body.id as string;
    }, 120_000);

    it('lets the viewer read the timeline (200)', async () => {
      await request(server).get(`${incidentBase()}/events`).set(as(viewerToken)).expect(200);
    });

    it('refuses a viewer posting a chat message (403)', async () => {
      const res = await request(server)
        .post(`${incidentBase()}/events`)
        .set(as(viewerToken))
        .send({ type: 'chat.message', expectedSeq: await nextSeq(viewerToken), payload: { text: 'can a viewer talk?' } })
        .expect(403);
      expect(JSON.stringify(res.body)).toContain('read-only');
    });

    it('refuses a viewer changing the incident status (403)', async () => {
      await request(server)
        .post(`${incidentBase()}/events`)
        .set(as(viewerToken))
        .send({ type: 'status.changed', expectedSeq: await nextSeq(viewerToken), payload: { to: 'resolved' } })
        .expect(403);
    });

    it('refuses a viewer minting an agent share link (403)', async () => {
      await request(server).post(`${incidentBase()}/edge/share-link`).set(as(viewerToken)).expect(403);
    });

    it('refuses a viewer minting a human share link (403)', async () => {
      await request(server).post(`${incidentBase()}/share`).set(as(viewerToken)).expect(403);
    });

    it('still lets a viewer\'s open tab report presence (204)', async () => {
      await request(server)
        .post(`${incidentBase()}/edge/presence/heartbeat`)
        .set(as(viewerToken))
        .send({ tabId: 'viewer-tab-1' })
        .expect(204);
    });

    it('lets a responder post the same chat message (201)', async () => {
      await request(server)
        .post(`${incidentBase()}/events`)
        .set(as(responderToken))
        .send({ type: 'chat.message', expectedSeq: await nextSeq(responderToken), payload: { text: 'a responder can talk' } })
        .expect(201);
    });

    it('lets a responder mint a human share link (201)', async () => {
      await request(server).post(`${incidentBase()}/share`).set(as(responderToken)).expect(201);
    });
  });
});
