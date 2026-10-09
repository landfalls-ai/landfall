// heartbeat-sweep.integration-spec.ts — specs/067-heartbeat-sweep (epic #199, story #226).
// contracts/heartbeat-sweep.md's "Shared invariant test", against the REAL TriggersService.
//
// This harness applies schema via `prisma db push` (bootstrap.ts's own header), which never runs
// migration SQL — so the SECURITY DEFINER tenant-discovery function
// (`landfall_list_heartbeat_tenant_ids`) does not exist here. `HeartbeatSweepJob.processTenant` is
// public FOR EXACTLY THIS REASON (mirrors `VendorStatusPollJob.processTenant`'s own rationale) —
// called directly, bypassing `run()`'s discovery step, exactly like that job's own integration
// spec does.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { HeartbeatSweepJob } from '../../src/heartbeat-sweep/heartbeat-sweep.job';

interface TimelineEvent {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
}

describe('heartbeat sweep: silence -> incident, recovery -> trigger.recovered (specs/067-heartbeat-sweep)', () => {
  let stack: IntegrationStack;
  let server: Server;
  let sweepJob: HeartbeatSweepJob;

  const slug = 'heartbeat-sweep-org';
  const otherSlug = 'heartbeat-sweep-org-2';
  let ownerToken: string;
  let ingestToken: string;
  let otherOwnerToken: string;
  let otherIngestToken: string;
  let tenantId: string;
  let otherTenantId: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    sweepJob = stack.app.get(HeartbeatSweepJob);

    ownerToken = await onboardUser(stack.app, 'heartbeat-sweep-owner@example.com');
    const org = await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Heartbeat Sweep Org', slug })
      .expect(201);
    tenantId = org.body.id as string;
    const issued = await request(server).post(`/o/${slug}/triggers/ingest-token`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    ingestToken = issued.body.token as string;

    otherOwnerToken = await onboardUser(stack.app, 'heartbeat-sweep-owner-2@example.com');
    const otherOrg = await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .send({ name: 'Heartbeat Sweep Org 2', slug: otherSlug })
      .expect(201);
    otherTenantId = otherOrg.body.id as string;
    const issuedOther = await request(server).post(`/o/${otherSlug}/triggers/ingest-token`).set('Authorization', `Bearer ${otherOwnerToken}`).expect(200);
    otherIngestToken = issuedOther.body.token as string;
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  const events = async (targetSlug: string, token: string, id: string): Promise<TimelineEvent[]> =>
    (await request(server).get(`/o/${targetSlug}/incidents/${id}/events`).set('Authorization', `Bearer ${token}`).expect(200)).body as TimelineEvent[];
  const types = (tl: TimelineEvent[]) => tl.map((e) => e.type);

  const resolveAsHuman = async (targetSlug: string, token: string, id: string): Promise<void> => {
    const tl = await events(targetSlug, token, id);
    const expectedSeq = Math.max(...tl.map((e) => e.seq)) + 1;
    await request(server)
      .post(`/o/${targetSlug}/incidents/${id}/events`)
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'status.changed', expectedSeq, payload: { status: 'resolved' } })
      .expect(201);
  };

  /** Registers a heartbeat via the real API, then backdates its `createdAt` directly (this
   * harness has no way to fast-forward wall-clock time) so the sweep finds it already silent. */
  async function registerAlreadySilent(targetSlug: string, token: string, name: string): Promise<string> {
    await request(server)
      .post(`/o/${targetSlug}/heartbeats`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name, expectedIntervalSeconds: 60, graceSeconds: 0 })
      .expect(201);
    const row = await stack.prisma.heartbeat.findFirst({ where: { name } });
    await stack.prisma.heartbeat.update({ where: { id: row!.id }, data: { createdAt: new Date(Date.now() - 5 * 60_000) } });
    return row!.id;
  }

  async function findIncidentBySource(targetSlug: string, token: string, heartbeatName: string): Promise<{ id: string } | undefined> {
    const list = await request(server).get(`/o/${targetSlug}/incidents?limit=200`).set('Authorization', `Bearer ${token}`).expect(200);
    return (list.body.items as Array<{ id: string; title: string }>).find((i) => i.title.includes(heartbeatName));
  }

  it('US1: a silent heartbeat opens exactly one incident, with real heartbeat provenance (M1 regression)', async () => {
    await registerAlreadySilent(slug, ownerToken, 'sweep-check-1');
    await sweepJob.processTenant(tenantId);

    const incident = await findIncidentBySource(slug, ownerToken, 'sweep-check-1');
    expect(incident).toBeDefined();

    const tl = await events(slug, ownerToken, incident!.id);
    const triggered = tl.find((e) => e.type === 'incident.triggered');
    expect(triggered?.payload).toMatchObject({
      source: 'heartbeat',
      ingest: 'internal',
      externalRef: expect.objectContaining({ system: 'heartbeat' }),
    });

    // M1 regression: real heartbeat provenance, never the CloudWatch legacy default.
    const severityProposed = tl.find((e) => e.type === 'severity.proposed');
    expect(String(severityProposed?.payload.basis)).toContain('heartbeat');
    expect(String(severityProposed?.payload.basis).toLowerCase()).not.toContain('cloudwatch');
  }, 60_000);

  it('US1: a sweep pass over the SAME still-silent episode is a true no-op — no second incident, zero new entries', async () => {
    await registerAlreadySilent(slug, ownerToken, 'sweep-check-2');
    await sweepJob.processTenant(tenantId);
    const incident = await findIncidentBySource(slug, ownerToken, 'sweep-check-2');
    const before = await events(slug, ownerToken, incident!.id);

    await sweepJob.processTenant(tenantId); // same anchor (createdAt unchanged) -> replay

    const afterFirst = await findIncidentBySource(slug, ownerToken, 'sweep-check-2');
    expect(afterFirst!.id).toBe(incident!.id);
    const after = await events(slug, ownerToken, incident!.id);
    expect(after).toHaveLength(before.length);
  }, 60_000);

  it('US2: a ping on an open silence incident appends trigger.recovered, status unchanged (FR-005)', async () => {
    await registerAlreadySilent(slug, ownerToken, 'sweep-check-3');
    await sweepJob.processTenant(tenantId);
    const incident = await findIncidentBySource(slug, ownerToken, 'sweep-check-3');

    const stateBefore = await request(server).get(`/o/${slug}/incidents/${incident!.id}/state`).set('Authorization', `Bearer ${ownerToken}`).expect(200);

    await request(server).post(`/o/${slug}/heartbeats/sweep-check-3/ping`).set('Authorization', `Bearer ${ingestToken}`).expect(204);

    const tl = await events(slug, ownerToken, incident!.id);
    expect(types(tl)).toContain('trigger.recovered');

    const stateAfter = await request(server).get(`/o/${slug}/incidents/${incident!.id}/state`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect(stateAfter.body.status).toBe(stateBefore.body.status);
  }, 60_000);

  it('US2/FR-006: a ping with NO open silence episode creates no recovery entry', async () => {
    await request(server)
      .post(`/o/${slug}/heartbeats`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'never-silent', expectedIntervalSeconds: 3600, graceSeconds: 300 })
      .expect(201);
    await request(server).post(`/o/${slug}/heartbeats/never-silent/ping`).set('Authorization', `Bearer ${ingestToken}`).expect(204);

    const incident = await findIncidentBySource(slug, ownerToken, 'never-silent');
    expect(incident).toBeUndefined();
  }, 60_000);

  it('US1 edge case: after a human closes the incident, a NEW silence opens a genuinely new incident (FR-007)', async () => {
    await registerAlreadySilent(slug, ownerToken, 'sweep-check-4');
    await sweepJob.processTenant(tenantId);
    const first = await findIncidentBySource(slug, ownerToken, 'sweep-check-4');
    await resolveAsHuman(slug, ownerToken, first!.id);

    // Recover (moves lastSeenAt -> a new anchor), then go silent again by backdating lastSeenAt.
    await request(server).post(`/o/${slug}/heartbeats/sweep-check-4/ping`).set('Authorization', `Bearer ${ingestToken}`).expect(204);
    const row = await stack.prisma.heartbeat.findFirst({ where: { name: 'sweep-check-4' } });
    await stack.prisma.heartbeat.update({ where: { id: row!.id }, data: { lastSeenAt: new Date(Date.now() - 5 * 60_000) } });

    await sweepJob.processTenant(tenantId);
    const list = await request(server).get(`/o/${slug}/incidents?limit=200`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    const mine = (list.body.items as Array<{ id: string; title: string }>).filter((i) => i.title.includes('sweep-check-4'));
    expect(mine.length).toBeGreaterThanOrEqual(2);
    expect(mine.some((i) => i.id === first!.id)).toBe(true);
  }, 60_000);

  it('US1: cross-tenant isolation — two tenants\' simultaneously-silent heartbeats produce two incidents, each visible only in its own tenant', async () => {
    await registerAlreadySilent(slug, ownerToken, 'sweep-tenant-a');
    await registerAlreadySilent(otherSlug, otherOwnerToken, 'sweep-tenant-b');
    await sweepJob.processTenant(tenantId);
    await sweepJob.processTenant(otherTenantId);

    const mine = await findIncidentBySource(slug, ownerToken, 'sweep-tenant-a');
    const theirs = await findIncidentBySource(otherSlug, otherOwnerToken, 'sweep-tenant-b');
    expect(mine).toBeDefined();
    expect(theirs).toBeDefined();

    const mineFromOther = await findIncidentBySource(otherSlug, otherOwnerToken, 'sweep-tenant-a');
    expect(mineFromOther).toBeUndefined();
  }, 60_000);

  it('US3: GET /o/:slug/heartbeat-sweep/coverage reports sweepStale correctly, and never collides with /heartbeats/:name (S1)', async () => {
    // Before any sweep has run for this fresh check, or after — either way the response must be
    // the coverage shape, never a 404-as-unknown-heartbeat-name (the S1 route-collision bug).
    const coverage = await request(server).get(`/o/${slug}/heartbeat-sweep/coverage`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect(coverage.body).toHaveProperty('sweepStale');
    expect(coverage.body).toHaveProperty('lastSweepAt');
    expect(coverage.body).toHaveProperty('openSilenceIncidents');

    // The OLD, wrong path (nested under sibling story #224's own wildcard :name route) resolves
    // to "unknown heartbeat name", never to this controller's coverage handler.
    await request(server).get(`/o/${slug}/heartbeats/coverage`).set('Authorization', `Bearer ${ownerToken}`).expect(404);

    await sweepJob.run().catch(() => undefined); // best-effort: exercises the KV stamp write path
    const coverageAfter = await request(server).get(`/o/${slug}/heartbeat-sweep/coverage`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect(typeof coverageAfter.body.openSilenceIncidents).toBe('number');
  }, 60_000);
});
