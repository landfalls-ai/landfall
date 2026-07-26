// Feature 031 US1 — per-organization incident number: uniqueness + stability,
// tenant isolation, concurrency, and the deterministic created_at backfill.
// FR-002/FR-003/FR-004/FR-005/FR-006, SC-002/SC-003.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('incident number (feature 031 US1) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let token: string;
  const slug = 'numbered-org';
  const otherSlug = 'other-numbered-org';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    token = await onboardUser(stack.app, stack.mailhogApiUrl, 'numbered-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Acme', slug })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  const createIncident = () =>
    request(server)
      .post(`/o/${slug}/incidents`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

  it('assigns sequential, distinct numbers rendered as "{org name} {number}"', async () => {
    const a = await createIncident();
    const b = await createIncident();
    const c = await createIncident();

    expect(a.body.number).toBe(1);
    expect(b.body.number).toBe(2);
    expect(c.body.number).toBe(3);
    expect(a.body.displayId).toBe('Acme 1');
    expect(b.body.displayId).toBe('Acme 2');
    expect(c.body.displayId).toBe('Acme 3');
    // never a raw uuid in the human id
    expect(a.body.displayId).not.toContain(a.body.id);
  });

  it('is stable across reads (state carries the same number + displayId)', async () => {
    const created = await createIncident(); // number 4
    const id = created.body.id as string;
    expect(created.body.number).toBe(4);

    const s1 = await request(server)
      .get(`/o/${slug}/incidents/${id}/state`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(s1.body.state.number).toBe(4);
    expect(s1.body.state.displayId).toBe('Acme 4');

    // re-read → identical
    const s2 = await request(server)
      .get(`/o/${slug}/incidents/${id}/state`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(s2.body.state.number).toBe(4);
    expect(s2.body.state.displayId).toBe('Acme 4');
  });

  it('stamps the number into the incident.opened event (event-sourced / replayable)', async () => {
    const created = await createIncident(); // number 5
    const id = created.body.id as string;
    await request(server)
      .post(`/o/${slug}/incidents/${id}/events`)
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'incident.opened', expectedSeq: 0, payload: { title: 'Boom', severity: 'sev2' } })
      .expect(201);

    const events = await request(server)
      .get(`/o/${slug}/incidents/${id}/events`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const opened = (events.body as Array<{ type: string; payload: { number?: number } }>).find(
      (e) => e.type === 'incident.opened',
    );
    expect(opened?.payload.number).toBe(5);

    // state folds the number from the event too
    const state = await request(server)
      .get(`/o/${slug}/incidents/${id}/state`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(state.body.state.number).toBe(5);
    expect(state.body.state.displayId).toBe('Acme 5');
  });

  it('numbers each organization independently (tenant-isolated counter)', async () => {
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Globex', slug: otherSlug })
      .expect(201);

    const first = await request(server)
      .post(`/o/${otherSlug}/incidents`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    // a brand-new org starts at 1 regardless of the other org's counter
    expect(first.body.number).toBe(1);
    expect(first.body.displayId).toBe('Globex 1');
  });

  it('assigns distinct numbers under concurrent creation (no duplicates)', async () => {
    const N = 8;
    const results = await Promise.all(Array.from({ length: N }, () => createIncident()));
    const numbers = results.map((r) => r.body.number as number);
    const unique = new Set(numbers);
    expect(unique.size).toBe(N); // all distinct — atomic allocator
    // and none collide with the earlier ones (>= 6, since 1..5 already issued)
    expect(Math.min(...numbers)).toBeGreaterThanOrEqual(6);
  });

  it('backfills existing incidents deterministically by created_at (migration logic)', async () => {
    const org = await stack.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
    const tenantId = org!.id;

    // Snapshot the created_at order (authoritative expected order).
    const before = await stack.prisma.incident.findMany({
      where: { tenantId },
      select: { id: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    // Scramble the numbers (offset keeps them unique + non-colliding), then run
    // the exact backfill statement from the 0010 migration and assert it
    // re-derives 1..N strictly by created_at.
    await stack.prisma.$executeRawUnsafe(
      `UPDATE "incidents" SET "number" = "number" + 1000 WHERE "tenant_id" = $1::uuid`,
      tenantId,
    );
    await stack.prisma.$executeRawUnsafe(`
      WITH ranked AS (
        SELECT "id", ROW_NUMBER() OVER (
          PARTITION BY "tenant_id" ORDER BY "created_at" ASC, "id" ASC
        ) AS n
        FROM "incidents"
      )
      UPDATE "incidents" i SET "number" = ranked.n FROM ranked WHERE i."id" = ranked."id";
    `);

    const after = await stack.prisma.incident.findMany({
      where: { tenantId },
      select: { id: true, number: true },
      orderBy: { number: 'asc' },
    });
    // sequential 1..N with no gaps/dupes
    expect(after.map((r) => r.number)).toEqual(before.map((_, i) => i + 1));
    // and the ordering matches created_at order (oldest = 1)
    expect(after.map((r) => r.id)).toEqual(before.map((r) => r.id));
  });
});
