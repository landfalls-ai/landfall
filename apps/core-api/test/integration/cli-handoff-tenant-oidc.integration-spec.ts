// cli-handoff-tenant-oidc.integration-spec.ts — feature 102, T031/T032 (US4).
//
// A tenant-IdP-connected organization's `landfall login` succeeds through the
// SAME (now-fixed) browser-handoff mechanism, with no new CLI-side protocol
// work (Clarification Q1). Per research.md R1, a tenant-OIDC-pinned session is
// just another ALREADY-AUTHENTICATED browser session as far as
// `/auth/cli-handoff` is concerned — this test is the PROOF of that claim,
// not an assumption of it. A JWT crafted with `amr: 'tenant_oidc'` stands in
// for a real OIDC round trip, exactly as `mcp-connector.integration-spec.ts`'s
// equivalent test already does — full OIDC-provider mechanics are 043's own
// test surface, not this feature's.
//
// A SEPARATE FILE from `cli-handoff.integration-spec.ts` deliberately: one
// stack per spec file (see the note in `tenant-idp-secret.integration-spec.ts`
// — a second `startStack()` in the same file boots an app still pointed at
// the first stack's stopped containers).

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('POST /auth/cli-handoff honors a tenant-OIDC-pinned session (US4, feature 102)', () => {
  let stack: IntegrationStack;
  let server: Server;

  beforeAll(async () => {
    delete process.env['TENANT_IDP_ENABLED'];
    stack = await startStack();
    server = stack.app.getHttpServer();
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('mints a CLI credential whose amr reflects tenant_oidc, and pins the same organization (acceptance scenario 2)', async () => {
    const { SignJWT, jwtVerify } = await import('jose');
    const secret = new TextEncoder().encode('integration-test-session-secret');

    const sessionToken = await onboardUser(stack.app, 'cli-handoff-oidc-102@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ name: 'oidc-cli-org', slug: 'oidc-cli-org' })
      .expect(201);

    const user = await stack.prisma.user.findUniqueOrThrow({
      where: { email: 'cli-handoff-oidc-102@example.com' },
    });
    const org = await stack.prisma.organization.findUniqueOrThrow({
      where: { slug: 'oidc-cli-org' },
    });

    // Also enable sso_required (acceptance scenario 2's other half): this
    // sign-in path must work identically whether or not it's set.
    await stack.prisma.organization.update({
      where: { id: org.id },
      data: { ssoRequired: true },
    });

    const pinnedSessionToken = await new SignJWT({
      email: 'cli-handoff-oidc-102@example.com',
      amr: 'tenant_oidc',
      tid: org.id,
      sgen: 0,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuer('landfall-core')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(secret);

    const res = await request(server)
      .post('/auth/cli-handoff')
      .set('Authorization', `Bearer ${pinnedSessionToken}`)
      .send({ port: 54321 })
      .expect(200);

    expect(res.body.orgSlug).toBe('oidc-cli-org');

    const { payload } = await jwtVerify(res.body.accessToken, secret);
    expect(payload['amr']).toBe('tenant_oidc');
    expect(payload['tid']).toBe(org.id);
  });
});
