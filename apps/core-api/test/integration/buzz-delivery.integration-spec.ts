// buzz-delivery.integration-spec.ts — the retry ledger against a REAL Postgres
// (feature 20260905-104436-buzz-acp-integration, T048): the composite
// idempotency key, the advisory-lock claim that lets exactly one of two racing
// replicas take a due row, the backoff and abandonment transitions, the thread
// root lookup, and RLS on `buzz_deliveries` (the table is named in
// `requireRlsOn`, so a missing policy fails `rls-role.ts`, not this file).
import request from 'supertest';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { BuzzDeliveryRepository } from '../../src/buzz/buzz-delivery.repository';

const SLUG = 'buzz-ledger-org';

describe('buzz delivery ledger (integration)', () => {
  let stack: IntegrationStack;
  let repo: BuzzDeliveryRepository;
  let tenantId: string;
  let incidentId: string;

  beforeAll(async () => {
    stack = await startStack();
    const server = stack.app.getHttpServer();
    const token = await onboardUser(stack.app, 'buzz-ledger@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Buzz Ledger', slug: SLUG }).expect(201);
    const trig = await request(server).post(`/o/${SLUG}/triggers`).set('Authorization', `Bearer ${token}`).send({ title: 'Ledger incident', entityHint: 'service:x', severity: 'sev3' }).expect(201);
    incidentId = trig.body.incidentId as string;
    tenantId = (await resolveTenantIdBySlug(stack.prisma as PrismaService, SLUG)) as string;
    repo = stack.app.get(BuzzDeliveryRepository);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  it('upsertPending is idempotent on (incident, sourceSeq, kind) and claim() is exclusive', async () => {
    const a = await repo.upsertPending({ tenantId, incidentId, sourceSeq: 1, kind: 'root', payloadHash: 'h1' });
    const b = await repo.upsertPending({ tenantId, incidentId, sourceSeq: 1, kind: 'root', payloadHash: 'h1-changed' });
    expect(b.id).toBe(a.id);
    expect(b.payloadHash).toBe('h1');

    const [first, second] = await Promise.all([repo.claim(tenantId, a.id), repo.claim(tenantId, a.id)]);
    const claimed = [first, second].filter(Boolean);
    expect(claimed).toHaveLength(1);
    expect(claimed[0]!.attempts).toBe(1);
    expect(claimed[0]!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 20_000);
    // Not due any more, so a third claim finds nothing.
    expect(await repo.claim(tenantId, a.id)).toBeNull();
  });

  it('markFailed keeps a young row pending and abandons an old one; rootFor reads the first sent row', async () => {
    const row = await repo.upsertPending({ tenantId, incidentId, sourceSeq: 2, kind: 'status', payloadHash: 'h2' });
    expect(await repo.markFailed(tenantId, row.id, 'relay down', new Date())).toBe('pending');
    expect(await repo.markFailed(tenantId, row.id, 'relay down', new Date(Date.now() - 25 * 3600 * 1000))).toBe('abandoned');
    expect((await repo.byId(tenantId, row.id))?.status).toBe('abandoned');

    expect(await repo.rootFor(tenantId, incidentId)).toBeNull();
    const root = await repo.upsertPending({ tenantId, incidentId, sourceSeq: 3, kind: 'root', payloadHash: 'h3' });
    await repo.markSent(tenantId, root.id, { externalEventId: 'a'.repeat(64) });
    expect(await repo.rootFor(tenantId, incidentId)).toBe('a'.repeat(64));
    const later = await repo.upsertPending({ tenantId, incidentId, sourceSeq: 4, kind: 'status', payloadHash: 'h4', rootEventId: 'a'.repeat(64) });
    await repo.markSent(tenantId, later.id, { externalEventId: 'b'.repeat(64), rootEventId: 'a'.repeat(64) });
    expect(await repo.rootFor(tenantId, incidentId)).toBe('a'.repeat(64));
  });

  it('due() lists only pending rows whose time has come, and lastCanvasHash reads the newest canvas', async () => {
    const due = await repo.due(tenantId);
    expect(due.every((r) => r.status === 'pending' && r.nextAttemptAt.getTime() <= Date.now())).toBe(true);
    expect(await repo.lastCanvasHash(tenantId)).toBeNull();
    const canvas = await repo.upsertPending({ tenantId, incidentId, sourceSeq: 5, kind: 'canvas', payloadHash: 'canvas-1' });
    await repo.markSimulated(tenantId, canvas.id);
    expect(await repo.lastCanvasHash(tenantId)).toBe('canvas-1');
  });

  it('another tenant sees none of these rows', async () => {
    const other = '00000000-0000-4000-8000-00000000dead';
    expect(await repo.due(other)).toEqual([]);
    expect(await repo.rootFor(other, incidentId)).toBeNull();
  });
});
