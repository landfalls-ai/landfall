// T079/T080 — audit tamper-evidence + query integration (US9).
//
// Onboards an owner, provisions an org (which records audited actions like
// `org.created` and `invitation.sent`), then exercises the owner/admin-only
// `GET /o/:slug/audit` query surface and the hash-chain verifier:
//   - owner reads the tenant's entries (incl. `org.created`); a non-admin 403s.
//   - `verifyAuditChain` is green, then detects a directly-mutated entry.
//   - filters (actorId, time window) and cross-tenant isolation.
//   - `routine=hide` (specs/20261018-ui-overhaul, R7) against real rows.

import request from 'supertest';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { withTenant } from '@landfall/persistence';
import { AuditService, verifyAuditChain } from '@landfall/observability';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

interface AuditEntry {
  id: string;
  actorId: string;
  action: string;
  occurredAt: string;
  targetId?: string;
  outcome?: string;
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
    ownerToken = await onboardUser(stack.app, 'audit-owner@example.com');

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
    otherToken = await onboardUser(stack.app, 'audit-owner2@example.com');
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

  // specs/20260825-architecture-map T051: the architecture-map controller
  // (apps/core-api/src/architecture-map/architecture-map.controller.ts) makes
  // no explicit `AuditService.record()` call of its own — unlike `org.created`/
  // `invitation.sent` above, which DO (organizations.service.ts:193,
  // invitations.service.ts) precisely because those routes sit outside any
  // `/o/:slug/...` path the global `AuditInterceptor` can resolve a tenant
  // from. Every architecture-map route already sits under `/o/:slug/...`, so
  // R8's claim — audit-by-default with NO per-route wiring — should already
  // hold for it with zero code added here. This is the one assertion that
  // confirms it, not a new mechanism.
  it('R8: the global AuditInterceptor covers architecture-map mutating routes with no bespoke audit call in that controller', async () => {
    // Manual element creation, not a document upload: no ObjectStore/
    // LocalStack dependency (this spec's stack starts neither, unlike
    // architecture-map.integration-spec.ts's own), and the property under
    // test — the global interceptor's generic, path-pattern-based coverage —
    // holds identically for every mutating route under this controller.
    await request(server)
      .post(`/o/${slug}/architecture-map/elements`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ elementType: 'service', elementKey: 'audit-check-svc', title: 'Audit check service', summary: 'Exists only to exercise R8.' })
      .expect(201);

    const res = await request(server)
      .get(`/o/${slug}/audit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const entries = res.body as AuditEntry[];
    // The generic interceptor's own shape (audit.interceptor.ts:buildRecord):
    // `action` is the raw HTTP method, `targetId` the request path — never a
    // semantic 'architecture.element.created'-style name, because nothing in
    // this feature ever calls `AuditService.record()` itself.
    expect(
      entries.some((e) => e.action === 'POST' && e.targetId?.includes('/architecture-map/elements')),
    ).toBe(true);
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

  // specs/20261018-ui-overhaul (R7; review phase 4, finding 17): the routine
  // filter rests on Prisma's `endsWith` over the `targetId` the interceptor
  // records, and on the controller's 400, neither of which the `where` unit spec
  // reaches. Rows are tagged by a marker in the path ahead of the suffix, so the
  // assertions look only at their own rows among whatever else this log holds.
  // A DENIED row on a routine path is never hidden (PR 2400 review): only an
  // allowed one is routine.
  describe('routine=hide', () => {
    const marker = randomUUID();
    const seededHeartbeat = `/o/${slug}/incidents/${marker}/edge/presence/heartbeat`;
    const seededPing = `/o/${slug}/heartbeats/${marker}/ping`;
    const seededResolution = `/o/${slug}/incidents/${marker}/oncall/schedule-resolution`;
    const seededNormal = `/o/${slug}/incidents/${marker}/events`;
    // Sent for real, so the interceptor writes this one: its `originalUrl` shape is what the suffixes match.
    const realHeartbeat = `/o/${slug}/incidents/${randomUUID()}/edge/presence/heartbeat`;
    const routinePaths = [seededHeartbeat, seededPing, seededResolution, realHeartbeat];
    // The same routine paths, refused: a leaked token probing a heartbeat route, a monitor's rejected
    // ping, a widget refresh that failed, and one the interceptor itself recorded as a failure (the
    // body fails validation, so the request throws and the row is written as denied).
    const deniedHeartbeat = `/o/${slug}/incidents/${marker}/denied/edge/presence/heartbeat`;
    const deniedWidgetData = `/o/${slug}/incidents/${marker}/denied/widgets/data`;
    const deniedPoll = '/agents/v1/poll';
    const realDeniedHeartbeat = `/o/${slug}/incidents/${randomUUID()}/edge/presence/heartbeat`;
    const seededDenied = [deniedHeartbeat, deniedWidgetData, deniedPoll];
    // An allowed row on the org-less widget refresh route (`POST /widget-data`), to prove its suffix hides it.
    const allowedOrglessWidgetData = '/widget-data';
    const untargetedAction = `routine-check.untargeted.${marker.slice(0, 8)}`;

    const auth = (): { Authorization: string } => ({ Authorization: `Bearer ${ownerToken}` });
    const targets = (rows: AuditEntry[]): string[] => rows.map((r) => r.targetId).filter((t): t is string => Boolean(t));
    const list = async (query: Record<string, string> = {}): Promise<AuditEntry[]> =>
      (await request(server).get(`/o/${slug}/audit`).query(query).set(auth()).expect(200)).body as AuditEntry[];

    beforeAll(async () => {
      const audit = stack.app.get(AuditService);
      for (const targetId of [seededHeartbeat, seededPing, seededResolution, seededNormal]) {
        await audit.record({ tenantId, actorType: 'human', actorId: ownerSub, action: 'POST', targetId, outcome: 'allowed' });
      }
      await audit.record({ tenantId, actorType: 'human', actorId: ownerSub, action: 'POST', targetId: allowedOrglessWidgetData, outcome: 'allowed' });
      for (const targetId of seededDenied) {
        await audit.record({ tenantId, actorType: 'human', actorId: ownerSub, action: 'POST', targetId, outcome: 'denied' });
      }
      // A row with no target at all (signal reads and mapping passes look like this) must survive the filter.
      await audit.record({ tenantId, actorType: 'system', actorId: 'routine-check', action: untargetedAction, outcome: 'allowed' });

      // The status does not matter (the incident does not exist); the interceptor records the request either way.
      await request(server).post(realHeartbeat).set(auth()).send({ tabId: 'routine-check' });
      // An invalid body makes the handler throw, which the interceptor records as a refusal.
      await request(server).post(realDeniedHeartbeat).set(auth()).send({ tabId: 'not a bare identifier!' }).expect(400);
      // The interceptor persists off the response path, so wait for its rows.
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline && !(targets(await list()).includes(realHeartbeat) && targets(await list()).includes(realDeniedHeartbeat))) {
        await new Promise((r) => setTimeout(r, 100));
      }
    }, 30_000);

    it('keeps every row when the parameter is absent', async () => {
      const seen = targets(await list());
      for (const path of [...routinePaths, ...seededDenied, realDeniedHeartbeat, allowedOrglessWidgetData, seededNormal]) expect(seen).toContain(path);
      expect((await list()).map((r) => r.action)).toContain(untargetedAction);
    });

    it('drops the allowed routine rows and keeps an ordinary row and a row with no target', async () => {
      const rows = await list({ routine: 'hide' });
      const seen = targets(rows);
      for (const path of [...routinePaths, allowedOrglessWidgetData]) expect(seen).not.toContain(path);
      expect(seen).toContain(seededNormal);
      expect(rows.map((r) => r.action)).toContain(untargetedAction);
      // Not a blanket drop: the org's own history is still there.
      expect(rows.map((r) => r.action)).toContain('org.created');
    });

    it('never hides a refusal: a denied row on a routine path stays visible under hide', async () => {
      const rows = await list({ routine: 'hide' });
      const seen = targets(rows);
      for (const path of [...seededDenied, realDeniedHeartbeat]) expect(seen).toContain(path);
      for (const row of rows.filter((r) => r.targetId && [...seededDenied, realDeniedHeartbeat].includes(r.targetId))) {
        expect(row.outcome).toBe('denied');
      }
      // Narrowing to refusals shows them with hide on, and shows no allowed routine row beside them.
      const denied = targets(await list({ routine: 'hide', outcome: 'denied' }));
      for (const path of [...seededDenied, realDeniedHeartbeat]) expect(denied).toContain(path);
      for (const path of routinePaths) expect(denied).not.toContain(path);
    });

    it('applies the same filter across the pages of the paged log', async () => {
      const collected: AuditEntry[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 100; page += 1) {
        const query: Record<string, string> = { limit: '2', routine: 'hide' };
        if (cursor) query.cursor = cursor;
        const body = (await request(server).get(`/o/${slug}/audit`).query(query).set(auth()).expect(200)).body as {
          items: AuditEntry[];
          nextCursor: string | null;
        };
        collected.push(...body.items);
        cursor = body.nextCursor;
        if (!cursor) break;
      }
      const seen = targets(collected);
      expect(cursor).toBeNull();
      for (const path of routinePaths) expect(seen).not.toContain(path);
      for (const path of seededDenied) expect(seen).toContain(path);
      expect(seen).toContain(seededNormal);
    });

    it('applies to the export, and a value other than hide is a 400 on both routes', async () => {
      const exported = await request(server).get(`/o/${slug}/audit/export`).query({ format: 'json', routine: 'hide' }).set(auth()).expect(200);
      const seen = targets(exported.body as AuditEntry[]);
      for (const path of routinePaths) expect(seen).not.toContain(path);
      for (const path of seededDenied) expect(seen).toContain(path);
      expect(seen).toContain(seededNormal);

      await request(server).get(`/o/${slug}/audit`).query({ routine: 'show' }).set(auth()).expect(400);
      await request(server).get(`/o/${slug}/audit`).query({ routine: 'x', limit: '5' }).set(auth()).expect(400);
      await request(server).get(`/o/${slug}/audit/export`).query({ routine: 'x' }).set(auth()).expect(400);
    });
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

    // `audit_log_entries` carries a `BEFORE UPDATE OR DELETE` trigger
    // (migration 0001) that rejects any UPDATE outright — append-only holds
    // even for a superuser connection, since Postgres triggers, unlike RLS,
    // are not bypassed by role. That is correct and load-bearing in
    // production; this test needs to get past it on purpose to simulate
    // tampering that happened OUTSIDE the app (e.g. a direct DB session),
    // which is exactly the scenario the trigger cannot see coming from — a
    // party with that kind of access could disable the trigger too. `SET
    // LOCAL` scopes the bypass to this transaction only; it reverts
    // automatically at COMMIT, so no other statement in the suite is
    // affected.
    await withTenant(stack.prisma, tenantId, async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica;');
      await tx.auditLogEntry.update({
        where: { id: tamperedId },
        data: { action: 'org.created.TAMPERED', metadata: { tampered: true } },
      });
    });

    const after = await verifyAuditChain(stack.prisma, tenantId);
    expect(after.ok).toBe(false);
    expect(after.brokenAtId).toBe(tamperedId);
  });
});
