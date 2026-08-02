// incidents-list.integration-spec.ts — feature 019c, envelope updated by
// feature 047 (#122). Boots the real stack: create a couple of incidents,
// drive their state, then GET /o/:slug/incidents and assert the projected
// listing (`{ items, nextCursor }`, newest-by-number first, read-model
// columns) + auth. Pagination itself is covered by
// incident-pagination.integration-spec.ts.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('incidents list (feature 019c) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'explorer-org';
  let token: string;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'explorer-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Explorer Org', slug }).expect(201);

    const a = (await request(server).post(`/o/${slug}/incidents`).set(auth()).expect(201)).body as { id: string };
    await request(server).post(`/o/${slug}/incidents/${a.id}/events`).set(auth()).send({ type: 'incident.opened', expectedSeq: 0, payload: { title: 'Checkout 5xx', status: 'open', severity: 'sev1' } }).expect(201);
    await request(server).post(`/o/${slug}/incidents/${a.id}/events`).set(auth()).send({ type: 'status.changed', expectedSeq: 1, payload: { status: 'resolved' } }).expect(201);
    const b = (await request(server).post(`/o/${slug}/incidents`).set(auth()).expect(201)).body as { id: string };
    await request(server).post(`/o/${slug}/incidents/${b.id}/events`).set(auth()).send({ type: 'incident.opened', expectedSeq: 0, payload: { title: 'Latency spike', status: 'open', severity: 'sev2' } }).expect(201);
  }, 180_000);

  afterAll(async () => { await stack?.app?.close(); });

  it('lists incidents with projected title/status/severity (read-only)', async () => {
    const res = await request(server).get(`/o/${slug}/incidents`).set(auth()).expect(200);
    const body = res.body as {
      items: Array<{ id: string; number: number; title: string | null; status: string | null; severity: string | null; createdAt: string }>;
      nextCursor: string | null;
    };
    expect(body.nextCursor).toBeNull();
    const list = body.items;
    expect(list).toHaveLength(2);
    const titles = list.map((i) => i.title);
    expect(titles).toEqual(expect.arrayContaining(['Checkout 5xx', 'Latency spike']));
    const resolved = list.find((i) => i.title === 'Checkout 5xx');
    expect(resolved?.status).toBe('resolved');
    expect(resolved?.severity).toBe('sev1');
    // newest first (number descending — the total order feature 047 pages on)
    expect(list[0].number).toBeGreaterThanOrEqual(list[1].number);
  }, 60_000);

  it('requires authentication (401 without a token)', async () => {
    await request(server).get(`/o/${slug}/incidents`).expect(401);
  });
});
