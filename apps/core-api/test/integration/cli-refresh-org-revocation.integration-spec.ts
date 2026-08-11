// cli-refresh-org-revocation.integration-spec.ts — feature 104, T022/T023.
//
// A pinned CLI refresh chain stops refreshing the instant its organization's
// "revoke all sessions" action runs — no delay, no grace window (SC-003). An
// UNPINNED (native, multi-org) chain is correctly unaffected by any single
// org's revocation.
//
// A SEPARATE FILE from `cli-refresh.integration-spec.ts` deliberately: one
// stack per spec file (see the note in `tenant-idp-secret.integration-spec.ts`
// — a second `startStack()` in the same file boots against the first stack's
// stopped containers). This file also needs `TENANT_IDP_ENABLED=true` (the
// `sessions/revoke-all` route lives behind it), which the OTHER cli-refresh
// spec deliberately runs WITHOUT — another reason these can't share a file.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

async function createOrg(server: Server, token: string, slug: string): Promise<void> {
  await request(server)
    .post('/onboarding/organizations')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: slug, slug })
    .expect(201);
}

describe('CLI refresh — org-wide "revoke all sessions" (US3, feature 104)', () => {
  let stack: IntegrationStack;
  let server: Server;

  beforeAll(async () => {
    process.env['TENANT_IDP_ENABLED'] = 'true';
    stack = await startStack();
    server = stack.app.getHttpServer();
  }, 300_000);

  afterAll(async () => {
    delete process.env['TENANT_IDP_ENABLED'];
    await stack?.stop();
  }, 60_000);

  it("revoking an organization's sessions stops its pinned CLI refresh chain on the very next refresh attempt (SC-003)", async () => {
    const { SignJWT } = await import('jose');
    const secret = new TextEncoder().encode('integration-test-session-secret');
    const slug = 'cli-refresh-pinned-org';

    const ownerToken = await onboardUser(stack.app, 'cli-refresh-org-owner@example.com');
    await createOrg(server, ownerToken, slug);
    const org = await stack.prisma.organization.findUniqueOrThrow({ where: { slug } });
    const owner = await stack.prisma.user.findUniqueOrThrow({
      where: { email: 'cli-refresh-org-owner@example.com' },
    });

    // A tenant-OIDC-pinned session (mirrors feature 103's
    // cli-handoff-tenant-oidc.integration-spec.ts) → a pinned refresh chain.
    const pinnedSessionToken = await new SignJWT({
      email: 'cli-refresh-org-owner@example.com',
      amr: 'tenant_oidc',
      tid: org.id,
      sgen: org.sessionGeneration,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(owner.id)
      .setIssuer('landfall-core')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(secret);

    const handoff = await request(server)
      .post('/auth/cli-handoff')
      .set('Authorization', `Bearer ${pinnedSessionToken}`)
      .send({ port: 54321 })
      .expect(200);
    expect(handoff.body.orgSlug).toBe(slug);

    await request(server)
      .post(`/o/${slug}/sessions/revoke-all`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    // The very next refresh attempt on this pinned chain — never mind how
    // much of its 30-day window would otherwise have been left.
    await request(server)
      .post('/auth/cli-refresh')
      .send({ refreshToken: handoff.body.refreshToken })
      .expect(401);
  });

  it('refresh continues to succeed normally when no revocation has happened (control for the test above)', async () => {
    const { SignJWT } = await import('jose');
    const secret = new TextEncoder().encode('integration-test-session-secret');
    const slug = 'cli-refresh-pinned-org-control';

    const ownerToken = await onboardUser(stack.app, 'cli-refresh-org-control@example.com');
    await createOrg(server, ownerToken, slug);
    const org = await stack.prisma.organization.findUniqueOrThrow({ where: { slug } });
    const owner = await stack.prisma.user.findUniqueOrThrow({
      where: { email: 'cli-refresh-org-control@example.com' },
    });

    const pinnedSessionToken = await new SignJWT({
      email: 'cli-refresh-org-control@example.com',
      amr: 'tenant_oidc',
      tid: org.id,
      sgen: org.sessionGeneration,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(owner.id)
      .setIssuer('landfall-core')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(secret);

    const handoff = await request(server)
      .post('/auth/cli-handoff')
      .set('Authorization', `Bearer ${pinnedSessionToken}`)
      .send({ port: 54321 })
      .expect(200);

    // No revocation here — this pinned chain's refresh just works.
    await request(server)
      .post('/auth/cli-refresh')
      .send({ refreshToken: handoff.body.refreshToken })
      .expect(200);
  });

  it("an unpinned (native, multi-org) chain is unaffected when ONE of the user's organizations revokes its sessions", async () => {
    const slug = 'cli-refresh-unpinned-org';
    const userToken = await onboardUser(stack.app, 'cli-refresh-unpinned@example.com');
    await createOrg(server, userToken, slug);

    // A plain native session → an UNPINNED refresh chain (no orgSlug hint).
    const handoff = await request(server)
      .post('/auth/cli-handoff')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ port: 54321 })
      .expect(200);
    expect(handoff.body.orgSlug).toBeNull();

    await request(server)
      .post(`/o/${slug}/sessions/revoke-all`)
      .set('Authorization', `Bearer ${userToken}`)
      .expect(200);

    // Unpinned chain refresh is unaffected by that one org's revocation.
    await request(server)
      .post('/auth/cli-refresh')
      .send({ refreshToken: handoff.body.refreshToken })
      .expect(200);
  });
});
