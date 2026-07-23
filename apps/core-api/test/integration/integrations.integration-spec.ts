// integrations.integration-spec.ts — feature 018b. Boots the real stack: an org
// admin lists providers (safe descriptors, no secrets) and runs a provider health
// check with wizard-entered config → connected (approve) / failed (deny). No real
// provider — the mock template adapter; real creds are user-supplied at request time.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('integrations framework (feature 018) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'integ-org';
  let token: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, stack.mailhogApiUrl, 'integ-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Integ Org', slug }).expect(201);
  }, 180_000);

  afterAll(async () => { await stack?.app?.close(); });

  const auth = () => ({ Authorization: `Bearer ${token}` });

  it('lists providers as safe descriptors (capabilities + schema, no secret values)', async () => {
    const res = (await request(server).get(`/o/${slug}/integrations`).set(auth()).expect(200)).body as { providers: Array<{ id: string; capabilities: string[]; configSchema: { fields: Array<{ key: string; type: string }> } }> };
    const mock = res.providers.find((p) => p.id === 'mock');
    expect(mock).toBeDefined();
    expect(mock!.capabilities).toContain('chat');
    expect(mock!.configSchema.fields.some((f) => f.type === 'secret')).toBe(true);
    expect(JSON.stringify(res)).not.toContain('sk-'); // no credential material in the listing
  });

  it('health-check: connected on valid config (approve), failed on missing required (deny)', async () => {
    const ok = (await request(server).post(`/o/${slug}/integrations/mock/health-check`).set(auth()).send({ config: { apiKey: 'sk-123' } }).expect(200)).body as { ok: boolean; status: string };
    expect(ok).toMatchObject({ ok: true, status: 'connected' });

    const fail = (await request(server).post(`/o/${slug}/integrations/mock/health-check`).set(auth()).send({ config: {} }).expect(200)).body as { ok: boolean; status: string; detail: string };
    expect(fail).toMatchObject({ ok: false, status: 'failed' });
    expect(fail.detail).toContain('apiKey');
  }, 60_000);

  it('configure persists status; the listing shows configured + secret keys but NO secret value', async () => {
    await request(server).post(`/o/${slug}/integrations/mock/configure`).set(auth()).send({ config: { apiKey: 'sk-SECRET', baseUrl: 'https://x' } }).expect(201);
    const res = await request(server).get(`/o/${slug}/integrations`).set(auth()).expect(200);
    const mock = (res.body as { providers: Array<{ id: string; configured: boolean; secretKeys: string[]; nonSecrets: Record<string, unknown> }> }).providers.find((p) => p.id === 'mock');
    expect(mock?.configured).toBe(true);
    expect(mock?.secretKeys).toContain('apiKey');
    expect(mock?.nonSecrets).toMatchObject({ baseUrl: 'https://x' });
    expect(JSON.stringify(res.body)).not.toContain('sk-SECRET'); // secret VALUE never returned
    // configure with missing required is rejected
    await request(server).post(`/o/${slug}/integrations/mock/configure`).set(auth()).send({ config: {} }).expect(400);
  }, 60_000);

  it('a health check on a configured integration records freshness in the listing (019d)', async () => {
    // mock is configured by the previous test; run a passing health check.
    await request(server).post(`/o/${slug}/integrations/mock/health-check`).set(auth()).send({ config: { apiKey: 'sk-123' } }).expect(200);
    const res = await request(server).get(`/o/${slug}/integrations`).set(auth()).expect(200);
    const mock = (res.body as { providers: Array<{ id: string; lastHealthStatus: string | null; healthFreshness: string }> }).providers.find((p) => p.id === 'mock');
    expect(mock?.lastHealthStatus).toBe('connected');
    expect(mock?.healthFreshness).toBe('fresh'); // just checked → within the window
    // an UNconfigured provider was never checked → 'never'
    const slack = (res.body as { providers: Array<{ id: string; healthFreshness: string }> }).providers.find((p) => p.id === 'slack');
    expect(slack?.healthFreshness).toBe('never');
  }, 60_000);
});
