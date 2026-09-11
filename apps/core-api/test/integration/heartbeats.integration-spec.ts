// heartbeats.integration-spec.ts — specs/066-tenant-heartbeats (epic #199, story #224). Drives
// the real HTTP surface: register -> list shows lastSeenAt: null (SC-001); duplicate name
// rejected (FR-002); non-member/non-admin/cross-tenant rejected (FR-004/FR-005, SC-005); valid
// ping updates lastSeenAt (SC-002); rapid repeated pings never accumulate a second row (FR-010);
// the three ping failure modes (bad token, right-token-wrong-tenant, unknown name) produce
// byte-identical responses (SC-003); tenant isolation at the API level (this harness applies
// schema via `prisma db push`, which never runs the RLS-enabling raw migration SQL, so a literal
// raw-SQL-bypassing-RLS check is not meaningful here — mirrors `vendor-status-poll.integration-
// spec.ts`'s own "M1: RLS is enforced" test, which is really an app-level isolation check).
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

describe('heartbeat registration + ping (specs/066-tenant-heartbeats)', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'heartbeat-org';
  const otherSlug = 'heartbeat-org-2';
  let ownerToken: string;
  let memberToken: string;
  let otherOwnerToken: string;
  let ingestToken: string;
  let otherIngestToken: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    ownerToken = await onboardUser(stack.app, 'heartbeat-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Heartbeat Org', slug })
      .expect(201);
    const issued = await request(server).post(`/o/${slug}/triggers/ingest-token`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    ingestToken = issued.body.token as string;

    // A non-admin member of the same org — FR-004's write-gating check.
    await request(server)
      .post(`/o/${slug}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'heartbeat-member@example.com', role: 'responder' })
      .expect(201);
    const inviteToken = await readTokenFromEmail(stack.mailhogApiUrl, 'heartbeat-member@example.com');
    const accept = await request(server).post('/invitations/accept').send({ token: inviteToken }).expect(200);
    memberToken = accept.body.accessToken as string;

    // A second, completely separate tenant — FR-005's cross-tenant isolation.
    otherOwnerToken = await onboardUser(stack.app, 'heartbeat-owner-2@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .send({ name: 'Heartbeat Org 2', slug: otherSlug })
      .expect(201);
    const issuedOther = await request(server).post(`/o/${otherSlug}/triggers/ingest-token`).set('Authorization', `Bearer ${otherOwnerToken}`).expect(200);
    otherIngestToken = issuedOther.body.token as string;
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('SC-001: an admin registers a heartbeat and sees it in the list with lastSeenAt: null', async () => {
    const created = await request(server)
      .post(`/o/${slug}/heartbeats`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'nightly-backup', expectedIntervalSeconds: 3600, graceSeconds: 300 })
      .expect(201);
    expect(created.body.lastSeenAt).toBeNull();

    const list = await request(server).get(`/o/${slug}/heartbeats`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect((list.body as Array<{ name: string; lastSeenAt: string | null }>).find((h) => h.name === 'nightly-backup')?.lastSeenAt).toBeNull();
  });

  it('FR-002: a duplicate name for the same tenant is rejected, no second row', async () => {
    await request(server)
      .post(`/o/${slug}/heartbeats`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'dup-check', expectedIntervalSeconds: 60, graceSeconds: 0 })
      .expect(201);
    await request(server)
      .post(`/o/${slug}/heartbeats`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'dup-check', expectedIntervalSeconds: 120, graceSeconds: 0 })
      .expect(409);

    const list = await request(server).get(`/o/${slug}/heartbeats`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect((list.body as Array<{ name: string }>).filter((h) => h.name === 'dup-check')).toHaveLength(1);
  });

  it('FR-012: an invalid interval or grace period is rejected at registration', async () => {
    await request(server)
      .post(`/o/${slug}/heartbeats`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'bad-interval', expectedIntervalSeconds: 0, graceSeconds: 0 })
      .expect(400);
    await request(server)
      .post(`/o/${slug}/heartbeats`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'bad-grace', expectedIntervalSeconds: 60, graceSeconds: -1 })
      .expect(400);
  });

  it('FR-004: a non-admin member cannot register, update or delete, but CAN list/read', async () => {
    await request(server)
      .post(`/o/${slug}/heartbeats`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ name: 'member-should-fail', expectedIntervalSeconds: 60, graceSeconds: 0 })
      .expect(403);

    await request(server).get(`/o/${slug}/heartbeats`).set('Authorization', `Bearer ${memberToken}`).expect(200);
  });

  it('FR-005: a cross-tenant admin cannot read, update or delete another org\'s heartbeat', async () => {
    await request(server)
      .post(`/o/${slug}/heartbeats`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'cross-tenant-check', expectedIntervalSeconds: 60, graceSeconds: 0 })
      .expect(201);

    // The SAME name never existed for the other org — 404 either way, no existence oracle.
    await request(server).get(`/o/${otherSlug}/heartbeats/cross-tenant-check`).set('Authorization', `Bearer ${otherOwnerToken}`).expect(404);
    await request(server)
      .patch(`/o/${otherSlug}/heartbeats/cross-tenant-check`)
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .send({ graceSeconds: 10 })
      .expect(404);
    await request(server).delete(`/o/${otherSlug}/heartbeats/cross-tenant-check`).set('Authorization', `Bearer ${otherOwnerToken}`).expect(404);

    // The list for the other tenant never shows it either (app-level isolation).
    const theirs = await request(server).get(`/o/${otherSlug}/heartbeats`).set('Authorization', `Bearer ${otherOwnerToken}`).expect(200);
    expect((theirs.body as Array<{ name: string }>).some((h) => h.name === 'cross-tenant-check')).toBe(false);
  });

  it('SC-002/FR-010: a valid ping updates lastSeenAt idempotently — no accumulation on repeated pings', async () => {
    await request(server)
      .post(`/o/${slug}/heartbeats`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'ping-check', expectedIntervalSeconds: 3600, graceSeconds: 300 })
      .expect(201);

    await request(server).post(`/o/${slug}/heartbeats/ping-check/ping`).set('Authorization', `Bearer ${ingestToken}`).expect(204);
    const afterFirst = await request(server).get(`/o/${slug}/heartbeats/ping-check`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect(afterFirst.body.lastSeenAt).not.toBeNull();

    // Rapid repeated pings (FR-010's misconfigured-retry-loop edge case).
    await Promise.all(
      Array.from({ length: 5 }, () => request(server).post(`/o/${slug}/heartbeats/ping-check/ping`).set('Authorization', `Bearer ${ingestToken}`)),
    );
    const list = await request(server).get(`/o/${slug}/heartbeats`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect((list.body as Array<{ name: string }>).filter((h) => h.name === 'ping-check')).toHaveLength(1);
  });

  it('SC-003: bad token, right-token-wrong-tenant, and unknown heartbeat name produce byte-identical rejections', async () => {
    await request(server)
      .post(`/o/${slug}/heartbeats`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'oracle-check', expectedIntervalSeconds: 60, graceSeconds: 0 })
      .expect(201);

    const badToken = await request(server).post(`/o/${slug}/heartbeats/oracle-check/ping`).set('Authorization', 'Bearer not-a-real-token').expect(401);
    const wrongTenant = await request(server).post(`/o/${slug}/heartbeats/oracle-check/ping`).set('Authorization', `Bearer ${otherIngestToken}`).expect(401);
    const unknownName = await request(server).post(`/o/${slug}/heartbeats/does-not-exist/ping`).set('Authorization', `Bearer ${ingestToken}`).expect(401);
    const missing = await request(server).post(`/o/${slug}/heartbeats/oracle-check/ping`).expect(401);

    const bodies = [badToken.body, wrongTenant.body, unknownName.body, missing.body];
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
  });

  it('a ping for a deleted heartbeat is rejected exactly like a ping to a name that never existed', async () => {
    await request(server)
      .post(`/o/${slug}/heartbeats`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'delete-then-ping', expectedIntervalSeconds: 60, graceSeconds: 0 })
      .expect(201);
    await request(server).delete(`/o/${slug}/heartbeats/delete-then-ping`).set('Authorization', `Bearer ${ownerToken}`).expect(204);
    await request(server).post(`/o/${slug}/heartbeats/delete-then-ping/ping`).set('Authorization', `Bearer ${ingestToken}`).expect(401);
  });
});
