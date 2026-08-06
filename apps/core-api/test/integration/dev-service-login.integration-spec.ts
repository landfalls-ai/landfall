// dev-service-login.integration-spec.ts — issue #306, over real HTTP against
// the real app. Proves the wiring, not just the guard's pure logic (already
// covered in apps/core-api/src/auth/dev-service-login.guard.spec.ts):
//
//   - a bad service token ⇒ the generic rejection, no session minted.
//   - a correct token but a non-allow-listed email ⇒ the SAME generic
//     rejection.
//   - a correct token + an allow-listed, EXISTING user ⇒ a real, usable
//     session (same shape as /auth/login's).
//   - a correct token + an allow-listed email with NO matching user yet ⇒
//     the SAME generic rejection (there is no password to fall back on).
//
// The flag-OFF ⇒ 404 case lives in its own stack:
// dev-service-login-disabled.integration-spec.ts.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

const SERVICE_TOKEN = 'integration-test-dev-service-token';
const ALLOWED_EMAIL = 'jhonny-audit@example.com';
const ALLOWED_BUT_UNREGISTERED_EMAIL = 'other-allowed@example.com';
const NOT_ALLOWED_EMAIL = 'not-allow-listed@example.com';

describe('issue #306 — dev-only passwordless service-login (DEV_SERVICE_LOGIN_ENABLED=true)', () => {
  let stack: IntegrationStack;
  let server: Server;

  beforeAll(async () => {
    // Set BEFORE startStack: `DevServiceLoginModule.register()` reads these
    // at module-construction time, and AppConfigModule snapshots
    // process.env synchronously.
    process.env.DEV_SERVICE_LOGIN_ENABLED = 'true';
    process.env.DEV_SERVICE_LOGIN_TOKEN = SERVICE_TOKEN;
    process.env.DEV_SERVICE_LOGIN_ALLOWED_EMAILS = `${ALLOWED_EMAIL}, ${ALLOWED_BUT_UNREGISTERED_EMAIL}`;

    stack = await startStack();
    server = stack.app.getHttpServer() as Server;

    // The allow-listed email must already be a real, registered user —
    // this endpoint mints a session for an EXISTING user, it never creates
    // one.
    await onboardUser(stack.app, ALLOWED_EMAIL);
  }, 180_000);

  afterAll(async () => {
    delete process.env.DEV_SERVICE_LOGIN_ENABLED;
    delete process.env.DEV_SERVICE_LOGIN_TOKEN;
    delete process.env.DEV_SERVICE_LOGIN_ALLOWED_EMAILS;
    await stack?.stop();
  }, 60_000);

  it('rejects a missing/wrong service token with a generic body — no session minted', async () => {
    const missing = await request(server)
      .post('/auth/dev-service-session')
      .send({ email: ALLOWED_EMAIL })
      .expect(401);
    expect(missing.body).toEqual({ error: 'unauthorized' });

    const wrong = await request(server)
      .post('/auth/dev-service-session')
      .set('X-Service-Token', 'not-the-real-token')
      .send({ email: ALLOWED_EMAIL })
      .expect(401);
    expect(wrong.body).toEqual({ error: 'unauthorized' });
  });

  it('rejects a correct token but a non-allow-listed email with the SAME generic body', async () => {
    const res = await request(server)
      .post('/auth/dev-service-session')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({ email: NOT_ALLOWED_EMAIL })
      .expect(401);
    expect(res.body).toEqual({ error: 'unauthorized' });
  });

  it('rejects an allow-listed email with no matching user yet — the SAME generic body', async () => {
    const res = await request(server)
      .post('/auth/dev-service-session')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({ email: ALLOWED_BUT_UNREGISTERED_EMAIL })
      .expect(401);
    expect(res.body).toEqual({ error: 'unauthorized' });
  });

  it('mints a valid, immediately-usable session for a correct token + allow-listed existing user', async () => {
    const res = await request(server)
      .post('/auth/dev-service-session')
      .set('X-Service-Token', SERVICE_TOKEN)
      .send({ email: ALLOWED_EMAIL })
      .expect(200);

    expect(res.body.accessToken).toBeDefined();
    expect(res.body.user.email).toBe(ALLOWED_EMAIL);

    // Prove the token is real by using it, exactly like auth.integration-spec.ts
    // does for a password-minted session.
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${res.body.accessToken}`)
      .send({ name: 'Dev Service Login Org', slug: 'dev-service-login-org' })
      .expect(201);
  });
});
