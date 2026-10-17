// overview.integration-spec.ts — the org home page in one read, plus the cache
// headers on the slow reads (specs/20261017-request-load-and-caching, phases 3
// and 5). Boots the real stack and proves what the unit specs cannot: the
// module graph resolves at runtime, the four sources answer for a real tenant,
// another tenant's data never appears, and a non-member is refused.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('org overview + cache headers integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slugA = 'overview-a';
  const slugB = 'overview-b';
  let tokenA: string;
  let tokenB: string;

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  async function createIncident(slug: string, token: string): Promise<string> {
    const res = await request(server).post(`/o/${slug}/incidents`).set(auth(token)).expect(201);
    return (res.body as { id: string }).id;
  }

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    tokenA = await onboardUser(stack.app, 'overview-owner-a@example.com');
    await request(server).post('/onboarding/organizations').set(auth(tokenA)).send({ name: 'Overview A', slug: slugA }).expect(201);
    tokenB = await onboardUser(stack.app, 'overview-owner-b@example.com');
    await request(server).post('/onboarding/organizations').set(auth(tokenB)).send({ name: 'Overview B', slug: slugB }).expect(201);

    await createIncident(slugA, tokenA);
    await createIncident(slugA, tokenA);
    await createIncident(slugB, tokenB);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  it('answers all four parts for the tenant, with nothing unavailable', async () => {
    const res = await request(server).get(`/o/${slugA}/overview`).set(auth(tokenA)).expect(200);
    const o = res.body as {
      metrics: { totalIncidents: number } | null;
      incidents: Array<{ displayId: string }> | null;
      improvements: unknown[] | null;
      memory: unknown[] | null;
      unavailable: string[];
    };
    expect(o.unavailable).toEqual([]);
    expect(o.metrics?.totalIncidents).toBe(2);
    expect(o.incidents).toHaveLength(2);
    // The human-readable id, never a raw uuid.
    expect(o.incidents!.every((i) => i.displayId.startsWith('Overview A '))).toBe(true);
    expect(Array.isArray(o.improvements)).toBe(true);
    expect(Array.isArray(o.memory)).toBe(true);
  }, 60_000);

  it("never shows another tenant's incidents", async () => {
    const res = await request(server).get(`/o/${slugB}/overview`).set(auth(tokenB)).expect(200);
    const o = res.body as { metrics: { totalIncidents: number } | null; incidents: Array<{ displayId: string }> | null };
    expect(o.metrics?.totalIncidents).toBe(1);
    expect(o.incidents).toHaveLength(1);
    expect(o.incidents![0]!.displayId.startsWith('Overview B ')).toBe(true);
  }, 60_000);

  it('requires authentication', async () => {
    await request(server).get(`/o/${slugA}/overview`).expect(401);
  });

  it('refuses a member of another organization', async () => {
    const res = await request(server).get(`/o/${slugA}/overview`).set(auth(tokenB));
    expect([401, 403, 404]).toContain(res.status);
    expect(JSON.stringify(res.body)).not.toContain('totalIncidents');
  });

  it('is not browser-cached: it carries the live open-incidents list', async () => {
    const res = await request(server).get(`/o/${slugA}/overview`).set(auth(tokenA)).expect(200);
    expect(res.headers['cache-control']).toBeUndefined();
  });

  it.each([
    ['org metrics', `/o/${slugA}/metrics`],
    ['SLO definitions', `/o/${slugA}/slo`],
    ['my organizations', '/me/organizations'],
  ])('%s is private, per-token and revalidatable', async (_name, path) => {
    const res = await request(server).get(path).set(auth(tokenA)).expect(200);
    expect(res.headers['cache-control']).toBe('private, max-age=30, stale-while-revalidate=60');
    expect(res.headers['vary']).toMatch(/Authorization/);
    expect(res.headers['etag']).toBeDefined();
  });

  it.each([
    ['my profile', '/me'],
    ['improvements', `/o/${slugA}/improvements`],
  ])('%s is NOT cached by the browser (an edit refetches it)', async (_name, path) => {
    const res = await request(server).get(path).set(auth(tokenA)).expect(200);
    expect(res.headers['cache-control']).toBeUndefined();
  });
});
