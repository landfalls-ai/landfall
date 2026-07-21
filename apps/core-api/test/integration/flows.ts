// Reusable HTTP flows shared across the integration specs.

import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { readTokenFromEmail } from './mailhog';

/**
 * Drive the full magic-link onboarding for `email` and return the resulting
 * native session token: request link (202) → read token from MailHog → verify
 * (200) → `accessToken`.
 */
export async function onboardUser(
  app: INestApplication,
  mailhogApiUrl: string,
  email: string,
): Promise<string> {
  const server = app.getHttpServer();

  await request(server)
    .post('/onboarding/magic-link')
    .send({ email })
    .expect(202);

  const token = await readTokenFromEmail(mailhogApiUrl, email);

  const verify = await request(server)
    .post('/onboarding/verify')
    .send({ token })
    .expect(200);

  const accessToken = verify.body.accessToken as string;
  if (!accessToken) {
    throw new Error(`verify did not return an accessToken for ${email}`);
  }
  return accessToken;
}
