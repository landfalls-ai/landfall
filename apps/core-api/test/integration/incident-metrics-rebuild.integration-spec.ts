// incident-metrics-rebuild.integration-spec.ts — feature 047 (GitHub issue
// #122), US3: the derived `incident_metrics` projection can be dropped and
// rebuilt identically (SC-004), disagreement with the timeline is detectable
// (FR-012), and a stale fold never overwrites a fresher one (FR-008).
import request from 'supertest';
import type { Server } from 'node:http';
import { withTenant, PrismaService } from '@landfall/persistence';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { IncidentsService } from '../../src/incidents/incidents.service';

async function resolveTenantId(prisma: PrismaService, slug: string): Promise<string> {
  const org = await prisma.organization.findUnique({ where: { slug }, select: { id: true } });
  if (!org) throw new Error(`org not found: ${slug}`);
  return org.id;
}

describe('incident metrics rebuild + consistency check (feature 047 US3) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let prisma: PrismaService;
  let incidents: IncidentsService;
  let sharedToken: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    prisma = stack.prisma;
    incidents = stack.app.get(IncidentsService);
    sharedToken = await onboardUser(stack.app, 'proj-047-rebuild-owner@example.com');
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  async function onboardOrg(slug: string): Promise<void> {
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${sharedToken}`)
      .send({ name: slug, slug })
      .expect(201);
  }

  function authHeader() {
    return { Authorization: `Bearer ${sharedToken}` };
  }

  async function createIncident(slug: string): Promise<string> {
    const res = await request(server).post(`/o/${slug}/incidents`).set(authHeader()).expect(201);
    return (res.body as { id: string }).id;
  }

  // Feature 20260904-095747 (D7): a web-declared incident's seq 0 is the server's own
// `incident.opened`; the spec's titled declaration lands at 1 and later events shift by one.
async function append(slug: string, id: string, type: string, expectedSeq: number, payload: Record<string, unknown>) {
    await request(server)
      .post(`/o/${slug}/incidents/${id}/events`)
      .set(authHeader())
      .send({ type, expectedSeq, payload })
      .expect(201);
  }

  it('SC-004: dropping every projection row and rebuilding reproduces them field-for-field, and org metrics agree', async () => {
    const slug = 'rebuild-equiv-org';
    await onboardOrg(slug);
    const tenantId = await resolveTenantId(prisma, slug);

    const a = await createIncident(slug);
    await append(slug, a, 'incident.opened', 1, { title: 'A', status: 'open', severity: 'sev1' });
    await append(slug, a, 'status.changed', 2, { status: 'resolved' });
    const b = await createIncident(slug);
    await append(slug, b, 'incident.opened', 1, { title: 'B', status: 'open', severity: 'sev2' });
    await append(slug, b, 'status.changed', 2, { status: 'acknowledged' });
    await createIncident(slug); // only the server's declaration (feature 20260904-095747, D7)

    const metricsBefore = (await request(server).get(`/o/${slug}/metrics`).set(authHeader()).expect(200)).body;

    const snapshot = await withTenant(prisma, tenantId, (tx) =>
      tx.incidentMetrics.findMany({ where: { tenantId }, orderBy: { incidentId: 'asc' } }),
    );
    expect(snapshot.length).toBe(3); // one row per incident, seeded in the create transaction (FR-003)

    await withTenant(prisma, tenantId, (tx) => tx.incidentMetrics.deleteMany({ where: { tenantId } }));
    const afterDelete = await withTenant(prisma, tenantId, (tx) => tx.incidentMetrics.count({ where: { tenantId } }));
    expect(afterDelete).toBe(0);

    const rebuiltCount = await incidents.rebuildIncidentMetrics(slug);
    expect(rebuiltCount).toBe(3);

    const rebuilt = await withTenant(prisma, tenantId, (tx) =>
      tx.incidentMetrics.findMany({ where: { tenantId }, orderBy: { incidentId: 'asc' } }),
    );
    expect(rebuilt.length).toBe(3);
    for (let i = 0; i < snapshot.length; i += 1) {
      const { updatedAt: _snapUpdated, ...snapRest } = snapshot[i]!;
      const { updatedAt: _rebuiltUpdated, ...rebuiltRest } = rebuilt[i]!;
      expect(rebuiltRest).toEqual(snapRest);
    }

    const metricsAfter = (await request(server).get(`/o/${slug}/metrics`).set(authHeader()).expect(200)).body;
    expect(metricsAfter).toEqual(metricsBefore);
  }, 60_000);

  it('FR-012: the consistency check reports exactly a corrupted row, and clears after rebuild', async () => {
    const slug = 'consistency-org';
    await onboardOrg(slug);
    const tenantId = await resolveTenantId(prisma, slug);

    const a = await createIncident(slug);
    await append(slug, a, 'incident.opened', 1, { title: 'A', status: 'open', severity: 'sev1' });
    await append(slug, a, 'status.changed', 2, { status: 'resolved' });
    const b = await createIncident(slug);
    await append(slug, b, 'incident.opened', 1, { title: 'B', status: 'open', severity: 'sev1' });

    const cleanBefore = await incidents.checkIncidentMetrics(slug);
    expect(cleanBefore).toEqual([]);

    // Corrupt incident A's row: roll lastSeq back and change status.
    await withTenant(prisma, tenantId, (tx) =>
      tx.incidentMetrics.update({ where: { incidentId: a }, data: { lastSeq: 0n, status: 'open', open: true } }),
    );

    const disagreements = await incidents.checkIncidentMetrics(slug);
    expect(disagreements).toHaveLength(1);
    expect(disagreements[0]?.incidentId).toBe(a);
    expect(disagreements[0]?.rowLastSeq).toBe(0);
    expect(disagreements[0]?.timelineMaxSeq).toBe(2);

    const rebuiltCount = await incidents.rebuildIncidentMetrics(slug, { incidentId: a });
    expect(rebuiltCount).toBe(1);

    const cleanAfter = await incidents.checkIncidentMetrics(slug);
    expect(cleanAfter).toEqual([]);
  }, 60_000);

  it('FR-012: a missing projection row is reported by the consistency check', async () => {
    const slug = 'consistency-missing-org';
    await onboardOrg(slug);
    const tenantId = await resolveTenantId(prisma, slug);

    const a = await createIncident(slug);
    await append(slug, a, 'incident.opened', 1, { title: 'A', status: 'open', severity: 'sev1' });

    await withTenant(prisma, tenantId, (tx) => tx.incidentMetrics.delete({ where: { incidentId: a } }));

    const disagreements = await incidents.checkIncidentMetrics(slug);
    expect(disagreements).toEqual([{ incidentId: a, rowLastSeq: null, timelineMaxSeq: 1 }]);
  }, 60_000);

  it('FR-008: a stale (earlier-prefix) write never overwrites a row already reflecting a later prefix', async () => {
    const slug = 'monotonic-org';
    await onboardOrg(slug);
    const tenantId = await resolveTenantId(prisma, slug);

    const a = await createIncident(slug);
    await append(slug, a, 'incident.opened', 1, { title: 'A', status: 'open', severity: 'sev1' });
    await append(slug, a, 'status.changed', 2, { status: 'resolved' });

    const rowAfterTwoAppends = await withTenant(prisma, tenantId, (tx) =>
      tx.incidentMetrics.findUniqueOrThrow({ where: { incidentId: a } }),
    );
    expect(rowAfterTwoAppends.lastSeq).toBe(2n);
    expect(rowAfterTwoAppends.open).toBe(false);

    // Simulate a late-arriving concurrent writer whose fold only saw seq 0
    // (an earlier prefix) racing in AFTER the real seq-1 write already
    // committed. Import the store directly to drive writeRollup with a lower
    // lastSeq than what is already persisted.
    const { writeRollup } = await import('../../src/incidents/incident-metrics.store');
    await withTenant(prisma, tenantId, (tx) =>
      writeRollup(tx, {
        incidentId: a,
        tenantId,
        metrics: {
          incidentId: a,
          openedAt: null,
          acknowledgedAt: null,
          resolvedAt: null,
          timeToAcknowledgeMs: null,
          timeToResolveMs: null,
          status: 'open',
          severity: 'sev1',
          open: true,
        },
        excludedFromMetrics: false,
        lastSeq: 0n,
        // specs/20260911-153730-org-signin-dashboard: the two new RollupInput
        // fields — irrelevant to this test's actual assertion (this write is
        // expected to be rejected by the monotonic guard regardless), but
        // required to satisfy the type.
        postmortemStatus: null,
        postmortemUpdatedAt: null,
      }),
    );

    const rowAfterStaleWrite = await withTenant(prisma, tenantId, (tx) =>
      tx.incidentMetrics.findUniqueOrThrow({ where: { incidentId: a } }),
    );
    // The stale write (lastSeq=0) must NOT have overwritten the row already
    // reflecting lastSeq=2 — the longer prefix's fold still wins.
    expect(rowAfterStaleWrite.lastSeq).toBe(2n);
    expect(rowAfterStaleWrite.open).toBe(false);
    expect(rowAfterStaleWrite.status).toBe('resolved');
  }, 60_000);
});
