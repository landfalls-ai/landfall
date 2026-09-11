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
  // specs/335-mock-adapter-registry-decision: `mock` is registered only under
  // an explicit opt-in flag now (FR-006) — this suite exercises it through
  // the real controller, so it opts in exactly the way
  // `marketplace.integration-spec.ts` already does for `LANDFALL_FAKE_SOURCE`.
  const previousMockFlag = process.env.LANDFALL_MOCK_PROVIDER;

  beforeAll(async () => {
    process.env.LANDFALL_MOCK_PROVIDER = '1';
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'integ-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Integ Org', slug }).expect(201);
  }, 180_000);

  afterAll(async () => {
    if (previousMockFlag === undefined) delete process.env.LANDFALL_MOCK_PROVIDER;
    else process.env.LANDFALL_MOCK_PROVIDER = previousMockFlag;
    await stack?.app?.close();
  });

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
    // specs/106-url-ssrf-boundary: `baseUrl` is now checked at configure-time
    // (`checkUrlFields`) — a bare single-label hostname like `x` is refused
    // (it would resolve via the host's own DNS search domains, not a name a
    // tenant-supplied URL may rely on). `mock` is never in
    // `VERIFY_BEFORE_SAVE`, so this URL is never actually fetched — only its
    // address needs to be real/resolvable, hence `example.com` (a real,
    // IANA-operated domain), not a `.example`-TLD placeholder (reserved,
    // never resolves) or a bare label.
    await request(server).post(`/o/${slug}/integrations/mock/configure`).set(auth()).send({ config: { apiKey: 'sk-SECRET', baseUrl: 'https://example.com/mock' } }).expect(201);
    const res = await request(server).get(`/o/${slug}/integrations`).set(auth()).expect(200);
    const mock = (res.body as { providers: Array<{ id: string; configured: boolean; secretKeys: string[]; nonSecrets: Record<string, unknown> }> }).providers.find((p) => p.id === 'mock');
    expect(mock?.configured).toBe(true);
    expect(mock?.secretKeys).toContain('apiKey');
    expect(mock?.nonSecrets).toMatchObject({ baseUrl: 'https://example.com/mock' });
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

  // ── 604-aws-iam-onboarding: the guided AWS IAM-role onboarding wizard ────
  describe('AWS role-setup wizard (604-aws-iam-onboarding)', () => {
    const awsSlug = 'integ-aws-org';
    let awsToken: string;

    beforeAll(async () => {
      awsToken = await onboardUser(stack.app, 'integ-aws-owner@example.com');
      await request(server)
        .post('/onboarding/organizations')
        .set('Authorization', `Bearer ${awsToken}`)
        .send({ name: 'Integ AWS Org', slug: awsSlug })
        .expect(201);
    }, 60_000);

    const awsAuth = () => ({ Authorization: `Bearer ${awsToken}` });

    it('T011: GET /role-setup 404s ("never started") before POST is ever called', async () => {
      await request(server).get(`/o/${awsSlug}/integrations/aws/role-setup`).set(awsAuth()).expect(404);
    });

    it('T011: POST starts a draft with a high-entropy external id; GET reads the same value back', async () => {
      const started = (await request(server).post(`/o/${awsSlug}/integrations/aws/role-setup`).set(awsAuth()).expect(201)).body as {
        connectionId: string;
        externalId: string;
      };
      expect(started.connectionId).toBe('__pending_role_setup__');
      expect(started.externalId.length).toBeGreaterThan(30);

      const got = (await request(server).get(`/o/${awsSlug}/integrations/aws/role-setup`).set(awsAuth()).expect(200)).body;
      expect(got).toEqual(started);
    });

    it('T011/T006: starting a SECOND draft overwrites the first (a fresh, different external id) — never a second row', async () => {
      const first = (await request(server).post(`/o/${awsSlug}/integrations/aws/role-setup`).set(awsAuth()).expect(201)).body as { externalId: string };
      const second = (await request(server).post(`/o/${awsSlug}/integrations/aws/role-setup`).set(awsAuth()).expect(201)).body as { externalId: string };
      expect(second.externalId).not.toEqual(first.externalId);
    });

    it('T011: the draft never appears in GET aws/connections (depends on the M2 listConnections filter)', async () => {
      await request(server).post(`/o/${awsSlug}/integrations/aws/role-setup`).set(awsAuth()).expect(201);
      const res = (await request(server).get(`/o/${awsSlug}/integrations/aws/connections`).set(awsAuth()).expect(200)).body as {
        connections: Array<{ connectionId: string }>;
      };
      expect(res.connections.find((c) => c.connectionId === '__pending_role_setup__')).toBeUndefined();
    });

    it('T011/FR-019: DELETE performs the identical overwrite (never a real removal) — "start over" invalidates the shown value without losing the draft row', async () => {
      const before = (await request(server).post(`/o/${awsSlug}/integrations/aws/role-setup`).set(awsAuth()).expect(201)).body as { externalId: string };
      await request(server).delete(`/o/${awsSlug}/integrations/aws/role-setup`).set(awsAuth()).expect(200).expect({ removed: true });
      const after = (await request(server).get(`/o/${awsSlug}/integrations/aws/role-setup`).set(awsAuth()).expect(200)).body as { externalId: string };
      expect(after.externalId).not.toEqual(before.externalId);
    });

    it('T011/FR-019: abandoning and restarting any number of times keeps the abandoned-attempt count bounded — never accumulates', async () => {
      for (let i = 0; i < 5; i++) {
        await request(server).post(`/o/${awsSlug}/integrations/aws/role-setup`).set(awsAuth()).expect(201);
        await request(server).delete(`/o/${awsSlug}/integrations/aws/role-setup`).set(awsAuth()).expect(200);
      }
      // Still exactly zero real "aws" connections and the draft is not one either.
      const res = (await request(server).get(`/o/${awsSlug}/integrations/aws/connections`).set(awsAuth()).expect(200)).body as { connections: unknown[] };
      expect(res.connections).toHaveLength(0);
    });

    it('T015: GET trust-policy 404s when no draft exists for a fresh organization', async () => {
      const otherToken = await onboardUser(stack.app, 'integ-aws-owner-2@example.com');
      const otherSlug = 'integ-aws-org-2';
      await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${otherToken}`).send({ name: 'Integ AWS Org 2', slug: otherSlug }).expect(201);
      await request(server).get(`/o/${otherSlug}/integrations/aws/role-setup/trust-policy`).set({ Authorization: `Bearer ${otherToken}` }).expect(404);
    });

    it('T015: GET trust-policy answers honestly (available:true naming the draft external id, or available:false) — the exact same identity/honesty contract as aws/onboarding-info', async () => {
      const draft = (await request(server).post(`/o/${awsSlug}/integrations/aws/role-setup`).set(awsAuth()).expect(201)).body as { externalId: string };
      const res = (await request(server).get(`/o/${awsSlug}/integrations/aws/role-setup/trust-policy`).set(awsAuth()).expect(200)).body as
        | { available: true; principalArn: string; document: { Statement: Array<{ Condition: { StringEquals: Record<string, string> } }> } }
        | { available: false; reason: string };
      if (res.available) {
        expect(res.principalArn).toMatch(/^arn:aws[a-z-]*:iam::\d{12}:/);
        expect(res.document.Statement[0].Condition.StringEquals['sts:ExternalId']).toBe(draft.externalId);
      } else {
        expect(typeof res.reason).toBe('string');
      }
    });

    it('T021: GET permission-policy needs no draft/connection at all — a pure function of query params', async () => {
      const res = (await request(server).get(`/o/${awsSlug}/integrations/aws/role-setup/permission-policy`).set(awsAuth()).expect(200)).body as {
        document: { Statement: Array<{ Sid: string }> };
        notes: string[];
      };
      expect(res.document.Statement.map((s) => s.Sid)).toEqual(['LandfallCloudWatchMetrics', 'LandfallCloudWatchLogsDiscovery', 'LandfallCloudWatchLogsRead']);
      expect(res.notes.length).toBeGreaterThan(0);
    });

    it('T021: GET permission-policy with both addons requested returns 5 distinct statements', async () => {
      const res = (
        await request(server)
          .get(`/o/${awsSlug}/integrations/aws/role-setup/permission-policy?addons=architecture-map,optional-capabilities`)
          .set(awsAuth())
          .expect(200)
      ).body as { document: { Statement: Array<{ Sid: string }> } };
      expect(res.document.Statement.map((s) => s.Sid)).toEqual([
        'LandfallCloudWatchMetrics',
        'LandfallCloudWatchLogsDiscovery',
        'LandfallCloudWatchLogsRead',
        'LandfallArchitectureMap',
        'LandfallOptionalCapabilities',
      ]);
    });

    it('T029 (partial — see report): POST role-setup/complete 409s on an externalId mismatch, without attempting AssumeRole', async () => {
      await request(server).post(`/o/${awsSlug}/integrations/aws/role-setup`).set(awsAuth()).expect(201);
      await request(server)
        .post(`/o/${awsSlug}/integrations/aws/role-setup/complete`)
        .set(awsAuth())
        .send({ roleArn: 'arn:aws:iam::111122223333:role/landfall-readonly', externalId: 'not-the-real-one', region: 'us-east-1' })
        .expect(409);
    });

    it('T029 (partial — see report): POST role-setup/complete 404s when no draft exists', async () => {
      const otherToken = await onboardUser(stack.app, 'integ-aws-owner-3@example.com');
      const otherSlug = 'integ-aws-org-3';
      await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${otherToken}`).send({ name: 'Integ AWS Org 3', slug: otherSlug }).expect(201);
      await request(server)
        .post(`/o/${otherSlug}/integrations/aws/role-setup/complete`)
        .set({ Authorization: `Bearer ${otherToken}` })
        .send({ roleArn: 'arn:aws:iam::111122223333:role/landfall-readonly', externalId: 'x', region: 'us-east-1' })
        .expect(404);
    });

    // NOTE (T029/T035 scope — recorded rather than silently skipped): the
    // shared `startLocalStack()` fixture (libs/testing/src/localstack.ts)
    // does not enable LocalStack's `iam`/`sts` services, and LocalStack
    // Community does not reliably enforce IAM policy authorization even when
    // they are enabled. A genuine end-to-end "create a real LocalStack role
    // via the shown CLI snippet, complete the wizard, then narrow the policy
    // and see the resource-access diagnostic report a real AWS denial
    // message" run is therefore not exercised here — it needs a
    // separately-reviewed extension to that shared fixture (or a real AWS
    // sandbox account) to be meaningful rather than flaky. What IS covered
    // above/below is everything reachable without a successful real
    // AssumeRole: the draft lifecycle end to end (including the M1/FR-019
    // bounds), the externalId round-trip guard, and the resource-access
    // route's 404 path.

    it('T035 (partial — see note above): POST resource-access-check 404s for an unconfigured connection id', async () => {
      await request(server).post(`/o/${awsSlug}/integrations/aws/connections/default/resource-access-check`).set(awsAuth()).expect(404);
    });
  });
});
