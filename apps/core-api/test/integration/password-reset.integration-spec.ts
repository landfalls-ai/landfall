// Feature 037 (US5) — self-serve password reset: issuance, successful reset
// (old password stops working), single-use rejection, and non-enumerable
// response for an unregistered email (no email actually sent).

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { readUrlParamFromEmail } from './mailhog';

const OLD_PASSWORD = 'correct-horse-battery-staple';
const NEW_PASSWORD = 'new-correct-horse-battery-staple';

describe('password reset (US5) integration', () => {
  let stack: IntegrationStack;
  let server: Server;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('issues a reset link, resets the password, and invalidates the old one', async () => {
    await request(server)
      .post('/auth/register')
      .send({ email: 'reset-a@example.com', password: OLD_PASSWORD })
      .expect(201);

    await request(server)
      .post('/auth/password-reset')
      .send({ email: 'reset-a@example.com' })
      .expect(202);

    const token = await readUrlParamFromEmail(
      stack.mailhogApiUrl,
      'reset-a@example.com',
      'Reset your Landfall password',
      'token',
    );

    const confirmed = await request(server)
      .post('/auth/password-reset/confirm')
      .send({ token, password: NEW_PASSWORD })
      .expect(200);
    expect(confirmed.body.accessToken).toBeDefined();

    // Reusing the same reset token is rejected.
    await request(server)
      .post('/auth/password-reset/confirm')
      .send({ token, password: 'yet-another-password-value' })
      .expect(410);

    // Old password no longer works; new one does.
    await request(server)
      .post('/auth/login')
      .send({ email: 'reset-a@example.com', password: OLD_PASSWORD })
      .expect(401);
    await request(server)
      .post('/auth/login')
      .send({ email: 'reset-a@example.com', password: NEW_PASSWORD })
      .expect(200);
  });

  it('responds identically for an unregistered email and sends no mail', async () => {
    await request(server)
      .post('/auth/password-reset')
      .send({ email: 'never-registered-reset@example.com' })
      .expect(202);

    const res = await fetch(`${stack.mailhogApiUrl}/api/v2/messages`);
    const data = (await res.json()) as {
      items: Array<{ To: Array<{ Mailbox: string; Domain: string }> }>;
    };
    const sentToUnregistered = data.items.some((m) =>
      m.To.some((t) => `${t.Mailbox}@${t.Domain}` === 'never-registered-reset@example.com'),
    );
    expect(sentToUnregistered).toBe(false);
  });
});
