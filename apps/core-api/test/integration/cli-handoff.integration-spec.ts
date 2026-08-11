// cli-handoff.integration-spec.ts — feature 103, T011.
//
// The regression this proves fixed: `POST /auth/cli-handoff` — the route the
// CLI's browser-handoff sign-in (`landfall login`) depends on — used to 404
// whenever `TENANT_IDP_ENABLED` was unset (the default), because its owning
// controller was accidentally mounted behind that flag alongside genuinely
// federation-only admin routes. Confirmed live against api.landfalls.ai and
// api-dev.landfalls.ai on 2026-08-11; see cli-handoff.controller.ts.
//
// This spec runs with `TENANT_IDP_ENABLED` UNSET — the exact posture that was
// broken — and proves the full round trip: a signed-in native (password)
// session successfully mints a CLI-audience credential.
//
// One stack per spec file; see the note in `tenant-idp-secret.integration-spec.ts`.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('POST /auth/cli-handoff works with TENANT_IDP_ENABLED unset (feature 103)', () => {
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

  it('mints a CLI-audience credential from an already-authenticated native session', async () => {
    const sessionToken = await onboardUser(stack.app, 'cli-handoff-103@example.com');

    const res = await request(server)
      .post('/auth/cli-handoff')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ port: 54321 })
      .expect(200);

    expect(typeof res.body.accessToken).toBe('string');
    expect(res.body.accessToken.length).toBeGreaterThan(0);
    expect(res.body.port).toBe(54321);
  });

  it('rejects an unauthenticated call the same way any other protected route does', async () => {
    const res = await request(server).post('/auth/cli-handoff').send({ port: 54321 });
    expect(res.status).toBe(401);
  });

  it('rejects an out-of-range port rather than minting a credential for nowhere', async () => {
    const sessionToken = await onboardUser(stack.app, 'cli-handoff-badport-103@example.com');

    await request(server)
      .post('/auth/cli-handoff')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ port: 80 })
      .expect(401);
  });

  it('the sibling federation-only routes stay 404 while this one works — proving the split, not a blanket unlock', async () => {
    // `TenantAuthController`'s own routes are still correctly gated: this is
    // the assertion that distinguishes "the bug is fixed" from "the flag was
    // accidentally removed entirely."
    await request(server)
      .get('/o/some-org/auth/sso/start')
      .expect(404);
  });
});
