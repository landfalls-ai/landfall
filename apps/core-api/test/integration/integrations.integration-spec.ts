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
    token = await onboardUser(stack.app, 'integ-owner@example.com');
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

  it('081: a health check naming a SAVED connection with NO config verifies the STORED config, not an empty one', async () => {
    // Save a mock connection through the wizard path (its secret goes to the
    // secrets backend, never back to a client)...
    await request(server)
      .post(`/o/${slug}/integrations/mock/configure`)
      .set(auth())
      .send({ config: { apiKey: 'sk-stored-123' } })
      .expect(201);
    // ...then health-check it BY ID ONLY — the exact call `landfall connect
    // aws` and the 079 runbook make, which used to fail with "missing
    // required: apiKey" because an empty object was verified instead.
    const res = (
      await request(server)
        .post(`/o/${slug}/integrations/mock/health-check`)
        .set(auth())
        .send({ connectionId: 'default' })
        .expect(200)
    ).body as { ok: boolean; status: string };
    expect(res).toMatchObject({ ok: true, status: 'connected' });
  }, 60_000);

  // ── Feature 081 (issue #1168): GET aws/onboarding-info ────────────────────
  it('081: an admin gets the onboarding-info capability answer, and it never carries a secret', async () => {
    const res = await request(server).get(`/o/${slug}/integrations/aws/onboarding-info`).set(auth()).expect(200);
    const body = res.body as { available: boolean; principalArn?: string; reason?: string };
    // The containerized env points AWS_ENDPOINT_URL at LocalStack for the
    // secrets backend but the STS default chain may or may not resolve — BOTH
    // shapes are legitimate here; what is contractual is the SHAPE and the
    // absence of secret material (FR-001/FR-003).
    if (body.available) {
      expect(body.principalArn).toMatch(/^arn:aws[a-z-]*:iam::\d{12}:/);
    } else {
      expect(typeof body.reason).toBe('string');
      expect(body.reason!.length).toBeGreaterThan(0);
    }
    for (const key of Object.keys(body)) {
      expect(key.toLowerCase()).not.toMatch(/secret|token|credential|password/);
    }
  });

  it('081: a non-member is refused from onboarding-info exactly like the sibling admin routes', async () => {
    const outsider = await onboardUser(stack.app, 'integ-outsider@example.com');
    const info = await request(server)
      .get(`/o/${slug}/integrations/aws/onboarding-info`)
      .set('Authorization', `Bearer ${outsider}`);
    const sibling = await request(server)
      .get(`/o/${slug}/integrations`)
      .set('Authorization', `Bearer ${outsider}`);
    expect(info.status).toBeGreaterThanOrEqual(400);
    // Identical refusal to the controller's other admin-gated routes — the
    // capability answer (available:false) is 200 and therefore structurally
    // distinct from this authorization refusal (FR-003).
    expect(info.status).toBe(sibling.status);
  });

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
