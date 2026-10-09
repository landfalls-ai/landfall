// maintenance-windows.integration-spec.ts — specs/20260910-222116-maintenance-suppression-windows
// (epic #201, story #230). Drives the real HTTP surface against the real stack: an admin creates
// a window, a matching automated trigger is suppressed (no incident, a durable record), a
// non-matching one opens normally, a human's manual trigger is NEVER suppressed even during an
// active window (M1 end-to-end), and a second tenant is completely unaffected by the first's
// window (FR-012).
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('maintenance / suppression windows (epic #201) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'maint-window-org';
  const otherSlug = 'maint-window-org-2';
  let ownerToken: string;
  let otherOwnerToken: string;
  let ingestToken: string;
  let otherIngestToken: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    ownerToken = await onboardUser(stack.app, 'maint-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Maint Window Org', slug })
      .expect(201);
    const issued = await request(server).post(`/o/${slug}/triggers/ingest-token`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    ingestToken = issued.body.token as string;

    // A second, completely separate tenant — FR-012's isolation is proven against it.
    otherOwnerToken = await onboardUser(stack.app, 'maint-owner-2@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .send({ name: 'Maint Window Org 2', slug: otherSlug })
      .expect(201);
    const issuedOther = await request(server).post(`/o/${otherSlug}/triggers/ingest-token`).set('Authorization', `Bearer ${otherOwnerToken}`).expect(200);
    otherIngestToken = issuedOther.body.token as string;
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  const datadog = (overrides: Record<string, unknown> = {}) => ({
    title: '[checkout] p99 latency above 2s',
    alert_type: 'error',
    alert_transition: 'Triggered',
    alert_id: 'mon-window-1',
    event_id: 'evt-window-1',
    priority: 'P2',
    body: 'p99 crossed 2s over 5 minutes',
    tags: ['service:checkout', 'env:prod'],
    ...overrides,
  });

  it('a matching automated trigger during an active window is suppressed — no incident, a durable record, admin-readable history', async () => {
    // A one-off window covering right now, scoped to the entity `datadog`'s tags resolve to.
    const now = Date.now();
    const create = await request(server)
      .post(`/o/${slug}/maintenance-windows`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Integration test window',
        scopeServiceId: 'checkout',
        recurrenceKind: 'one_off',
        oneOffStartAt: new Date(now - 60_000).toISOString(),
        oneOffEndAt: new Date(now + 3_600_000).toISOString(),
      })
      .expect(201);
    const windowId = create.body.id as string;
    expect(create.body.active).toBe(true);

    // FR-009/US3: it shows up in the active-windows summary.
    const active = await request(server).get(`/o/${slug}/maintenance-windows/active`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect((active.body.windows as Array<{ id: string }>).map((w) => w.id)).toContain(windowId);

    // A matching automated trigger: suppressed.
    const suppressedResp = await request(server).post('/triggers').set('Authorization', `Bearer ${ingestToken}`).send(datadog()).expect(200);
    expect(suppressedResp.body).toMatchObject({ outcome: 'suppressed', incidentId: '' });

    // No incident was created for it.
    const list = await request(server).get(`/o/${slug}/incidents?limit=200`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    const mine = (list.body.items as Array<{ title: string }>).filter((i) => i.title === '[checkout] p99 latency above 2s');
    expect(mine).toHaveLength(0);

    // FR-007/SC-003: admin-readable suppression history names the window, source and entity.
    const suppressed = await request(server).get(`/o/${slug}/maintenance-windows/suppressed`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    const rows = suppressed.body.items as Array<{ source: string; entityId: string; matchedWindowIds: string[] }>;
    expect(rows.some((r) => r.source === 'datadog' && r.entityId === 'checkout' && r.matchedWindowIds.includes(windowId))).toBe(true);

    // A non-matching trigger (different service) opens normally, exactly as with no window.
    const nonMatching = await request(server)
      .post('/triggers')
      .set('Authorization', `Bearer ${ingestToken}`)
      .send(datadog({ event_id: 'evt-window-2', tags: ['service:billing', 'env:prod'], title: '[billing] error rate spike' }))
      .expect(201);
    expect(nonMatching.body.outcome).toBe('opened');

    // A human's manual trigger is NEVER suppressed, even scoped to match and during the active
    // window (M1 end-to-end regression).
    const manual = await request(server)
      .post(`/o/${slug}/triggers`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ title: 'checkout manual declare', entityHint: 'checkout' })
      .expect(201);
    expect(manual.body.outcome).toBe('opened');

    // Deleting the window preserves the suppression history (windowId -> null, matchedWindowIds
    // still names it) — data-model.md R7 / the spec's own edge case.
    await request(server).delete(`/o/${slug}/maintenance-windows/${windowId}`).set('Authorization', `Bearer ${ownerToken}`).expect(204);
    const afterDelete = await request(server).get(`/o/${slug}/maintenance-windows/suppressed`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    const rowsAfter = afterDelete.body.items as Array<{ matchedWindowIds: string[] }>;
    expect(rowsAfter.some((r) => r.matchedWindowIds.includes(windowId))).toBe(true);
  }, 60_000);

  it('a malformed window (empty scope, or end before start) is rejected at creation (FR-011)', async () => {
    await request(server)
      .post(`/o/${slug}/maintenance-windows`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'no scope', recurrenceKind: 'one_off', oneOffStartAt: new Date().toISOString(), oneOffEndAt: new Date(Date.now() + 1000).toISOString() })
      .expect(400);

    await request(server)
      .post(`/o/${slug}/maintenance-windows`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'bad span',
        scopeSource: 'datadog',
        recurrenceKind: 'one_off',
        oneOffStartAt: new Date(Date.now() + 3600_000).toISOString(),
        oneOffEndAt: new Date().toISOString(),
      })
      .expect(400);
  }, 60_000);

  it('FR-012: tenant isolation — a window in one org never suppresses another org\'s matching trigger', async () => {
    const now = Date.now();
    await request(server)
      .post(`/o/${slug}/maintenance-windows`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'tenant-A-only window',
        scopeServiceId: 'checkout',
        recurrenceKind: 'one_off',
        oneOffStartAt: new Date(now - 60_000).toISOString(),
        oneOffEndAt: new Date(now + 3_600_000).toISOString(),
      })
      .expect(201);

    // The SAME entity/source, but via tenant B's own ingest token — must open normally.
    const otherResp = await request(server)
      .post('/triggers')
      .set('Authorization', `Bearer ${otherIngestToken}`)
      .send(datadog({ event_id: 'evt-tenant-b-1' }))
      .expect(201);
    expect(otherResp.body.outcome).toBe('opened');

    // Tenant B cannot read tenant A's windows.
    const otherOrgWindows = await request(server).get(`/o/${otherSlug}/maintenance-windows`).set('Authorization', `Bearer ${otherOwnerToken}`).expect(200);
    expect((otherOrgWindows.body as Array<{ name: string }>).some((w) => w.name === 'tenant-A-only window')).toBe(false);
  }, 60_000);
});
