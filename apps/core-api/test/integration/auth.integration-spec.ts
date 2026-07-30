// Feature 037 (US1/US2) — native email+password register/login integration:
// registration signs in immediately, duplicate registration is rejected,
// login succeeds/fails as expected, and failures never reveal account
// existence (FR-002/FR-004).

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';

const PASSWORD = 'correct-horse-battery-staple';

describe('auth (US1/US2) integration', () => {
  let stack: IntegrationStack;
  let server: Server;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('registers a new account and returns an immediately-usable session', async () => {
    const res = await request(server)
      .post('/auth/register')
      .send({ email: 'reg-a@example.com', password: PASSWORD })
      .expect(201);

    expect(res.body.accessToken).toBeDefined();
    expect(res.body.user.email).toBe('reg-a@example.com');

    // The returned session is immediately usable (create the first org).
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${res.body.accessToken}`)
      .send({ name: 'Reg A Org', slug: 'reg-a-org' })
      .expect(201);
  });

  it('rejects registering an already-registered email', async () => {
    await request(server)
      .post('/auth/register')
      .send({ email: 'reg-dup@example.com', password: PASSWORD })
      .expect(201);

    await request(server)
      .post('/auth/register')
      .send({ email: 'reg-dup@example.com', password: PASSWORD })
      .expect(409);
  });

  it('rejects a password below the minimum length', async () => {
    await request(server)
      .post('/auth/register')
      .send({ email: 'reg-weak@example.com', password: 'tooshort' })
      .expect(400);
  });

  // Shares a single registration across correct/incorrect/unregistered login
  // scenarios — /auth/register is IP-throttled (5/15min, see the two tests
  // above), so this file must not exceed 5 register calls total.
  it('signs in with correct credentials; rejects wrong password and unregistered email identically', async () => {
    await request(server)
      .post('/auth/register')
      .send({ email: 'login-a@example.com', password: PASSWORD })
      .expect(201);

    const ok = await request(server)
      .post('/auth/login')
      .send({ email: 'login-a@example.com', password: PASSWORD })
      .expect(200);
    expect(ok.body.accessToken).toBeDefined();
    expect(ok.body.user.email).toBe('login-a@example.com');

    const wrongPassword = await request(server)
      .post('/auth/login')
      .send({ email: 'login-a@example.com', password: 'wrong-password-entirely' })
      .expect(401);
    expect(wrongPassword.body.message).not.toMatch(/exist|found|register/i);

    const unregistered = await request(server)
      .post('/auth/login')
      .send({ email: 'never-registered@example.com', password: PASSWORD })
      .expect(401);
    expect(unregistered.body.message).not.toMatch(/exist|found|register/i);
  });
});
