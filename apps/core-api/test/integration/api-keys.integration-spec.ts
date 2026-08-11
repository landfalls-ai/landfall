// api-keys.integration-spec.ts — feature 103, T021-T023 (US2) + T029-T030 (US3).
//
// Full lifecycle against a real Postgres: create → authenticate a plain API
// call with ONLY the key (no session) → list → revoke → immediate refusal.
//
// ONE onboarded account for the whole file, deliberately: `POST /auth/register`
// is throttled to 5/15min per IP (auth.controller.ts), and every supertest call
// in this process shares one IP. A fresh ORGANIZATION per test that needs
// isolation is free (no such throttle on `/onboarding/organizations`) and is
// what actually provides isolation here — the account itself is incidental.
//
// One stack per spec file; see the note in `tenant-idp-secret.integration-spec.ts`.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

async function createOrg(server: Server, token: string, slug: string): Promise<void> {
  await request(server)
    .post('/onboarding/organizations')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: slug, slug })
    .expect(201);
}

describe('personal API keys — full lifecycle (feature 103)', () => {
  let stack: IntegrationStack;
  let server: Server;
  let sessionToken: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    sessionToken = await onboardUser(stack.app, 'apikey-103@example.com');
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('creates a key, returning the full value exactly once, then authenticates a plain call with ONLY that key (FR-003/FR-007)', async () => {
    await createOrg(server, sessionToken, 'apikey-create-org');

    const created = await request(server)
      .post('/me/api-keys')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ name: 'ci', orgSlug: 'apikey-create-org' })
      .expect(201);

    expect(created.body.key).toMatch(/^lf_key_/);
    expect(created.body.lastFour).toBe(created.body.key.slice(-4));

    // No session token anywhere below — the API key stands entirely alone.
    const me = await request(server)
      .get('/me')
      .set('Authorization', `Bearer ${created.body.key}`)
      .expect(200);
    expect(me.body.email).toBe('apikey-103@example.com');
  });

  it('GET /me/api-keys never returns the full value, only lastFour (FR-004)', async () => {
    await createOrg(server, sessionToken, 'apikey-list-org');
    await request(server)
      .post('/me/api-keys')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ name: 'listed', orgSlug: 'apikey-list-org' })
      .expect(201);

    const listed = await request(server)
      .get('/me/api-keys?orgSlug=apikey-list-org')
      .set('Authorization', `Bearer ${sessionToken}`)
      .expect(200);

    expect(listed.body.keys).toHaveLength(1);
    expect(listed.body.keys[0]).not.toHaveProperty('key');
    expect(listed.body.keys[0].lastFour).toHaveLength(4);
  });

  it('refuses an 11th active key with a clear conflict, leaving the existing 10 unaffected (FR-013)', async () => {
    await createOrg(server, sessionToken, 'apikey-limit-org');

    for (let i = 0; i < 10; i += 1) {
      await request(server)
        .post('/me/api-keys')
        .set('Authorization', `Bearer ${sessionToken}`)
        .send({ name: `key-${i}`, orgSlug: 'apikey-limit-org' })
        .expect(201);
    }

    await request(server)
      .post('/me/api-keys')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ name: 'key-11', orgSlug: 'apikey-limit-org' })
      .expect(409);

    const listed = await request(server)
      .get('/me/api-keys?orgSlug=apikey-limit-org')
      .set('Authorization', `Bearer ${sessionToken}`)
      .expect(200);
    expect(listed.body.keys.filter((k: { revokedAt: string | null }) => !k.revokedAt)).toHaveLength(
      10,
    );
  });

  it('a key whose owner has since lost active membership is refused (FR-008)', async () => {
    await createOrg(server, sessionToken, 'apikey-lost-member-org');
    const created = await request(server)
      .post('/me/api-keys')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ name: 'ci', orgSlug: 'apikey-lost-member-org' })
      .expect(201);

    // Sanity: works before membership changes.
    await request(server)
      .get('/me')
      .set('Authorization', `Bearer ${created.body.key}`)
      .expect(200);

    const org = await stack.prisma.organization.findUniqueOrThrow({
      where: { slug: 'apikey-lost-member-org' },
    });
    await stack.prisma.membership.updateMany({
      where: { tenantId: org.id },
      data: { status: 'suspended' },
    });

    await request(server)
      .get('/me')
      .set('Authorization', `Bearer ${created.body.key}`)
      .expect(401);
  });

  it('revoking one of two keys refuses it immediately while the other keeps working (SC-003)', async () => {
    await createOrg(server, sessionToken, 'apikey-revoke-org');

    const keyA = await request(server)
      .post('/me/api-keys')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ name: 'a', orgSlug: 'apikey-revoke-org' })
      .expect(201);
    const keyB = await request(server)
      .post('/me/api-keys')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ name: 'b', orgSlug: 'apikey-revoke-org' })
      .expect(201);

    await request(server)
      .delete(`/me/api-keys/${keyA.body.id}?orgSlug=apikey-revoke-org`)
      .set('Authorization', `Bearer ${sessionToken}`)
      .expect(204);

    await request(server)
      .get('/me')
      .set('Authorization', `Bearer ${keyA.body.key}`)
      .expect(401);
    await request(server)
      .get('/me')
      .set('Authorization', `Bearer ${keyB.body.key}`)
      .expect(200);
  });

  it("the revoked-key refusal is byte-identical to a never-existed key's refusal (FR-009)", async () => {
    await createOrg(server, sessionToken, 'apikey-refusal-shape-org');
    const created = await request(server)
      .post('/me/api-keys')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ name: 'r', orgSlug: 'apikey-refusal-shape-org' })
      .expect(201);
    await request(server)
      .delete(`/me/api-keys/${created.body.id}?orgSlug=apikey-refusal-shape-org`)
      .set('Authorization', `Bearer ${sessionToken}`)
      .expect(204);

    const revoked = await request(server)
      .get('/me')
      .set('Authorization', `Bearer ${created.body.key}`);
    const neverExisted = await request(server)
      .get('/me')
      .set('Authorization', 'Bearer lf_key_' + 'f'.repeat(64));

    expect(revoked.status).toBe(neverExisted.status);
    expect(revoked.body).toEqual(neverExisted.body);
  });

  it('a state-changing request an API key authenticates is auditable to that specific key, not merely to the user (FR-012, T040)', async () => {
    await createOrg(server, sessionToken, 'apikey-audit-org');
    const created = await request(server)
      .post('/me/api-keys')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ name: 'audited', orgSlug: 'apikey-audit-org' })
      .expect(201);

    // A state-changing action that has NOTHING to do with key management
    // itself — this is the global AuditInterceptor's job, not ApiKeysService's
    // own explicit .record() calls.
    const incident = await request(server)
      .post('/o/apikey-audit-org/incidents')
      .set('Authorization', `Bearer ${created.body.key}`)
      .expect(201);

    // AuditInterceptor.persist() is deliberately fire-and-forget (never blocks
    // the response it's auditing) — give it a moment to land.
    let entries: Array<{ metadata: unknown }> = [];
    for (let attempt = 0; attempt < 10 && entries.length === 0; attempt += 1) {
      await new Promise((r) => setTimeout(r, 100));
      entries = await stack.prisma.auditLogEntry.findMany({
        where: { targetId: `/o/apikey-audit-org/incidents`, action: 'POST' },
        orderBy: { occurredAt: 'desc' },
        take: 1,
      });
    }
    expect(entries).toHaveLength(1);
    expect((entries[0]!.metadata as { apiKeyId?: string } | null)?.apiKeyId).toBe(created.body.id);
    expect(incident.body.id).toBeTruthy();
  });

  it('revoking an already-revoked key is idempotent — 204 again, not an error (T024)', async () => {
    await createOrg(server, sessionToken, 'apikey-idempotent-org');
    const created = await request(server)
      .post('/me/api-keys')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ name: 'i', orgSlug: 'apikey-idempotent-org' })
      .expect(201);

    await request(server)
      .delete(`/me/api-keys/${created.body.id}?orgSlug=apikey-idempotent-org`)
      .set('Authorization', `Bearer ${sessionToken}`)
      .expect(204);
    await request(server)
      .delete(`/me/api-keys/${created.body.id}?orgSlug=apikey-idempotent-org`)
      .set('Authorization', `Bearer ${sessionToken}`)
      .expect(204);
  });
});
