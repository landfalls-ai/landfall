// T033 — onboarding integration: register (native, US1) → create org, plus
// tenant isolation across two independently-owned organizations. Feature
// 037 replaced magic-link with native register/login as the default
// onboarding path; onboardUser() (flows.ts) now drives register/login.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('onboarding (US1/US2) integration', () => {
  let stack: IntegrationStack;
  let server: Server;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('onboards via native registration and creates a first organization', async () => {
    const token = await onboardUser(stack.app, 'founder-a@example.com');

    const res = await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Acme A', slug: 'acme-a' })
      .expect(201);

    expect(res.body.slug).toBe('acme-a');
    expect(res.body.workspaceUrl).toContain('/o/acme-a');
    expect(res.body.id).toBeDefined();
  });

  it('enforces tenant isolation between two organizations', async () => {
    // Owner A already created acme-a above; confirm they can read it.
    const tokenA = await onboardUser(stack.app, 'founder-a@example.com');
    await request(server)
      .get('/o/acme-a/organization')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    // A second, unrelated owner creates their own org.
    const tokenB = await onboardUser(stack.app, 'founder-b@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ name: 'Beta B', slug: 'beta-b' })
      .expect(201);

    // Owner B must NOT be able to read owner A's organization.
    const res = await request(server)
      .get('/o/acme-a/organization')
      .set('Authorization', `Bearer ${tokenB}`);
    expect([403, 404]).toContain(res.status);
  });
});
