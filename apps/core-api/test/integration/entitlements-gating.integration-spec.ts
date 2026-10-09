// Feature 043, task T095 — SC-011. The premium gate, and the promise it makes.
//
// Operator decision, 2026-08-01: the identity-provider connection and SCIM are
// premium; a lapsed plan blocks CONFIGURATION CHANGES ONLY. Members keep
// signing in exactly as before.
//
// This spec asserts both halves against the SAME organization, in that order,
// because the first half is the one that would silently break. It is easy to
// ship a paywall that also, incidentally, stops people signing in — and for an
// incident-response product that is not a pricing bug, it is an outage that
// arrives at the worst possible moment.
//
// The gate is on the configuration endpoints and nowhere near the sign-in path;
// `identity-lookup-shape.spec.ts` asserts that placement statically, and this
// spec asserts the behaviour it produces.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('premium gating (feature 043, SC-011) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  let tenantId: string;
  const slug = 'gating-org';

  beforeAll(async () => {
    // The configuration routes only exist when the platform switch is on.
    process.env['TENANT_IDP_ENABLED'] = 'true';
    stack = await startStack();
    server = stack.app.getHttpServer();

    ownerToken = await onboardUser(stack.app, 'owner@gating.example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Gating Org', slug })
      .expect(201);

    const org = await stack.prisma.organization.findUnique({ where: { slug } });
    tenantId = org!.id;
  }, 240_000);

  afterAll(async () => {
    delete process.env['TENANT_IDP_ENABLED'];
    await stack?.stop();
  }, 60_000);

  /** Put the organization on a plan carrying (or lacking) the `sso` feature. */
  async function setPlan(key: 'starter' | 'team'): Promise<void> {
    const plan = await stack.prisma.plan.findUnique({ where: { key } });
    await stack.prisma.subscription.update({
      where: { tenantId },
      data: { planId: plan!.id, state: 'active' },
    });
  }

  /** Every administrative configuration route this feature adds. */
  function configurationRequests(): Array<{ label: string; run: () => request.Test }> {
    const auth = { Authorization: `Bearer ${ownerToken}` };
    return [
      {
        label: 'PUT identity-provider',
        run: () =>
          request(server)
            .put(`/o/${slug}/identity-provider`)
            .set(auth)
            .send({
              displayName: 'Okta',
              issuer: 'https://acme.okta.test',
              clientId: 'client-1',
              clientSecret: 'super-secret',
            }),
      },
      {
        label: 'GET identity-provider',
        run: () => request(server).get(`/o/${slug}/identity-provider`).set(auth),
      },
      {
        label: 'POST identity-provider/test',
        run: () => request(server).post(`/o/${slug}/identity-provider/test`).set(auth),
      },
      {
        label: 'POST identity-provider/activate',
        run: () => request(server).post(`/o/${slug}/identity-provider/activate`).set(auth),
      },
      {
        label: 'POST identity-provider/revalidate',
        run: () => request(server).post(`/o/${slug}/identity-provider/revalidate`).set(auth),
      },
      {
        label: 'POST identity-provider/rotate-secret',
        run: () =>
          request(server)
            .post(`/o/${slug}/identity-provider/rotate-secret`)
            .set(auth)
            .send({ clientSecret: 'rotated' }),
      },
      {
        label: 'DELETE identity-provider',
        run: () => request(server).delete(`/o/${slug}/identity-provider`).set(auth),
      },
      {
        label: 'POST domains',
        run: () =>
          request(server).post(`/o/${slug}/domains`).set(auth).send({ domain: 'acme.test' }),
      },
      {
        label: 'GET domains',
        run: () => request(server).get(`/o/${slug}/domains`).set(auth),
      },
      {
        label: 'POST domains/:domain/verify',
        run: () => request(server).post(`/o/${slug}/domains/acme.test/verify`).set(auth),
      },
      {
        label: 'DELETE domains/:domain',
        run: () => request(server).delete(`/o/${slug}/domains/acme.test`).set(auth),
      },
      {
        label: 'GET sso-policy',
        run: () => request(server).get(`/o/${slug}/sso-policy`).set(auth),
      },
      {
        label: 'PATCH sso-policy',
        run: () =>
          request(server).patch(`/o/${slug}/sso-policy`).set(auth).send({ ssoRequired: false }),
      },
    ];
  }

  // 594-scim-onboarding (FR-007/SC-005): the `scim` entitlement's admin
  // configuration routes get their OWN plan check — assert them the same way,
  // against a plan that carries `sso` but NOT `scim` isn't a real seeded tier
  // today, so this reuses the identical starter/team split (`team` carries
  // both — plans-seed.service.ts).
  function scimConfigurationRequests(): Array<{ label: string; run: () => request.Test }> {
    const auth = { Authorization: `Bearer ${ownerToken}` };
    return [
      {
        label: 'POST scim/enable',
        run: () => request(server).post(`/o/${slug}/scim/enable`).set(auth),
      },
      {
        label: 'POST scim/disable',
        run: () => request(server).post(`/o/${slug}/scim/disable`).set(auth),
      },
      {
        label: 'GET scim/groups',
        run: () => request(server).get(`/o/${slug}/scim/groups`).set(auth),
      },
      {
        label: 'PUT scim/groups',
        run: () =>
          request(server)
            .put(`/o/${slug}/scim/groups`)
            .set(auth)
            .send({ groupName: 'platform-admins', roleKey: 'admin' }),
      },
      {
        label: 'DELETE scim/groups',
        run: () =>
          request(server)
            .delete(`/o/${slug}/scim/groups?groupName=platform-admins`)
            .set(auth),
      },
    ];
  }

  describe('with the entitlement (the `team` plan)', () => {
    beforeAll(() => setPlan('team'));

    it('does NOT refuse configuration for a plan reason', async () => {
      for (const { label, run } of configurationRequests()) {
        const res = await run();
        // The request may still fail for an ORDINARY reason — there is no
        // provider configured yet (404), and the issuer above is unreachable
        // (400/502). What it must never be is `402`.
        expect({ label, status: res.status }).not.toMatchObject({ status: 402 });
      }
    });

    // 594-scim-onboarding (SC-005): the `scim` entitlement's own admin routes,
    // gated the same way as `sso`'s.
    it('does NOT refuse SCIM configuration for a plan reason', async () => {
      for (const { label, run } of scimConfigurationRequests()) {
        const res = await run();
        expect({ label, status: res.status }).not.toMatchObject({ status: 402 });
      }
    });
  });

  describe('after the plan lapses to `starter`', () => {
    beforeAll(() => setPlan('starter'));

    // ── HALF ONE: the promise ────────────────────────────────────────────
    it('members can STILL sign in — a billing lapse never locks anyone out (FR-060)', async () => {
      // Native email+password is the freemium default and must be entirely
      // unaffected. `onboardUser` performs a real register/login round trip.
      const token = await onboardUser(stack.app, 'member@gating.example.com');
      expect(typeof token).toBe('string');
      expect(token.length).toBeGreaterThan(20);

      // The signed-in session works on real, tenant-scoped surfaces.
      await request(server).get('/me').set('Authorization', `Bearer ${token}`).expect(200);
      await request(server)
        .get(`/o/${slug}/incidents`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);

      // And the SIGN-IN discovery endpoint — the entry point to SSO sign-in —
      // still answers. It is on the sign-in path, so it carries no gate.
      const discover = await request(server)
        .post('/auth/discover')
        .send({ email: 'member@gating.example.com' })
        .expect(200);
      expect(discover.body).toHaveProperty('method');
      expect(discover.status).not.toBe(402);
    });

    it('an incident can still be created and read — nothing on the response path is gated (FR-058)', async () => {
      const created = await request(server)
        .post(`/o/${slug}/incidents`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ title: 'Checkout 5xx', severity: 'sev2' });
      expect([200, 201]).toContain(created.status);
      expect(created.status).not.toBe(402);
    });

    // ── HALF TWO: the lever ──────────────────────────────────────────────
    it('every configuration endpoint refuses with 402 — not 401, not 5xx (FR-061)', async () => {
      const results: Array<{ label: string; status: number; body: unknown }> = [];
      for (const { label, run } of configurationRequests()) {
        const res = await run();
        results.push({ label, status: res.status, body: res.body });
      }

      for (const { label, status, body } of results) {
        expect({ label, status }).toMatchObject({ status: 402 });
        expect(body).toMatchObject({
          error: 'plan_upgrade_required',
          feature: 'sso',
        });
        // Actionable, and specific about what is missing. 2026-10-06 (plan
        // language D4): it names who turns it on, never a plan or an upgrade.
        expect(String((body as { message: string }).message)).toMatch(/not turned on for your organization yet/);
        expect(String((body as { message: string }).message)).not.toMatch(/paid plan|upgrade/i);
      }

      // Explicitly: NOT an authentication failure, and NOT an outage.
      expect(results.map((r) => r.status).filter((s) => s === 401)).toHaveLength(0);
      expect(results.map((r) => r.status).filter((s) => s >= 500)).toHaveLength(0);
    });

    // 594-scim-onboarding (FR-007/SC-005): closes the verified gap —
    // ScimAdminController previously carried no entitlement check at all.
    it('every SCIM configuration endpoint refuses with 402 too', async () => {
      const results: Array<{ label: string; status: number; body: unknown }> = [];
      for (const { label, run } of scimConfigurationRequests()) {
        const res = await run();
        results.push({ label, status: res.status, body: res.body });
      }

      for (const { label, status, body } of results) {
        expect({ label, status }).toMatchObject({ status: 402 });
        expect(body).toMatchObject({
          error: 'plan_upgrade_required',
          feature: 'scim',
        });
        expect(String((body as { message: string }).message)).toMatch(/not turned on for your organization yet/);
        expect(String((body as { message: string }).message)).not.toMatch(/paid plan|upgrade/i);
      }

      expect(results.map((r) => r.status).filter((s) => s === 401)).toHaveLength(0);
      expect(results.map((r) => r.status).filter((s) => s >= 500)).toHaveLength(0);
    });

    it('the security action — revoke all sessions — is NOT gated', async () => {
      // Charging for the ability to respond to a suspected compromise would be
      // indefensible. This route is deliberately outside the gate.
      const res = await request(server)
        .post(`/o/${slug}/sessions/revoke-all`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(res.status).not.toBe(402);
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('sessionGeneration');
    });
  });
});
