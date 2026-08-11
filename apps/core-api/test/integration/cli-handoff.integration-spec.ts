// cli-handoff.integration-spec.ts — feature 103, T011. Feature 105 adds the
// poll-flow coverage below (US: Safari mixed-content fix).
//
// The regression this proves fixed (103): `POST /auth/cli-handoff` — the route
// the CLI's browser-handoff sign-in (`landfall login`) depends on — used to
// 404 whenever `TENANT_IDP_ENABLED` was unset (the default), because its
// owning controller was accidentally mounted behind that flag alongside
// genuinely federation-only admin routes. Confirmed live against
// api.landfalls.ai and api-dev.landfalls.ai on 2026-08-11; see
// cli-handoff.controller.ts.
//
// This spec runs with `TENANT_IDP_ENABLED` UNSET — the exact posture that was
// broken — and proves the full round trip: a signed-in native (password)
// session successfully mints a CLI-audience credential.
//
// One stack per spec file (both describe blocks below share it); see the
// note in `tenant-idp-secret.integration-spec.ts`.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('CLI browser-handoff (features 103, 105)', () => {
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

  describe('POST /auth/cli-handoff works with TENANT_IDP_ENABLED unset (feature 103)', () => {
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

    it('accepts a call with no port at all — a poll-only CLI never had a loopback listener to validate (feature 105)', async () => {
      const sessionToken = await onboardUser(stack.app, 'cli-handoff-noport-105@example.com');

      const res = await request(server)
        .post('/auth/cli-handoff')
        .set('Authorization', `Bearer ${sessionToken}`)
        .send({})
        .expect(200);

      expect(typeof res.body.accessToken).toBe('string');
      expect(res.body.port).toBeNull();
    });
  });

  // Feature 105: the Safari-mixed-content fix. The push flow above is
  // unaffected by any of this (proven by those specs still passing
  // unmodified) — this is a purely additive second path.
  //
  // ONE shared session for every test below (`/auth/register` is throttled
  // to 5/15min, and this file's first describe block already spends 3 of
  // those) — distinct nonces are what isolate each test's grant from the
  // others, not a fresh registration.
  describe('POST /auth/cli-handoff/poll (feature 105 — the Safari mixed-content fix)', () => {
    let sessionToken: string;

    beforeAll(async () => {
      sessionToken = await onboardUser(stack.app, 'cli-poll-shared-105@example.com');
    });

    it('a nonce stored by cli-handoff is redeemable exactly once, over plain HTTPS, no session required', async () => {
      const nonce = 'poll-nonce-happy-path';

      await request(server)
        .post('/auth/cli-handoff')
        .set('Authorization', `Bearer ${sessionToken}`)
        .send({ nonce })
        .expect(200);

      // No Authorization header at all — the CLI holds only the nonce.
      const polled = await request(server)
        .post('/auth/cli-handoff/poll')
        .send({ nonce })
        .expect(200);
      expect(typeof polled.body.accessToken).toBe('string');
      expect(typeof polled.body.refreshToken).toBe('string');
    });

    it('is single-use: a second poll of the same nonce is a 404, not a second session', async () => {
      const nonce = 'poll-nonce-single-use';

      await request(server)
        .post('/auth/cli-handoff')
        .set('Authorization', `Bearer ${sessionToken}`)
        .send({ nonce })
        .expect(200);

      await request(server).post('/auth/cli-handoff/poll').send({ nonce }).expect(200);
      await request(server).post('/auth/cli-handoff/poll').send({ nonce }).expect(404);
    });

    it('an unknown nonce (never stored, or a typo) is a 404 — indistinguishable from "not yet"', async () => {
      await request(server)
        .post('/auth/cli-handoff/poll')
        .send({ nonce: 'never-issued-nonce' })
        .expect(404);
    });

    it('the push flow and the poll flow are independent: NOT sending a nonce to cli-handoff means nothing is pollable', async () => {
      await request(server)
        .post('/auth/cli-handoff')
        .set('Authorization', `Bearer ${sessionToken}`)
        .send({ port: 54321 }) // no nonce field at all
        .expect(200);

      await request(server)
        .post('/auth/cli-handoff/poll')
        .send({ nonce: 'a-nonce-that-was-never-sent-to-cli-handoff' })
        .expect(404);
    });
  });
});
