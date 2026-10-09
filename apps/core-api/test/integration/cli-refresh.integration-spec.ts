// cli-refresh.integration-spec.ts — feature 104, T013/T014/T018/T019.
//
// Full lifecycle against a real Postgres: mint (via cli-handoff) → refresh →
// use the new access token → rotation → replay detection revokes the whole
// chain → cli-logout revokes it explicitly.
//
// ONE onboarded account for the whole file, deliberately — see feature 103's
// api-keys.integration-spec.ts header for why (`POST /auth/register` is
// throttled to 5/15min per IP and every supertest call here shares one IP).
//
// One stack per spec file; see the note in `tenant-idp-secret.integration-spec.ts`.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('CLI session refresh — full lifecycle (feature 104)', () => {
  let stack: IntegrationStack;
  let server: Server;
  let sessionToken: string;

  beforeAll(async () => {
    delete process.env['TENANT_IDP_ENABLED'];
    // This suite proves reuse detection itself, replaying a token moments
    // after it rotated; the retry grace window (session-refresh's suite
    // covers it) would read those replays as retries.
    process.env['CLI_REFRESH_REUSE_GRACE_SECONDS'] = '0';
    stack = await startStack();
    server = stack.app.getHttpServer();
    sessionToken = await onboardUser(stack.app, 'cli-refresh-104@example.com');
  }, 300_000);

  afterAll(async () => {
    delete process.env['CLI_REFRESH_REUSE_GRACE_SECONDS'];
    await stack?.stop();
  }, 60_000);

  it('cli-handoff mints a refresh token alongside the access token (FR-001)', async () => {
    const handoff = await request(server)
      .post('/auth/cli-handoff')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ port: 54321 })
      .expect(200);

    expect(typeof handoff.body.refreshToken).toBe('string');
    expect(handoff.body.refreshToken).toMatch(/^lf_refresh_/);
  });

  it('refreshes to a new access token that works, with a rotated refresh token (US1, quickstart §1)', async () => {
    const handoff = await request(server)
      .post('/auth/cli-handoff')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ port: 54321 })
      .expect(200);

    const refreshed = await request(server)
      .post('/auth/cli-refresh')
      .send({ refreshToken: handoff.body.refreshToken })
      .expect(200);

    expect(typeof refreshed.body.accessToken).toBe('string');
    expect(refreshed.body.refreshToken).not.toBe(handoff.body.refreshToken);

    // The new access token actually works.
    await request(server)
      .get('/me')
      .set('Authorization', `Bearer ${refreshed.body.accessToken}`)
      .expect(200);
  });

  it('the old refresh token stops working the instant a new one is issued (rotation)', async () => {
    const handoff = await request(server)
      .post('/auth/cli-handoff')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ port: 54321 })
      .expect(200);

    await request(server)
      .post('/auth/cli-refresh')
      .send({ refreshToken: handoff.body.refreshToken })
      .expect(200);

    await request(server)
      .post('/auth/cli-refresh')
      .send({ refreshToken: handoff.body.refreshToken })
      .expect(401);
  });

  it('replaying a rotated-away-from token is refused AND revokes the whole chain, including the current valid token (US2, SC-002)', async () => {
    const handoff = await request(server)
      .post('/auth/cli-handoff')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ port: 54321 })
      .expect(200);
    const oldToken = handoff.body.refreshToken as string;

    const rotated = await request(server)
      .post('/auth/cli-refresh')
      .send({ refreshToken: oldToken })
      .expect(200);
    const currentToken = rotated.body.refreshToken as string;

    // Replay the OLD (already-superseded) token.
    await request(server).post('/auth/cli-refresh').send({ refreshToken: oldToken }).expect(401);

    // The otherwise-still-valid CURRENT token from that same refresh is now dead too.
    await request(server)
      .post('/auth/cli-refresh')
      .send({ refreshToken: currentToken })
      .expect(401);
  });

  it("a replayed token's refusal is byte-identical to an unknown token's refusal (FR-011)", async () => {
    const neverIssued = await request(server)
      .post('/auth/cli-refresh')
      .send({ refreshToken: 'lf_refresh_' + 'f'.repeat(64) });

    const handoff = await request(server)
      .post('/auth/cli-handoff')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ port: 54321 })
      .expect(200);
    await request(server)
      .post('/auth/cli-refresh')
      .send({ refreshToken: handoff.body.refreshToken })
      .expect(200);
    const replayed = await request(server)
      .post('/auth/cli-refresh')
      .send({ refreshToken: handoff.body.refreshToken }); // now stale

    expect(replayed.status).toBe(neverIssued.status);
    expect(replayed.body).toEqual(neverIssued.body);
  });

  it('a missing or malformed refreshToken is refused with the uniform shape (FR-011)', async () => {
    await request(server).post('/auth/cli-refresh').send({}).expect(401);
    await request(server).post('/auth/cli-refresh').send({ refreshToken: 123 }).expect(401);
  });

  it('cli-logout revokes the chain server-side — a subsequent refresh fails (FR-008)', async () => {
    const handoff = await request(server)
      .post('/auth/cli-handoff')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ port: 54321 })
      .expect(200);

    await request(server)
      .post('/auth/cli-logout')
      .send({ refreshToken: handoff.body.refreshToken })
      .expect(204);

    await request(server)
      .post('/auth/cli-refresh')
      .send({ refreshToken: handoff.body.refreshToken })
      .expect(401);
  });

  it('cli-logout is silent on an unknown token (RFC 7009 convention)', async () => {
    await request(server)
      .post('/auth/cli-logout')
      .send({ refreshToken: 'lf_refresh_' + 'e'.repeat(64) })
      .expect(204);
  });

  it('mint, refresh, reuse-detected revocation, and explicit logout each produce their own audit record (FR-009, T025)', async () => {
    const handoff = await request(server)
      .post('/auth/cli-handoff')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ port: 54321 })
      .expect(200);

    await request(server)
      .post('/auth/cli-refresh')
      .send({ refreshToken: handoff.body.refreshToken })
      .expect(200);

    // Replay the now-superseded token to trigger reuse-detection revocation.
    await request(server)
      .post('/auth/cli-refresh')
      .send({ refreshToken: handoff.body.refreshToken })
      .expect(401);

    // AuditInterceptor.persist() is fire-and-forget — give it a moment to land
    // (feature 103's api-keys.integration-spec.ts hit the exact same race).
    let actions: string[] = [];
    for (let attempt = 0; attempt < 10 && actions.length < 2; attempt += 1) {
      await new Promise((r) => setTimeout(r, 100));
      const entries = await stack.prisma.auditLogEntry.findMany({
        where: { action: { in: ['auth.cli_refresh', 'auth.cli_refresh_reused'] } },
        orderBy: { occurredAt: 'desc' },
        take: 5,
      });
      actions = entries.map((e) => e.action);
    }
    expect(actions).toEqual(expect.arrayContaining(['auth.cli_refresh', 'auth.cli_refresh_reused']));

    // Explicit logout produces its own action too.
    const secondHandoff = await request(server)
      .post('/auth/cli-handoff')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ port: 54321 })
      .expect(200);
    await request(server)
      .post('/auth/cli-logout')
      .send({ refreshToken: secondHandoff.body.refreshToken })
      .expect(204);

    let logoutEntries: unknown[] = [];
    for (let attempt = 0; attempt < 10 && logoutEntries.length === 0; attempt += 1) {
      await new Promise((r) => setTimeout(r, 100));
      logoutEntries = await stack.prisma.auditLogEntry.findMany({
        where: { action: 'auth.cli_logout' },
        take: 1,
      });
    }
    expect(logoutEntries.length).toBeGreaterThan(0);
  });
});
