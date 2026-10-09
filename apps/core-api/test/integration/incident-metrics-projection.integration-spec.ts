// incident-metrics-projection.integration-spec.ts — feature 047 (GitHub issue
// #122): the derived `incident_metrics` rollup. Boots the real stack and
// asserts SC-001, SC-002, SC-003, SC-005, SC-008 (rows half) and the FR-013
// lazy backfill.
import request from 'supertest';
import type { Server } from 'node:http';
import { computeOrgMetrics, type IncidentTimeline } from '@landfall/org-metrics';
import { withTenant, PrismaService } from '@landfall/persistence';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { IncidentsService } from '../../src/incidents/incidents.service';

type OrgMetricsBody = {
  totalIncidents: number;
  openIncidents: number;
  resolvedIncidents: number;
  mttaMs: number | null;
  mttrMs: number | null;
  bySeverity: Record<string, number>;
  byStatus: Record<string, number>;
  /** 20260826-org-metrics-clarity FR-007. */
  excludedIncidentCount: number;
};

async function resolveTenantId(prisma: PrismaService, slug: string): Promise<string> {
  const org = await prisma.organization.findUnique({ where: { slug }, select: { id: true } });
  if (!org) throw new Error(`org not found: ${slug}`);
  return org.id;
}

describe('incident metrics projection (feature 047) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let prisma: PrismaService;
  // POST /auth/register is throttled to 5/15min (auth.controller.ts); this
  // suite needs several organizations, so register ONE user up front and
  // create every org under that single token (a user may own many orgs).
  let sharedToken: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    prisma = stack.prisma;
    sharedToken = await onboardUser(stack.app, 'proj-047-owner@example.com');
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  async function onboardOrg(slug: string): Promise<string> {
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${sharedToken}`)
      .send({ name: slug, slug })
      .expect(201);
    return sharedToken;
  }

  function authHeader(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  async function createIncident(token: string, slug: string): Promise<string> {
    const res = await request(server)
      .post(`/o/${slug}/incidents`)
      .set(authHeader(token))
      .expect(201);
    return (res.body as { id: string }).id;
  }

  // Feature 20260904-095747 (D7): every incident is declared at seq 0 by the
  // create itself, so the next free seq is READ from the head, never assumed.
  async function append(
    token: string,
    slug: string,
    id: string,
    type: string,
    payload: Record<string, unknown>,
  ) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tl = (
        await request(server).get(`/o/${slug}/incidents/${id}/events`).set(authHeader(token)).expect(200)
      ).body as Array<{ seq: number }>;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq)) + 1 : 0;
      const res = await request(server)
        .post(`/o/${slug}/incidents/${id}/events`)
        .set(authHeader(token))
        .send({ type, expectedSeq, payload });
      if (res.status === 201) return;
      if (res.status !== 409) throw new Error(`append(${type}) → ${res.status}: ${JSON.stringify(res.body)}`);
    }
    throw new Error(`append(${type}): still conflicting after 8 attempts`);
  }

  /**
   * `demo.marked` and `selfmon.marked` are server-only (specs/20261002-124029-practice-rooms):
   * the public append route refuses them for every principal, so a test marks an
   * incident the way the product does, in process, as a system event at the head.
   */
  async function appendMarker(token: string, slug: string, id: string, type: string, payload: Record<string, unknown>) {
    const tl = (
      await request(server).get(`/o/${slug}/incidents/${id}/events`).set(authHeader(token)).expect(200)
    ).body as Array<{ seq: number }>;
    const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq)) + 1 : 0;
    await stack.app.get(IncidentsService).appendSystemEvent(slug, id, { type, expectedSeq, payload }, 'integration-test');
  }

  it('SC-003: projection-derived metrics equal fold-derived metrics for open/ack/resolved/event-less/excluded incidents', async () => {
    const slug = 'proj-equiv-org';
    const token = await onboardOrg(slug);

    // Resolved
    const resolved = await createIncident(token, slug);
    await append(token, slug, resolved, 'incident.opened', { title: 'R', status: 'open', severity: 'sev1' });
    await append(token, slug, resolved, 'status.changed', { status: 'investigating' });
    await append(token, slug, resolved, 'status.changed', { status: 'resolved' });

    // Acknowledged, still open
    const ack = await createIncident(token, slug);
    await append(token, slug, ack, 'incident.opened', { title: 'A', status: 'open', severity: 'sev2' });
    await append(token, slug, ack, 'status.changed', { status: 'acknowledged' });

    // Event-less
    await createIncident(token, slug);

    // Excluded: demo
    const demo = await createIncident(token, slug);
    await append(token, slug, demo, 'incident.opened', { title: 'Demo', status: 'open', severity: 'sev3' });
    await appendMarker(token, slug, demo, 'demo.marked', { synthetic: true });

    // Excluded: selfmon
    const selfmon = await createIncident(token, slug);
    await append(token, slug, selfmon, 'incident.opened', { title: 'Selfmon', status: 'open', severity: 'sev3' });
    await appendMarker(token, slug, selfmon, 'selfmon.marked', { selfMonitoring: true });

    const res = await request(server).get(`/o/${slug}/metrics`).set(authHeader(token)).expect(200);
    const projected = res.body as OrgMetricsBody;

    // Independently fold the same tenant's timelines directly from the DB and
    // compute via the SAME library function the projection is supposed to agree with.
    const tenantId = await resolveTenantId(prisma, slug);
    const { incidents, events } = await withTenant(prisma, tenantId, async (tx) => {
      const incidents = await tx.incident.findMany({ where: { tenantId }, select: { id: true } });
      const events = await tx.timelineEvent.findMany({
        where: { tenantId },
        orderBy: [{ incidentId: 'asc' }, { seq: 'asc' }],
      });
      return { incidents, events };
    });
    const byIncident = new Map<string, IncidentTimeline>();
    for (const inc of incidents) byIncident.set(inc.id, { incidentId: inc.id, events: [] });
    for (const ev of events) {
      const t = byIncident.get(ev.incidentId)!;
      t.events.push({
        type: ev.type,
        occurredAt: ev.occurredAt.toISOString(),
        payload: (ev.payload as Record<string, unknown>) ?? {},
      });
    }
    const isExcluded = (t: IncidentTimeline) =>
      t.events.some(
        (e) =>
          (e.type === 'demo.marked' && (e.payload as Record<string, unknown>)?.['synthetic'] === true) ||
          (e.type === 'selfmon.marked' && (e.payload as Record<string, unknown>)?.['selfMonitoring'] === true),
      );
    const includedTimelines = [...byIncident.values()].filter((t) => !isExcluded(t));
    // 20260826-org-metrics-clarity FR-007: rollupOrgMetrics's excludedIncidentCount
    // is a REQUIRED param (see metrics.ts's doc — no silent 0 default), so the
    // locally-computed `expected` value must be given the real excluded count
    // (the seeded demo + selfmon incidents, 2) rather than relying on
    // computeOrgMetrics's own separate, always-0 default for callers that
    // don't track exclusions — this test does, via `isExcluded` above.
    const excludedCount = byIncident.size - includedTimelines.length;
    const expected = computeOrgMetrics(includedTimelines, undefined, excludedCount);

    expect(projected).toEqual(expected);
    expect(projected.totalIncidents).toBe(3); // resolved, ack, event-less — demo/selfmon excluded
    expect(projected.excludedIncidentCount).toBe(2); // demo + selfmon
  }, 60_000);

  it('SC-001: metrics read touches ZERO timeline_events rows once the projection is complete', async () => {
    const slug = 'proj-no-timeline-read-org';
    const token = await onboardOrg(slug);

    const a = await createIncident(token, slug);
    await append(token, slug, a, 'incident.opened', { title: 'A', status: 'open', severity: 'sev1' });
    await append(token, slug, a, 'status.changed', { status: 'resolved' });

    // Sanity: projection answers correctly WITH the table present first.
    const before = await request(server).get(`/o/${slug}/metrics`).set(authHeader(token)).expect(200);

    // `REVOKE` would not do here: the test connection is a Postgres superuser
    // and exempt from grants, so the assertion could never fail. Renaming the
    // table away is the only technique that can actually fail if a metrics
    // read tries to touch timeline_events.
    await prisma.$executeRawUnsafe('ALTER TABLE timeline_events RENAME TO timeline_events_hidden_047');
    try {
      const res = await request(server).get(`/o/${slug}/metrics`).set(authHeader(token)).expect(200);
      expect(res.body).toEqual(before.body);
      expect((res.body as OrgMetricsBody).resolvedIncidents).toBe(1);
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE timeline_events_hidden_047 RENAME TO timeline_events');
    }
  }, 60_000);

  it('SC-002: metrics are identical after appending 10x more non-lifecycle events', async () => {
    const slug = 'proj-noise-org';
    const token = await onboardOrg(slug);

    const a = await createIncident(token, slug);
    await append(token, slug, a, 'incident.opened', { title: 'A', status: 'open', severity: 'sev1' });
    await append(token, slug, a, 'status.changed', { status: 'resolved' });

    const before = await request(server).get(`/o/${slug}/metrics`).set(authHeader(token)).expect(200);

    const noiseTypes = ['agent.message', 'edge.presence', 'agent.finding'];
    for (let i = 0; i < 30; i += 1) {
      await append(token, slug, a, noiseTypes[i % noiseTypes.length], { note: `noise-${i}` });
    }

    const after = await request(server).get(`/o/${slug}/metrics`).set(authHeader(token)).expect(200);
    expect(after.body).toEqual(before.body);
  }, 60_000);

  it('SC-005: a metrics read immediately after a status-change append already reflects it', async () => {
    const slug = 'proj-rmw-org';
    const token = await onboardOrg(slug);

    const a = await createIncident(token, slug);
    await append(token, slug, a, 'incident.opened', { title: 'A', status: 'open', severity: 'sev1' });

    const openRead = await request(server).get(`/o/${slug}/metrics`).set(authHeader(token)).expect(200);
    expect((openRead.body as OrgMetricsBody).resolvedIncidents).toBe(0);

    await append(token, slug, a, 'status.changed', { status: 'resolved' });

    const resolvedRead = await request(server).get(`/o/${slug}/metrics`).set(authHeader(token)).expect(200);
    expect((resolvedRead.body as OrgMetricsBody).resolvedIncidents).toBe(1);
    expect(typeof (resolvedRead.body as OrgMetricsBody).mttrMs).toBe('number');
  }, 60_000);

  it('SC-008 (rows half): two organizations never see each others incidents in metrics', async () => {
    const slugA = 'proj-tenant-a';
    const slugB = 'proj-tenant-b';
    const tokenA = await onboardOrg(slugA);
    const tokenB = await onboardOrg(slugB);

    const a = await createIncident(tokenA, slugA);
    await append(tokenA, slugA, a, 'incident.opened', { title: 'A', status: 'open', severity: 'sev1' });
    await append(tokenA, slugA, a, 'status.changed', { status: 'resolved' });

    const b1 = await createIncident(tokenB, slugB);
    await append(tokenB, slugB, b1, 'incident.opened', { title: 'B1', status: 'open', severity: 'sev2' });
    const b2 = await createIncident(tokenB, slugB);
    await append(tokenB, slugB, b2, 'incident.opened', { title: 'B2', status: 'open', severity: 'sev2' });

    const metricsA = (await request(server).get(`/o/${slugA}/metrics`).set(authHeader(tokenA)).expect(200))
      .body as OrgMetricsBody;
    expect(metricsA.totalIncidents).toBe(1);
    expect(metricsA.resolvedIncidents).toBe(1);

    const tenantA = await resolveTenantId(prisma, slugA);
    const rowsUnderA = await withTenant(prisma, tenantA, (tx) => tx.incidentMetrics.findMany({ where: { tenantId: tenantA } }));
    expect(rowsUnderA).toHaveLength(1);
    expect(rowsUnderA[0]?.incidentId).toBe(a);
  }, 60_000);

  it('FR-013: incidents inserted outside the append path are backfilled lazily on first read, then never re-touch the timeline', async () => {
    const slug = 'proj-backfill-org';
    const token = await onboardOrg(slug);
    const tenantId = await resolveTenantId(prisma, slug);

    // Simulate pre-047 data: insert an incident + its timeline directly,
    // bypassing IncidentsService.create() (which would otherwise seed the row).
    const preExistingId = await withTenant(prisma, tenantId, async (tx) => {
      const inc = await tx.incident.create({ data: { tenantId, number: 9001 } });
      await tx.timelineEvent.create({
        data: {
          tenantId,
          incidentId: inc.id,
          seq: 0n,
          type: 'incident.opened',
          actorType: 'human',
          actorId: 'test',
          payload: { title: 'Pre-existing', status: 'open', severity: 'sev1' },
        },
      });
      await tx.timelineEvent.create({
        data: {
          tenantId,
          incidentId: inc.id,
          seq: 1n,
          type: 'status.changed',
          actorType: 'human',
          actorId: 'test',
          payload: { status: 'resolved' },
        },
      });
      return inc.id;
    });

    // No projection row exists yet for this incident.
    const rowBefore = await withTenant(prisma, tenantId, (tx) =>
      tx.incidentMetrics.findUnique({ where: { incidentId: preExistingId } }),
    );
    expect(rowBefore).toBeNull();

    const res = await request(server).get(`/o/${slug}/metrics`).set(authHeader(token)).expect(200);
    expect((res.body as OrgMetricsBody).totalIncidents).toBe(1);
    expect((res.body as OrgMetricsBody).resolvedIncidents).toBe(1);

    const rowAfter = await withTenant(prisma, tenantId, (tx) =>
      tx.incidentMetrics.findUnique({ where: { incidentId: preExistingId } }),
    );
    expect(rowAfter).not.toBeNull();
    expect(rowAfter?.lastSeq).toBe(1n);

    // Second read: the row now exists, so no timeline read should occur at all.
    await prisma.$executeRawUnsafe('ALTER TABLE timeline_events RENAME TO timeline_events_hidden_047b');
    try {
      const res2 = await request(server).get(`/o/${slug}/metrics`).set(authHeader(token)).expect(200);
      expect(res2.body).toEqual(res.body);
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE timeline_events_hidden_047b RENAME TO timeline_events');
    }
  }, 60_000);

  it('20260826-org-metrics-clarity FR-006/M1: a persisted row stuck at status: null self-heals to "open" on the next read', async () => {
    const slug = 'proj-selfheal-org';
    const token = await onboardOrg(slug);
    const tenantId = await resolveTenantId(prisma, slug);

    // A real trigger-originated incident: no incident.opened, no status.changed —
    // exactly the shape the PRE-FIX computeIncidentMetrics left with status: null
    // (no incident.triggered branch existed before this feature).
    const id = await createIncident(token, slug);
    // 2026-09-28 (room copy and declare): `incident.triggered` and
    // `severity.proposed` are server-only now (403 on the public append
    // route), so they are appended the way the trigger gateway appends them,
    // in-process as the system. The create already declared seq 0.
    const incidents = stack.app.get(IncidentsService);
    await incidents.appendSystemEvent(slug, id, { type: 'incident.triggered', expectedSeq: 1, payload: { source: 'pagerduty', title: 'CPU high' } }, 'pagerduty');
    await incidents.appendSystemEvent(slug, id, { type: 'severity.proposed', expectedSeq: 2, payload: { severity: 'sev2' } }, 'pagerduty');

    // With the fix already live, the append-time projection (refreshProjections)
    // already wrote status: 'open' — force the row back to the PRE-FIX shape
    // directly, bypassing the library fold entirely, to simulate a row that was
    // already persisted before this deploy (the exact scenario FR-006 exists for).
    await withTenant(prisma, tenantId, (tx) =>
      tx.incidentMetrics.update({ where: { incidentId: id }, data: { status: null } }),
    );
    const stale = await withTenant(prisma, tenantId, (tx) =>
      tx.incidentMetrics.findUnique({ where: { incidentId: id } }),
    );
    expect(stale?.status).toBeNull();

    // M1: getOrgMetrics's lazy-backfill path treats an existing row with
    // status: null as needing a re-fold — no separate script/second process
    // required (senior design review M1, option (c)).
    const res = await request(server).get(`/o/${slug}/metrics`).set(authHeader(token)).expect(200);
    const body = res.body as OrgMetricsBody;
    expect(body.byStatus.open).toBe(1);
    expect(body.openIncidents).toBe(1);

    const healed = await withTenant(prisma, tenantId, (tx) =>
      tx.incidentMetrics.findUnique({ where: { incidentId: id } }),
    );
    expect(healed?.status).toBe('open');
  }, 60_000);
});
