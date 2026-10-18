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

  /** Append at the current timeline head, retrying the optimistic-concurrency
   * 409 (the helper the governance specs carry). Feature 20260904-095747
   * (FR-021): `POST /o/:slug/incidents` declares the incident itself with an
   * `incident.opened` at seq 0, so the title-setting declaration below is the
   * web's second one and lands at the head, never at 0. */
  async function postEvent(incidentId: string, type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tl = (await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).expect(200)).body as Array<{ seq?: number }>;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server).post(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).send({ type, expectedSeq, payload });
      if (res.status === 201) return expectedSeq;
      if (res.status !== 409) throw new Error(`postEvent(${type}) -> ${res.status}: ${JSON.stringify(res.body)}`);
    }
    throw new Error(`postEvent(${type}): still conflicting after 8 attempts`);
  }

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'explorer-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Explorer Org', slug }).expect(201);

    const a = (await request(server).post(`/o/${slug}/incidents`).set(auth()).expect(201)).body as { id: string };
    await postEvent(a.id, 'incident.opened', { title: 'Checkout 5xx', status: 'open', severity: 'sev1' });
    await postEvent(a.id, 'status.changed', { status: 'resolved' });
    const b = (await request(server).post(`/o/${slug}/incidents`).set(auth()).expect(201)).body as { id: string };
    await postEvent(b.id, 'incident.opened', { title: 'Latency spike', status: 'open', severity: 'sev2' });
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

  // specs/20261018-ui-overhaul (research R8): server-side Open / Closed / All and search.
  it('filters by open/closed and searches the title or number', async () => {
    type Page = { items: Array<{ title: string | null; status: string | null; number: number }> };
    const get = async (qs: string): Promise<Page> =>
      (await request(server).get(`/o/${slug}/incidents?${qs}`).set(auth()).expect(200)).body as Page;
    expect((await get('status=closed')).items.map((i) => i.title)).toEqual(['Checkout 5xx']);
    expect((await get('status=open')).items.map((i) => i.title)).toEqual(['Latency spike']);
    expect((await get('status=all')).items).toHaveLength(2);
    expect((await get('q=latency')).items.map((i) => i.title)).toEqual(['Latency spike']);
    const checkout = (await get('q=checkout')).items[0];
    expect((await get(`q=${checkout.number}`)).items.map((i) => i.title)).toContain('Checkout 5xx');
    expect((await get('status=open&q=checkout')).items).toHaveLength(0);
    await request(server).get(`/o/${slug}/incidents?status=bogus`).set(auth()).expect(400);
    // An all-digit search past INT4 searches the title alone: a 200, not a Prisma 500.
    expect((await get('q=99999999999')).items).toHaveLength(0);
    // Empty and whitespace-only q mean no search.
    expect((await get('q=')).items).toHaveLength(2);
    expect((await get('q=%20')).items).toHaveLength(2);
  }, 60_000);

  it('requires authentication (401 without a token)', async () => {
    await request(server).get(`/o/${slug}/incidents`).expect(401);
  });
});
