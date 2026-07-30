// Reusable HTTP flows shared across the integration specs.

import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

/** The fixed password every onboardUser()-created test account shares. */
const ONBOARD_PASSWORD = 'onboarded-test-account-password';

/**
 * Bootstrap a signed-in native account for `email` and return the resulting
 * session token. Uses native register (feature 037) — the general-purpose
 * magic-link sign-in this helper used before 037 no longer exists (magic
 * link is now incident-invite-only; see incident-share.integration-spec.ts).
 * Idempotent like the old magic-link upsert: register, and on a 409
 * (already registered by an earlier call in the same suite) fall back to
 * login — several specs call this twice for the same email expecting the
 * same account back.
 */
export async function onboardUser(app: INestApplication, email: string): Promise<string> {
  const server = app.getHttpServer();

  const register = await request(server)
    .post('/auth/register')
    .send({ email, password: ONBOARD_PASSWORD });

  const body =
    register.status === 409
      ? (
          await request(server)
            .post('/auth/login')
            .send({ email, password: ONBOARD_PASSWORD })
            .expect(200)
        ).body
      : register.body;

  const accessToken = body.accessToken as string;
  if (!accessToken) {
    throw new Error(`onboardUser did not return an accessToken for ${email}`);
  }
  return accessToken;
}
