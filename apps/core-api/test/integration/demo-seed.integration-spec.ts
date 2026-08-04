// demo-seed.integration-spec.ts — feature 019c. With SEED_DEMO_INCIDENTS=true, creating
// an org seeds demo incidents so the dashboard is explorable on day one. Boots the real
// stack (env set BEFORE startStack) and asserts the seeded incidents appear in the list.
process.env.SEED_DEMO_INCIDENTS = 'true';

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('demo incident seeding (feature 019c) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'seeded-org';
  let token: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'seeded-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Seeded Org', slug }).expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
    delete process.env.SEED_DEMO_INCIDENTS;
  });

  it('a newly created org has explorable demo incidents (spanning lifecycle)', async () => {
    const res = await request(server).get(`/o/${slug}/incidents`).set({ Authorization: `Bearer ${token}` }).expect(200);
    const body = res.body as { items: Array<{ title: string | null; status: string | null; severity: string | null }>; nextCursor: string | null };
    const list = body.items;
    expect(list.length).toBeGreaterThanOrEqual(3);
    expect(list.some((i) => i.title === 'CloudFront 5xx spike (eu-west-1)')).toBe(true);
    // at least one resolved and at least one still-open, so the dashboard shows a lifecycle mix
    expect(list.some((i) => i.status === 'resolved')).toBe(true);
    expect(list.some((i) => i.status !== 'resolved')).toBe(true);
  }, 60_000);

  it('metrics reflect the seeded incidents (non-null MTTR, counts > 0)', async () => {
    const res = await request(server).get(`/o/${slug}/metrics`).set({ Authorization: `Bearer ${token}` }).expect(200);
    const m = res.body as { totalIncidents: number; resolvedIncidents: number; mttrMs: number | null };
    expect(m.totalIncidents).toBeGreaterThanOrEqual(3);
    expect(m.resolvedIncidents).toBeGreaterThanOrEqual(1);
    expect(typeof m.mttrMs).toBe('number');
  }, 60_000);
});
