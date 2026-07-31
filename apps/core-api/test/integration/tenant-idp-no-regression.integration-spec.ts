// Feature 043, task T091 — FR-045/FR-053: for an organization with NO provider,
// every pre-existing credential path behaves exactly as it did before this
// feature, with the platform switch both on and off.
//
// This is the freemium baseline the operator's packaging decision names:
// email+password, organization creation, password reset. None of it is gated,
// and none of it changed.
//
// One stack per spec file; see the note in `tenant-idp-secret.integration-spec.ts`.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('tenant IdP — the untouched paths still behave exactly as before (FR-045, T091)', () => {
  // Run with the platform switch ON — the novel state, and the one where a
  // regression could hide. The switch-OFF state needs no dedicated spec here:
  // it is the state every other integration suite in this directory already
  // runs in, so the whole 52-suite run IS the switch-off assertion.
  //
  // Only ONE stack per spec file: `bootstrap.ts` snapshots `process.env` into
  // `AppConfigModule` the first time `AppModule` is required, and that require
  // is cached — so a second `startStack()` here would boot an app still
  // pointed at the first stack's stopped containers. (Observed as a
  // `NatsError: CONNECTION_REFUSED` when this spec first tried to loop over
  // both switch states in one file.)
  {
    const enabled = 'true' as const;
    describe(`with TENANT_IDP_ENABLED=${enabled}`, () => {
      let stack: IntegrationStack;
      let server: Server;
      const slug = `plain-org-${enabled}`;

      beforeAll(async () => {
        process.env['TENANT_IDP_ENABLED'] = enabled;
        stack = await startStack();
        server = stack.app.getHttpServer();
      }, 300_000);

      afterAll(async () => {
        delete process.env['TENANT_IDP_ENABLED'];
        await stack?.stop();
      }, 60_000);

      it('email+password registration and login work, and issue a usable session', async () => {
        const email = `plain-${enabled}@example.com`;
        const registered = await request(server)
          .post('/auth/register')
          .send({ email, password: 'a-perfectly-ordinary-password' })
          .expect(201);
        expect(registered.body.accessToken).toBeTruthy();

        const loggedIn = await request(server)
          .post('/auth/login')
          .send({ email, password: 'a-perfectly-ordinary-password' })
          .expect(200);
        expect(loggedIn.body.accessToken).toBeTruthy();

        await request(server)
          .get('/me')
          .set('Authorization', `Bearer ${loggedIn.body.accessToken}`)
          .expect(200);
      });

      it('the dual-write recorded a UserIdentity alongside the legacy column', async () => {
        const user = await stack.prisma.user.findUniqueOrThrow({
          where: { email: `plain-${enabled}@example.com` },
        });
        const identities = await stack.prisma.userIdentity.findMany({
          where: { userId: user.id },
        });
        expect(identities).toHaveLength(1);
        expect(identities[0]).toMatchObject({
          provider: 'native',
          issuer: 'landfall-core',
          subject: user.keycloakSub,
          tenantId: null,
        });
      });

      it('a wrong password is still refused, and organization creation still works', async () => {
        await request(server)
          .post('/auth/login')
          .send({ email: `plain-${enabled}@example.com`, password: 'wrong' })
          .expect(401);

        const token = await onboardUser(stack.app, `founder-${enabled}@example.com`);
        await request(server)
          .post('/onboarding/organizations')
          .set('Authorization', `Bearer ${token}`)
          .send({ name: 'Plain Org', slug })
          .expect(201);
      });

      it('password reset still issues a request without disclosing account existence', async () => {
        for (const email of [`plain-${enabled}@example.com`, 'nobody-at-all@example.com']) {
          const res = await request(server).post('/auth/password-reset').send({ email });
          expect([200, 202, 204]).toContain(res.status);
        }
      });

      it('domain discovery answers `password` for an org with no provider', async () => {
        const res = await request(server)
          .post('/auth/discover')
          .send({ email: `plain-${enabled}@example.com` })
          .expect(200);
        expect(res.body).toEqual({ method: 'password' });
      });
    });
  }
});
