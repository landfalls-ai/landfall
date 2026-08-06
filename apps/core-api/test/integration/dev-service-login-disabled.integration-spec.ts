// dev-service-login-disabled.integration-spec.ts — issue #306.
//
// The default-OFF posture proven over real HTTP: with DEV_SERVICE_LOGIN_ENABLED
// unset, the route does not exist at all (404), not a 401/403 from a guard
// that could be misconfigured. Kept in its own stack (see
// dev-service-login.integration-spec.ts for the enabled-flag scenarios) —
// same "one stack per file" shape as the selfmon-* integration specs.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';

describe('issue #306 — DEV_SERVICE_LOGIN_ENABLED unset (default OFF)', () => {
  let stack: IntegrationStack;
  let server: Server;

  beforeAll(async () => {
    delete process.env.DEV_SERVICE_LOGIN_ENABLED;
    delete process.env.DEV_SERVICE_LOGIN_TOKEN;
    delete process.env.DEV_SERVICE_LOGIN_ALLOWED_EMAILS;
    stack = await startStack();
    server = stack.app.getHttpServer() as Server;
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('the route does not exist at all', async () => {
    await request(server)
      .post('/auth/dev-service-session')
      .set('X-Service-Token', 'anything')
      .send({ email: 'jhonny@landfalls.ai' })
      .expect(404);
  });
});
