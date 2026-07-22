// T079/T080 — audit tamper-evidence + query integration (US9).
//
// Onboards an owner, provisions an org (which records audited actions like
// `org.created` and `invitation.sent`), then exercises the owner/admin-only
// `GET /o/:slug/audit` query surface and the hash-chain verifier:
//   - owner reads the tenant's entries (incl. `org.created`); a non-admin 403s.
//   - `verifyAuditChain` is green, then detects a directly-mutated entry.
//   - filters (actorId, time window) and cross-tenant isolation.

import request from 'supertest';
import type { Server } from 'node:http';
import { withTenant } from '@landfall/persistence';
import { verifyAuditChain } from '@landfall/observability';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

interface AuditEntry {
  id: string;
  actorId: string;
  action: string;
  occurredAt: string;
}

describe('audit (US9) tamper-evidence + query integration', () => {
  let stack: IntegrationStack;
  let server: Server;

  let ownerToken: string;
  let ownerSub: string;
  let memberToken: string;
  const slug = 'audit-org';
  let tenantId: string;

  // A second, independent tenant to prove cross-tenant isolation.
  let otherToken: string;
  const otherSlug = 'audit-org-2';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    // Owner onboards and creates the org under test.
    ownerToken = await onboardUser(
      stack.app,
      stack.mailhogApiUrl,
      'audit-owner@example.com',
    );

    const org = await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Audit Org', slug })
      .expect(201);
    tenantId = org.body.id as string;
    ownerSub = org.body.ownerUserId as string;

    // A second audited action on the same tenant (invitation.sent), and a
    // responder member who accepts (invitation.accepted, actorId = member).
    await request(server)
      .post(`/o/${slug}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'audit-member@example.com', role: 'responder' })
      .expect(201);
    const inviteToken = await readTokenFromEmail(
      stack.mailhogApiUrl,
      'audit-member@example.com',
    );
    const accept = await request(server)
      .post('/invitations/accept')
      .send({ token: inviteToken })
      .expect(200);
    memberToken = accept.body.accessToken as string;

    // Second tenant, entirely separate owner.
    otherToken = await onboardUser(
      stack.app,
      stack.mailhogApiUrl,
      'audit-owner2@example.com',
    );
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ name: 'Audit Org 2', slug: otherSlug })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('returns the tenant audit log (incl. org.created) to an owner', async () => {
    const res = await request(server)
      .get(`/o/${slug}/audit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    const entries = res.body as AuditEntry[];
    const actions = entries.map((e) => e.action);
    expect(actions).toContain('org.created');
    expect(actions).toContain('invitation.sent');
    // Ordered by occurredAt ascending.
    const times = entries.map((e) => e.occurredAt);
    expect(times).toEqual([...times].sort());
  });

  it('denies a non-admin member with 403', async () => {
    await request(server)
      .get(`/o/${slug}/audit`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(403);
  });

  it('filters by actorId and by time window', async () => {
    // actorId filter → only the owner's own entries, still incl. org.created.
    const byActor = await request(server)
      .get(`/o/${slug}/audit`)
      .query({ actorId: ownerSub })
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const actorEntries = byActor.body as AuditEntry[];
    expect(actorEntries.length).toBeGreaterThan(0);
    expect(actorEntries.every((e) => e.actorId === ownerSub)).toBe(true);
    expect(actorEntries.map((e) => e.action)).toContain('org.created');

    // A future lower bound excludes everything.
    const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const empty = await request(server)
      .get(`/o/${slug}/audit`)
      .query({ from: future })
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(empty.body).toEqual([]);
  });

  it('isolates tenants: neither owner sees the other tenant, and cross reads 403', async () => {
    // owner1's log contains only tenant1 targets — never tenant2's org.created.
    const mine = await request(server)
      .get(`/o/${slug}/audit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const otherTenantId = (
      await request(server)
        .get(`/o/${otherSlug}/audit`)
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(200)
    ).body as Array<{ targetId?: string }>;
    // Nothing from tenant2's chain leaks into tenant1's result set.
    const tenant2Targets = new Set(
      otherTenantId.map((e) => e.targetId).filter(Boolean),
    );
    expect(
      (mine.body as Array<{ targetId?: string }>).some(
        (e) => e.targetId && tenant2Targets.has(e.targetId),
      ),
    ).toBe(false);

    // owner1 is not a member of tenant2 → 403 (and vice-versa).
    await request(server)
      .get(`/o/${otherSlug}/audit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(403);
  });

  it('verifies the hash chain, then detects a tampered entry', async () => {
    // Fresh chain is intact.
    const before = await verifyAuditChain(stack.prisma, tenantId);
    expect(before.ok).toBe(true);
    expect(before.brokenAtId).toBeUndefined();

    // Directly mutate a persisted entry (simulating out-of-band tampering by a
    // party with DB access — the app itself keeps the log append-only).
    const target = await withTenant(stack.prisma, tenantId, (tx) =>
      tx.auditLogEntry.findFirst({
        where: { tenantId, action: 'org.created' },
        orderBy: { id: 'asc' },
      }),
    );
    expect(target).not.toBeNull();
    const tamperedId = target!.id;

    await withTenant(stack.prisma, tenantId, (tx) =>
      tx.auditLogEntry.update({
        where: { id: tamperedId },
        data: { action: 'org.created.TAMPERED', metadata: { tampered: true } },
      }),
    );

    const after = await verifyAuditChain(stack.prisma, tenantId);
    expect(after.ok).toBe(false);
    expect(after.brokenAtId).toBe(tamperedId);
  });
});
