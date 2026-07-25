// oncall-egress-mode.integration-spec.ts — feature 028 US4 GATE (Testcontainers).
// Verifies the DEFAULT-DENY egress posture WITHOUT ever making a real Slack/
// PagerDuty call: real egress is off unless a tenant admin has BOTH configured
// provider creds AND explicitly enabled it, it is per-tenant isolated, and provider
// secrets are never returned by any read API (SC-004/SC-008/SC-009/FR-016/FR-018).
//
// NOTE: we deliberately do NOT drive an approved send with real egress enabled —
// that would attempt a real slack.com call. The real SlackCommsAdapter selection +
// tenant-scoped credential use (never another tenant's) is unit-tested with a fake
// sender in libs/comms/test/slack-comms-adapter.spec.ts.
import request from 'supertest';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('on-call real-egress posture (feature 028 US4)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let tokenA: string;
  let tokenB: string;
  const slugA = 'egress-org-a';
  const slugB = 'egress-org-b';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    tokenA = await onboardUser(stack.app, stack.mailhogApiUrl, 'egress-a-owner@example.com');
    tokenB = await onboardUser(stack.app, stack.mailhogApiUrl, 'egress-b-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${tokenA}`).send({ name: 'Egress Org A', slug: slugA }).expect(201);
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${tokenB}`).send({ name: 'Egress Org B', slug: slugB }).expect(201);
  }, 180_000);

  afterAll(async () => { await stack?.app?.close(); });

  const authA = (): { Authorization: string } => ({ Authorization: `Bearer ${tokenA}` });
  const authB = (): { Authorization: string } => ({ Authorization: `Bearer ${tokenB}` });

  it('default: no creds, not enabled → realEgressEnabled false (simulation only)', async () => {
    const s = (await request(server).get(`/o/${slugA}/oncall/egress`).set(authA()).expect(200)).body as { slackConfigured: boolean; realEgressEnabled: boolean };
    expect(s.slackConfigured).toBe(false);
    expect(s.realEgressEnabled).toBe(false);
  }, 60_000);

  it('enabling WITHOUT Slack creds does NOT turn on real egress (creds required, default-deny)', async () => {
    const s = (await request(server).put(`/o/${slugA}/oncall/egress`).set(authA()).send({ enabled: true }).expect(200)).body as { realEgressEnabled: boolean };
    expect(s.realEgressEnabled).toBe(false); // enable flag set, but no creds → still simulated
  }, 60_000);

  it('creds + enabled → realEgressEnabled true, and it is per-tenant isolated', async () => {
    // Configure Slack creds for tenant A (a fake token — never used to call Slack here).
    await request(server).post(`/o/${slugA}/integrations/slack/configure`).set(authA()).send({ config: { botToken: 'xoxb-fake-not-used' } }).expect(201);
    const a = (await request(server).get(`/o/${slugA}/oncall/egress`).set(authA()).expect(200)).body as { slackConfigured: boolean; realEgressEnabled: boolean };
    expect(a.slackConfigured).toBe(true);
    expect(a.realEgressEnabled).toBe(true); // creds + previously-enabled flag

    // Tenant B configured neither → stays default-deny (no cross-tenant bleed, FR-018).
    const b = (await request(server).get(`/o/${slugB}/oncall/egress`).set(authB()).expect(200)).body as { realEgressEnabled: boolean };
    expect(b.realEgressEnabled).toBe(false);
  }, 60_000);

  it('provider secrets are NEVER returned by any read API (SC-009)', async () => {
    const list = (await request(server).get(`/o/${slugA}/integrations`).set(authA()).expect(200)).body as { providers: Array<{ id: string; secretKeys?: string[]; nonSecrets?: Record<string, unknown> }> };
    const slack = list.providers.find((p) => p.id === 'slack');
    expect(slack?.secretKeys).toContain('botToken'); // the KEY is listed…
    // …but no configured secret VALUE appears anywhere in the response body.
    expect(JSON.stringify(list)).not.toContain('xoxb-fake-not-used');
  }, 60_000);

  it('disabling real egress returns to simulation (audited admin toggle)', async () => {
    const s = (await request(server).put(`/o/${slugA}/oncall/egress`).set(authA()).send({ enabled: false }).expect(200)).body as { realEgressEnabled: boolean };
    expect(s.realEgressEnabled).toBe(false);
  }, 60_000);
});
