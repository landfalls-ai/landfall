// marketplace.integration-spec.ts, 20260906-204144-data-source-sdk (US5, T067;
// spec.md User Story 5, research R8, data-model §3). Testcontainers: real Postgres +
// NATS + OpenFGA + MailHog, the `governance-settings.integration-spec.ts` shape.
//
// What it covers: every bundled source is listed and installed by default (scenario 4:
// no row means installed); a member may read but not install (scenario 5); an uninstall
// hides the wizard card and the catalog entry for THIS organization only and a reinstall
// brings them back (scenario 2); an uninstall is refused with `has-connections` while a
// configured connection exists (scenario 3); the semantic audit rows carry
// `{ sourceId, before, after }`; and a read that resolved before the uninstall completed
// normally while the next read after it is refused `not-installed`.
//
// The read path uses the `fake` source (`LANDFALL_FAKE_SOURCE=1` is set before the stack
// builds, the dev gate `IntegrationsService` reads at construction) because its wizard
// verify needs no credential and no network, so a connection can be configured through
// the ordinary `POST .../integrations/fake/configure` route rather than seeded around it.
import request from 'supertest';
import type { Server } from 'node:http';
import type { MarketplaceListing } from '@landfall/contracts';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

interface AuditEntry {
  actorId: string;
  action: string;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
}

interface ProviderView {
  id: string;
  capabilities: string[];
}

interface RawResultView {
  source: string;
  partial?: boolean;
  error?: string;
  raw?: unknown;
}

describe('marketplace — GET/POST /o/:slug/marketplace (20260906-204144-data-source-sdk, US5)', () => {
  jest.setTimeout(300_000);

  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  let ownerSub: string;
  let memberToken: string;
  let otherToken: string;
  let incidentId: string;
  const slug = 'marketplace-org';
  const otherSlug = 'marketplace-org-2';
  const previousFakeFlag = process.env.LANDFALL_FAKE_SOURCE;

  const bearer = (t: string): { Authorization: string } => ({ Authorization: `Bearer ${t}` });
  const marketplace = (s = slug): string => `/o/${s}/marketplace`;

  const listings = async (s = slug, token = ownerToken): Promise<MarketplaceListing[]> =>
    (await request(server).get(marketplace(s)).set(bearer(token)).expect(200)).body.listings as MarketplaceListing[];
  const providerIds = async (s = slug): Promise<string[]> =>
    ((await request(server).get(`/o/${s}/integrations`).set(bearer(s === slug ? ownerToken : otherToken)).expect(200)).body
      .providers as ProviderView[]).map((p) => p.id);
  const catalogSources = async (s = slug): Promise<string[]> =>
    ((await request(server).get(`/o/${s}/plugins`).set(bearer(s === slug ? ownerToken : otherToken)).expect(200)).body
      .plugins as Array<{ source: string }>).map((p) => p.source);
  const invokeFake = async (operation = 'listMetrics'): Promise<RawResultView> =>
    (
      await request(server)
        .post(`/o/${slug}/incidents/${incidentId}/plugins/fake/invoke`)
        .set(bearer(ownerToken))
        .send({ operation, params: {} })
        .expect(201)
    ).body as RawResultView;

  beforeAll(async () => {
    process.env.LANDFALL_FAKE_SOURCE = '1';
    stack = await startStack();
    server = stack.app.getHttpServer();

    ownerToken = await onboardUser(stack.app, 'marketplace-owner@example.com');
    const org = await request(server).post('/onboarding/organizations').set(bearer(ownerToken)).send({ name: 'Marketplace Org', slug }).expect(201);
    ownerSub = org.body.ownerUserId as string;

    await request(server).post(`/o/${slug}/invitations`).set(bearer(ownerToken)).send({ email: 'marketplace-member@example.com', role: 'responder' }).expect(201);
    const inviteToken = await readTokenFromEmail(stack.mailhogApiUrl, 'marketplace-member@example.com');
    const accept = await request(server).post('/invitations/accept').send({ token: inviteToken }).expect(200);
    memberToken = accept.body.accessToken as string;

    otherToken = await onboardUser(stack.app, 'marketplace-owner2@example.com');
    await request(server).post('/onboarding/organizations').set(bearer(otherToken)).send({ name: 'Marketplace Org 2', slug: otherSlug }).expect(201);

    // Any open incident works for the invoke route's context resolution.
    const trig = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(bearer(ownerToken))
      .send({ title: 'marketplace probe', entityHint: 'service:web-edge', severity: 'sev3' })
      .expect(201);
    incidentId = trig.body.incidentId as string;
  }, 180_000);

  afterAll(async () => {
    if (previousFakeFlag === undefined) delete process.env.LANDFALL_FAKE_SOURCE;
    else process.env.LANDFALL_FAKE_SOURCE = previousFakeFlag;
    await stack?.stop();
  }, 60_000);

  it('lists every bundled telemetry source, installed by default with no explicit row (scenario 1 and 4)', async () => {
    const all = await listings();
    expect(all.length).toBeGreaterThan(0);
    for (const l of all) {
      expect(l.installed).toBe(true);
      expect(l.connectionCount).toBe(0);
      expect(l.changedAt).toBeUndefined();
      expect(['hosted', 'bundled']).toContain(l.transport);
    }
    const byId = new Map(all.map((l) => [l.id, l]));
    expect(byId.get('sentry')).toMatchObject({ transport: 'bundled', docsPath: 'integrations/sentry' });
    expect(byId.get('sentry')?.kinds.length).toBeGreaterThan(0);
    // 641-cortex-xdr-integration (M2 cascade): now telemetry-capable, so it appears
    // in the marketplace listing exactly like every other bundled source — it did
    // NOT under the original ['security']-only capability design.
    expect(byId.get('cortex-xdr')).toMatchObject({ transport: 'bundled', docsPath: 'integrations/cortex-xdr' });
    expect(byId.get('cortex-xdr')?.kinds).toEqual(['changes']);
    expect(byId.get('datadog')?.kinds).toEqual(expect.arrayContaining(['metrics', 'logs']));
    expect(byId.get('remote-source')).toMatchObject({ transport: 'hosted', kinds: ['metrics', 'logs'] });
    expect(byId.get('fake')).toMatchObject({ transport: 'bundled', kinds: ['metrics', 'logs'] });
    // epic #275: Azure/GCP's PLUGIN_BY_INTEGRATION entries are keyed by integration id
    // ('azure'/'gcp'), distinct from the plugins' own sourceId ('azure-monitor'/
    // 'gcp-monitoring' — research.md R0/S1) — this is the regression guard for R9 item 9.
    expect(byId.get('azure')).toMatchObject({ transport: 'bundled', kinds: expect.arrayContaining(['metrics', 'logs']) });
    expect(byId.get('gcp')).toMatchObject({ transport: 'bundled', kinds: expect.arrayContaining(['metrics', 'logs']) });
    // Only telemetry providers are marketplace sources.
    expect(byId.has('slack')).toBe(false);
    expect(byId.has('pagerduty')).toBe(false);
  });

  it('a member can read the marketplace but not install or uninstall (scenario 5)', async () => {
    await request(server).get(marketplace()).set(bearer(memberToken)).expect(200);
    await request(server).post(`${marketplace()}/sentry/uninstall`).set(bearer(memberToken)).expect(403);
    await request(server).post(`${marketplace()}/sentry/install`).set(bearer(memberToken)).expect(403);
    expect((await listings()).find((l) => l.id === 'sentry')?.installed).toBe(true);
  });

  it('refuses an unknown or non-source id with 404', async () => {
    await request(server).post(`${marketplace()}/no-such-source/uninstall`).set(bearer(ownerToken)).expect(404);
    await request(server).post(`${marketplace()}/slack/uninstall`).set(bearer(ownerToken)).expect(404);
  });

  it('uninstalling hides the wizard card for this organization only, and a reinstall brings it back (scenario 2)', async () => {
    expect(await providerIds()).toContain('sentry');
    const res = await request(server).post(`${marketplace()}/sentry/uninstall`).set(bearer(ownerToken)).expect(200);
    expect(res.body).toEqual({ installed: false });

    expect(await providerIds()).not.toContain('sentry');
    const listed = (await listings()).find((l) => l.id === 'sentry')!;
    expect(listed.installed).toBe(false);
    expect(listed.changedBy).toBe(ownerSub);
    expect(typeof listed.changedAt).toBe('string');

    // The other organization is untouched.
    expect(await providerIds(otherSlug)).toContain('sentry');
    expect((await listings(otherSlug, otherToken)).find((l) => l.id === 'sentry')?.installed).toBe(true);

    // And configuring the uninstalled source is refused with a pointer to the switch.
    const refused = await request(server)
      .post(`/o/${slug}/integrations/sentry/configure`)
      .set(bearer(ownerToken))
      .send({ config: { authToken: 'x', orgSlug: 'acme' } })
      .expect(400);
    expect(String(refused.body.message)).toMatch(/not installed/);

    const back = await request(server).post(`${marketplace()}/sentry/install`).set(bearer(ownerToken)).expect(200);
    expect(back.body).toEqual({ installed: true });
    expect(await providerIds()).toContain('sentry');
    expect((await listings()).find((l) => l.id === 'sentry')?.installed).toBe(true);
  });

  it('writes one semantic audit row per state change with { sourceId, before, after }, and none for a no-op', async () => {
    await request(server).post(`${marketplace()}/sentry/install`).set(bearer(ownerToken)).expect(200);
    const audit = (await request(server).get(`/o/${slug}/audit`).set(bearer(ownerToken)).expect(200)).body as AuditEntry[];
    const uninstalled = audit.filter((e) => e.action === 'marketplace.source.uninstalled');
    const installed = audit.filter((e) => e.action === 'marketplace.source.installed');
    expect(uninstalled).toHaveLength(1);
    expect(installed).toHaveLength(1);
    expect(uninstalled[0]).toMatchObject({ actorId: ownerSub, targetType: 'source', targetId: 'sentry' });
    expect(uninstalled[0]!.metadata).toMatchObject({ sourceId: 'sentry', before: true, after: false });
    expect(installed[0]!.metadata).toMatchObject({ sourceId: 'sentry', before: false, after: true });

    const otherAudit = (await request(server).get(`/o/${otherSlug}/audit`).set(bearer(otherToken)).expect(200)).body as AuditEntry[];
    expect(otherAudit.some((e) => e.action.startsWith('marketplace.source.'))).toBe(false);
  });

  it('refuses to uninstall a source with a configured connection (409 has-connections), then hides the catalog entry and refuses the next read once uninstalled (scenario 3, read path)', async () => {
    await request(server)
      .post(`/o/${slug}/integrations/fake/configure`)
      .set(bearer(ownerToken))
      .send({ config: { seed: 'marketplace' } })
      .expect(201);
    expect((await listings()).find((l) => l.id === 'fake')?.connectionCount).toBe(1);
    expect(await catalogSources()).toContain('fake');

    const refused = await request(server).post(`${marketplace()}/fake/uninstall`).set(bearer(ownerToken)).expect(409);
    expect(refused.body).toEqual({ reason: 'has-connections', connectionCount: 1 });
    expect((await listings()).find((l) => l.id === 'fake')?.installed).toBe(true);

    // A read against the installed source resolves and completes normally. The resolver
    // now holds that plugin in its 60-second credential cache.
    const before = await invokeFake();
    expect(before.partial).toBeFalsy();
    expect(before.source).toBe('fake');
    // The fake's `listMetrics` payload is `{ status, data: string[] }`.
    expect((before.raw as { data?: unknown[] }).data?.length).toBeGreaterThan(0);

    // Remove the connection, then the uninstall goes through.
    await request(server).delete(`/o/${slug}/integrations/fake/connections/default`).set(bearer(ownerToken)).expect(200);
    const gone = await request(server).post(`${marketplace()}/fake/uninstall`).set(bearer(ownerToken)).expect(200);
    expect(gone.body).toEqual({ installed: false });

    // The next read is refused `not-installed` ahead of the cache (not `not-configured`,
    // which the removed connection alone would have produced), and the catalog and the
    // wizard no longer offer the source.
    const after = await invokeFake();
    expect(after.partial).toBe(true);
    expect(after.error).toContain('not-installed');
    expect(await catalogSources()).not.toContain('fake');
    expect(await providerIds()).not.toContain('fake');
  });
});
