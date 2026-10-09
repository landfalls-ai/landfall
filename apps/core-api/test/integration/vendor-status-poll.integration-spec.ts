// vendor-status-poll.integration-spec.ts — specs/20260825-vendor-status-watch.
//
// M1/M2 REGRESSION COVERAGE AT THE REAL-STACK LEVEL (senior design review, explicitly demanded):
// a poll against a still-open advisory does NOT open a second incident, and a `resolved` status
// update DOES produce `trigger.recovered`. Also exercises RLS on the two new tenant tables.
//
// This harness applies schema via `prisma db push` (bootstrap.ts's own header), which never runs
// migration SQL — so the M1 SECURITY DEFINER tenant-discovery function does not exist here.
// `VendorStatusPollJob.processTenant` is public FOR EXACTLY THIS REASON (mirroring
// `ArchitectureIngestRecoverySweep.sweepTenant`'s own rationale) — called directly, bypassing
// `run()`'s discovery step, the same way that sweep's own integration tests do.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { VendorStatusPollJob } from '../../src/vendor-status/vendor-status-poll.job';

interface TimelineEvent { seq: number; type: string; payload: Record<string, unknown> }

/**
 * `OrganizationsService.create` mirrors the owner's admin relation into OpenFGA as
 * BEST-EFFORT ("the authorizer swallows errors, so a down FGA never breaks org creation" —
 * organizations.service.ts) — so a transient OpenFGA connectivity hiccup at org-creation time can
 * leave `POST /onboarding/organizations` returning 201 with NO admin tuple ever written, which no
 * amount of retrying the follow-up admin call then fixes. Retries the whole
 * create-org-then-first-admin-call sequence, not just the read, so a bad write actually gets a
 * second attempt.
 */
async function eventuallyAdmin<T>(fn: () => Promise<T>, attempts = 10, delayMs = 300): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

/** Creates a fresh org (own user, own slug) and confirms its owner's admin tuple actually landed
 * in OpenFGA before returning — retrying with a BRAND NEW org/user on failure, since a swallowed
 * write failure on a given org can never be fixed by re-checking the same org. */
async function createOrgWithWorkingAdmin(
  app: IntegrationStack['app'],
  server: Server,
  baseSlug: string,
  attempts = 5,
): Promise<{ ownerToken: string; slug: string; tenantId: string }> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i += 1) {
    const slug = `${baseSlug}-${i}`;
    const ownerToken = await onboardUser(app, `${baseSlug}-owner-${i}@example.com`);
    const org = await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: baseSlug, slug })
      .expect(201);
    const tenantId = org.body.id as string;
    try {
      // A cheap admin-gated probe (unsubscribe on a provider with no row is a no-op 204).
      await request(server).delete(`/o/${slug}/vendor-status/providers/cloudflare`).set('Authorization', `Bearer ${ownerToken}`).expect(204);
      return { ownerToken, slug, tenantId };
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  throw lastError;
}

describe('vendor status watch: poll-to-match-to-trigger + RLS (specs/20260825-vendor-status-watch)', () => {
  let stack: IntegrationStack;
  let server: Server;
  let slug: string;
  let ownerToken: string;
  let tenantId: string;
  let elementId: string;
  let pollJob: VendorStatusPollJob;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    // The `vendor-status-watch` flag: entitle the default starter plan for this throwaway
    // database only (each integration spec gets its own Postgres container).
    await stack.prisma.plan.update({ where: { key: 'starter' }, data: { featureFlags: { 'vendor-status-watch': true } } });

    ({ ownerToken, slug, tenantId } = await createOrgWithWorkingAdmin(stack.app, server, 'vendor-watch-org'));

    // A mapped external dependency the matcher can find (research.md R8's alias match).
    const element = await eventuallyAdmin(() =>
      request(server)
        .post(`/o/${slug}/architecture-map/elements`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ elementType: 'external_dependency', elementKey: 'cloudflare-cdn', title: 'Cloudflare CDN', summary: 'Edge caching', externalKind: 'saas' })
        .expect(201),
    );
    elementId = element.body.id as string;

    // auto-incident, no threshold (any severity opens) — FR-010.
    await eventuallyAdmin(() =>
      request(server)
        .put(`/o/${slug}/vendor-status/providers/cloudflare`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ responseLevel: 'auto-incident' })
        .expect(200),
    );

    pollJob = stack.app.get(VendorStatusPollJob);
  }, 180_000);

  afterAll(async () => { await stack?.stop(); }, 60_000);

  const events = async (id: string): Promise<TimelineEvent[]> =>
    (await request(server).get(`/o/${slug}/incidents/${id}/events`).set('Authorization', `Bearer ${ownerToken}`).expect(200)).body as TimelineEvent[];
  const types = (tl: TimelineEvent[]) => tl.map((e) => e.type);

  async function seedAdvisory(overrides: Partial<{ providerUpdatedAt: Date; resolvedAt: Date | null }> = {}) {
    return stack.prisma.vendorAdvisory.upsert({
      where: { provider_providerAdvisoryId: { provider: 'cloudflare', providerAdvisoryId: 'inc-e2e-1' } },
      create: {
        provider: 'cloudflare',
        providerAdvisoryId: 'inc-e2e-1',
        title: 'Elevated error rates in the CDN',
        impact: 'major',
        providerStatus: 'investigating',
        affectedComponents: [{ id: 'c1', name: 'CDN/Cache', status: 'degraded_performance' }],
        url: 'https://www.cloudflarestatus.com/incidents/inc-e2e-1',
        publishedAt: new Date('2026-09-10T09:00:00.000Z'),
        providerUpdatedAt: overrides.providerUpdatedAt ?? new Date('2026-09-10T09:05:00.000Z'),
        resolvedAt: overrides.resolvedAt ?? null,
        rawPayload: {},
        fetchedAt: new Date(),
      },
      update: {
        providerUpdatedAt: overrides.providerUpdatedAt ?? new Date('2026-09-10T09:05:00.000Z'),
        resolvedAt: overrides.resolvedAt ?? null,
        fetchedAt: new Date(),
      },
    });
  }

  it('M1: RLS is enforced on the two new tenant tables (a second tenant sees none of the first\'s rows)', async () => {
    const otherToken = await onboardUser(stack.app, 'vendor-watch-other@example.com');
    const otherSlug = 'vendor-watch-other-org';
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${otherToken}`).send({ name: 'Other Org', slug: otherSlug }).expect(201);

    const mine = await request(server).get(`/o/${slug}/vendor-status/providers`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    const cloudflareMine = (mine.body.providers as Array<{ provider: string; subscription: unknown }>).find((p) => p.provider === 'cloudflare');
    expect(cloudflareMine?.subscription).not.toBeNull();

    const theirs = await request(server).get(`/o/${otherSlug}/vendor-status/providers`).set('Authorization', `Bearer ${otherToken}`).expect(200);
    const cloudflareTheirs = (theirs.body.providers as Array<{ provider: string; subscription: unknown }>).find((p) => p.provider === 'cloudflare');
    expect(cloudflareTheirs?.subscription).toBeNull();
  });

  it('opens an incident naming the dependency, its confidence, and the advisory link (US1)', async () => {
    await seedAdvisory();
    await pollJob.processTenant(tenantId);

    const list = await request(server).get(`/o/${slug}/incidents?limit=50`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    const mine = (list.body.items as Array<{ id: string; title: string }>).filter((i) => i.title.includes('Cloudflare CDN'));
    expect(mine).toHaveLength(1);
    const id = mine[0].id;

    const seed = await events(id);
    const triggered = seed.find((e) => e.type === 'incident.triggered');
    expect(triggered?.payload).toMatchObject({
      source: 'vendor-status',
      ingest: 'internal',
      externalRef: { system: 'vendor-status', id: 'cloudflare:inc-e2e-1', deliveryId: 'cloudflare:inc-e2e-1:2026-09-10T09:05:00.000Z' },
    });
    expect(String(triggered?.payload.title)).toMatch(/Cloudflare CDN/);
  });

  it('M1/M2 REGRESSION: a still-open advisory\'s re-poll does NOT open a second incident', async () => {
    await seedAdvisory(); // unchanged provider_updated_at
    await pollJob.processTenant(tenantId);
    await pollJob.processTenant(tenantId); // a second cycle, still unchanged

    const list = await request(server).get(`/o/${slug}/incidents?limit=50`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    const mine = (list.body.items as Array<{ id: string; title: string }>).filter((i) => i.title.includes('Cloudflare CDN'));
    expect(mine).toHaveLength(1); // still exactly one incident (SC-004)
  });

  it('M2 REGRESSION: a resolved status update DOES produce trigger.recovered, without closing the incident', async () => {
    const list = await request(server).get(`/o/${slug}/incidents?limit=50`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    const mine = (list.body.items as Array<{ id: string; title: string }>).filter((i) => i.title.includes('Cloudflare CDN'));
    const id = mine[0].id;
    const before = await events(id);
    expect(types(before)).not.toContain('trigger.recovered');

    await seedAdvisory({ providerUpdatedAt: new Date('2026-09-10T10:00:00.000Z'), resolvedAt: new Date('2026-09-10T10:00:00.000Z') });
    await pollJob.processTenant(tenantId);

    const after = await events(id);
    expect(types(after)).toContain('trigger.recovered');
    expect(after.some((e) => e.type === 'status.changed')).toBe(false); // FR-015: never auto-resolves

    // A second cycle with the resolution unchanged is a true no-op (M2/M3 replay via deliveryId).
    await pollJob.processTenant(tenantId);
    const afterSecond = await events(id);
    expect(types(afterSecond).filter((t) => t === 'trigger.recovered')).toHaveLength(1);
  });

  it('FR-011/FR-012/US3: a notify-only match creates one "Declare incident" action; nothing opens until it is clicked', async () => {
    const { ownerToken: notifyToken, slug: notifySlug, tenantId: notifyTenantId } = await createOrgWithWorkingAdmin(stack.app, server, 'vendor-watch-notify-org');
    await request(server)
      .post(`/o/${notifySlug}/architecture-map/elements`)
      .set('Authorization', `Bearer ${notifyToken}`)
      .send({ elementType: 'external_dependency', elementKey: 'cloudflare-cdn', title: 'Cloudflare CDN', summary: 'Edge caching', externalKind: 'saas' })
      .expect(201);
    // FR-011: the default is notify-only.
    await request(server).put(`/o/${notifySlug}/vendor-status/providers/cloudflare`).set('Authorization', `Bearer ${notifyToken}`).send({ responseLevel: 'notify' }).expect(200);

    await stack.prisma.vendorAdvisory.upsert({
      where: { provider_providerAdvisoryId: { provider: 'cloudflare', providerAdvisoryId: 'inc-notify-1' } },
      create: {
        provider: 'cloudflare',
        providerAdvisoryId: 'inc-notify-1',
        title: 'Elevated error rates in the CDN',
        impact: 'major',
        providerStatus: 'investigating',
        affectedComponents: [{ id: 'c1', name: 'CDN/Cache', status: 'degraded_performance' }],
        url: 'https://www.cloudflarestatus.com/incidents/inc-notify-1',
        publishedAt: new Date('2026-09-10T09:00:00.000Z'),
        providerUpdatedAt: new Date('2026-09-10T09:05:00.000Z'),
        resolvedAt: null,
        rawPayload: {},
        fetchedAt: new Date(),
      },
      update: {},
    });
    await pollJob.processTenant(notifyTenantId);

    // Nothing opened automatically.
    const beforeDeclare = await request(server).get(`/o/${notifySlug}/incidents?limit=50`).set('Authorization', `Bearer ${notifyToken}`).expect(200);
    expect((beforeDeclare.body.items as unknown[]).length).toBe(0);

    const matches = await request(server).get(`/o/${notifySlug}/vendor-status/matches?outcome=notified`).set('Authorization', `Bearer ${notifyToken}`).expect(200);
    expect(matches.body.matches).toHaveLength(1);
    expect(matches.body.matches[0]).toMatchObject({ provider: 'cloudflare', matchedElementTitle: 'Cloudflare CDN', outcome: 'notified' });

    // FR-012: the single action.
    const declare = await request(server)
      .post(`/o/${notifySlug}/vendor-status/matches/${matches.body.matches[0].id}/declare`)
      .set('Authorization', `Bearer ${notifyToken}`)
      .expect(201);
    expect(declare.body.outcome).toBe('opened');

    const afterDeclare = await request(server).get(`/o/${notifySlug}/incidents?limit=50`).set('Authorization', `Bearer ${notifyToken}`).expect(200);
    expect((afterDeclare.body.items as unknown[]).length).toBe(1);
  });

  it('FR-004/SC-006: an org with no map content receives no alerts under any advisory volume', async () => {
    const { ownerToken: emptyMapToken, slug: emptySlug, tenantId: emptyTenantId } = await createOrgWithWorkingAdmin(stack.app, server, 'vendor-watch-empty-org');
    await request(server).put(`/o/${emptySlug}/vendor-status/providers/cloudflare`).set('Authorization', `Bearer ${emptyMapToken}`).send({ responseLevel: 'auto-incident' }).expect(200);

    await pollJob.processTenant(emptyTenantId);

    const list = await request(server).get(`/o/${emptySlug}/incidents?limit=50`).set('Authorization', `Bearer ${emptyMapToken}`).expect(200);
    expect((list.body.items as unknown[]).length).toBe(0);
  });
});
