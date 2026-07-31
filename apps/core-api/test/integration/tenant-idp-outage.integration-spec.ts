// Feature 043, task T090 — SC-004: an IdP outage fails NEW sign-ins closed for
// ONE organization, leaves already-issued sessions working, and is invisible to
// every other organization.
//
// This is the property that justifies the relying-party design (research
// Decision 1) — under direct-bearer, an IdP outage would break every in-flight
// API call rather than only new sign-ins — and nothing else in the suite
// asserted it.
//
// One stack per spec file; see the note in `tenant-idp-secret.integration-spec.ts`.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('tenant IdP — fail closed on an IdP outage (feature 043, SC-004, T090)', () => {
  let stack: IntegrationStack;
  let server: Server;
  let tokenA: string;
  let tokenB: string;
  const slugA = 'outage-org-a';
  const slugB = 'outage-org-b';

  beforeAll(async () => {
    process.env['TENANT_IDP_ENABLED'] = 'true';
    stack = await startStack();
    server = stack.app.getHttpServer();

    for (const [slug, key] of [
      [slugA, 'a'],
      [slugB, 'b'],
    ] as const) {
      const token = await onboardUser(stack.app, `owner-${key}@outage.example.com`);
      if (key === 'a') tokenA = token;
      else tokenB = token;
      await request(server)
        .post('/onboarding/organizations')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: `Outage ${key}`, slug })
        .expect(201);
    }

    // Org A's provider points at an unreachable issuer — a total outage.
    const orgA = await stack.prisma.organization.findUniqueOrThrow({ where: { slug: slugA } });
    const userA = await stack.prisma.user.findUniqueOrThrow({
      where: { email: 'owner-a@outage.example.com' },
    });
    await stack.prisma.tenantIdentityProvider.create({
      data: {
        tenantId: orgA.id,
        displayName: 'Broken IdP',
        issuer: 'https://down.provider.invalid',
        clientId: 'client-a',
        clientSecretRef: `landfall/tenants/${orgA.id}/idp/a`,
        scopes: ['openid'],
        discoveredMetadata: {
          issuer: 'https://down.provider.invalid',
          authorizationEndpoint: 'https://down.provider.invalid/authorize',
          tokenEndpoint: 'https://down.provider.invalid/token',
          jwksUri: 'https://down.provider.invalid/jwks',
          userinfoEndpoint: null,
          endSessionEndpoint: null,
          idTokenSigningAlgValues: ['RS256'],
          scopesSupported: [],
          resolvedAt: new Date().toISOString(),
        },
        status: 'active',
        createdByUserId: userA.id,
      },
    });
  }, 300_000);

  afterAll(async () => {
    delete process.env['TENANT_IDP_ENABLED'];
    await stack?.stop();
  }, 60_000);

  it('a NEW sign-in for the affected org fails — and fails CLOSED, never open', async () => {
    // `start` itself succeeds: it builds the authorization URL from cached
    // metadata and makes no network call (FR-023), which is deliberate — the
    // provider being down must not make Landfall's own endpoint hang.
    const start = await request(server).get(`/o/${slugA}/auth/sso/start`);
    expect(start.status).toBe(302);

    // The CALLBACK is where the provider is actually reached, and where the
    // outage surfaces. Whatever the failure, no session is issued.
    const state = new URL(start.headers['location']).searchParams.get('state');
    const callback = await request(server).get(
      `/o/${slugA}/auth/sso/callback?code=abc&state=${state}`,
    );
    expect([401, 502]).toContain(callback.status);
    expect(JSON.stringify(callback.body)).not.toContain('accessToken');
  });

  it('a session ALREADY ISSUED to the affected org keeps working until it expires', async () => {
    // This is the property the relying-party design buys, and the reason the
    // customer's IdP is deliberately not on the request path: an IdP outage
    // prevents NEW sign-ins rather than breaking every in-flight API call.
    await request(server)
      .get(`/o/${slugA}/incidents`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    await request(server).get('/me').set('Authorization', `Bearer ${tokenA}`).expect(200);
  });

  it('the OTHER organization is entirely unaffected', async () => {
    await request(server)
      .get(`/o/${slugB}/incidents`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);
    const created = await request(server)
      .post(`/o/${slugB}/incidents`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ title: 'Unrelated', severity: 'sev3' });
    expect([200, 201]).toContain(created.status);
    // And org B can still complete a fresh password sign-in.
    const fresh = await onboardUser(stack.app, 'member-b@outage.example.com');
    await request(server).get('/me').set('Authorization', `Bearer ${fresh}`).expect(200);
  });
});
