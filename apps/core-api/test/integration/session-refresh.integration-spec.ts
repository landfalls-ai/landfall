// session-refresh.integration-spec.ts — feature 114.
//
// Full lifecycle against a real Postgres for the WEB SPA's own silent-refresh
// endpoints, mirroring cli-refresh.integration-spec.ts's structure exactly —
// both routes delegate 100% of their logic to the same already-audited
// CliRefreshService, so this file exists to prove the NEW CALLERS (register/
// login minting a refresh token, /auth/session-refresh, /auth/session-revoke)
// wire into that mechanism correctly, not to re-prove the mechanism itself
// (rotation, reuse-detection, org-revocation are already proven by
// cli-refresh.integration-spec.ts / cli-refresh-org-revocation.integration-spec.ts
// against the identical underlying table).
//
// One stack per spec file; see the note in tenant-idp-secret.integration-spec.ts.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';

const PASSWORD = 'Sess10n-Refresh-114!';

describe('Web session silent refresh — full lifecycle (feature 114)', () => {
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

  it('register mints a refresh token alongside the access token (FR-001)', async () => {
    const res = await request(server)
      .post('/auth/register')
      .send({ email: 'session-refresh-114-a@example.com', password: PASSWORD })
      .expect(201);

    expect(typeof res.body.accessToken).toBe('string');
    expect(typeof res.body.refreshToken).toBe('string');
    expect(res.body.refreshToken).toMatch(/^lf_refresh_/);
  });

  it('login mints a refresh token too (FR-001, FR-003 — every native path)', async () => {
    await request(server)
      .post('/auth/register')
      .send({ email: 'session-refresh-114-b@example.com', password: PASSWORD })
      .expect(201);

    const res = await request(server)
      .post('/auth/login')
      .send({ email: 'session-refresh-114-b@example.com', password: PASSWORD })
      .expect(200);

    expect(typeof res.body.refreshToken).toBe('string');
  });

  it('/auth/session-refresh exchanges it for a fresh, working access token, with a rotated refresh token', async () => {
    const register = await request(server)
      .post('/auth/register')
      .send({ email: 'session-refresh-114-c@example.com', password: PASSWORD })
      .expect(201);

    const refreshed = await request(server)
      .post('/auth/session-refresh')
      .send({ refreshToken: register.body.refreshToken })
      .expect(200);

    expect(typeof refreshed.body.accessToken).toBe('string');
    expect(refreshed.body.refreshToken).not.toBe(register.body.refreshToken);

    await request(server)
      .get('/me')
      .set('Authorization', `Bearer ${refreshed.body.accessToken}`)
      .expect(200);
  });

  it('replaying an already-rotated-away-from token is refused AND revokes the whole chain (SC-003)', async () => {
    const register = await request(server)
      .post('/auth/register')
      .send({ email: 'session-refresh-114-d@example.com', password: PASSWORD })
      .expect(201);
    const oldToken = register.body.refreshToken as string;

    const rotated = await request(server)
      .post('/auth/session-refresh')
      .send({ refreshToken: oldToken })
      .expect(200);
    const currentToken = rotated.body.refreshToken as string;

    await request(server).post('/auth/session-refresh').send({ refreshToken: oldToken }).expect(401);
    await request(server)
      .post('/auth/session-refresh')
      .send({ refreshToken: currentToken })
      .expect(401);
  });

  it('a missing or malformed refreshToken is refused with the uniform shape', async () => {
    await request(server).post('/auth/session-refresh').send({}).expect(401);
    await request(server).post('/auth/session-refresh').send({ refreshToken: 123 }).expect(401);
  });

  it('/auth/session-revoke revokes the chain server-side — a subsequent refresh fails (SC-004)', async () => {
    const register = await request(server)
      .post('/auth/register')
      .send({ email: 'session-refresh-114-e@example.com', password: PASSWORD })
      .expect(201);

    await request(server)
      .post('/auth/session-revoke')
      .send({ refreshToken: register.body.refreshToken })
      .expect(204);

    await request(server)
      .post('/auth/session-refresh')
      .send({ refreshToken: register.body.refreshToken })
      .expect(401);
  });

  it('/auth/session-revoke is silent on an unknown token (RFC 7009 convention, matches cli-logout)', async () => {
    await request(server)
      .post('/auth/session-revoke')
      .send({ refreshToken: 'lf_refresh_' + 'e'.repeat(64) })
      .expect(204);
  });

  // SC-005 (zero regression to the CLI's own refresh flow) is proven by
  // re-running cli-refresh.integration-spec.ts / cli-refresh-org-revocation
  // .integration-spec.ts unmodified, not by re-testing rotation semantics a
  // second time here — see tasks.md T031.
});
