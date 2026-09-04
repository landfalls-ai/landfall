// T012/T013 — trigger gateway (feature 002, US1) integration. Boots the real app
// (NO LocalStack — US1 only creates an incident from a trigger via the existing
// backbone) and exercises:
//   - an automated CloudWatch-alarm payload with a valid per-tenant ingest token
//     → an incident whose FIRST timeline event is `incident.triggered`, plus the
//     resolved entity + proposed severity and a `severity.proposed` event;
//   - a manual trigger (user session) → the same shape;
//   - missing / invalid / rotated-away ingest tokens → 401 + audited; and a
//     token is intrinsically tenant-bound (it seeds only its own tenant);
//   - a non-member manual trigger → 403.
// FR-002/FR-003/FR-020, contracts/trigger-api.yaml + timeline-events.md.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

interface TriggerResult {
  incidentId: string;
  tenantId: string;
  entity: { kind: string; id: string };
  proposedSeverity: string;
  workspaceUrl: string;
}

interface TimelineEvent {
  seq: number;
  type: string;
  actorType: string;
  actorId: string;
  payload: Record<string, unknown>;
}

describe('trigger gateway (feature 002 US1) integration', () => {
  let stack: IntegrationStack;
  let server: Server;

  const slugA = 'trigger-org-a';
  const slugB = 'trigger-org-b';
  let orgAId: string;
  let orgBId: string;
  let ownerAToken: string;
  let ingestTokenA: string;
  let ingestTokenB: string;

  const cloudWatchAlarm = {
    AlarmName: 'cloudfront-5xx-high',
    NewStateValue: 'ALARM',
    NewStateReason: 'Threshold Crossed: 5xxErrorRate > 5%',
    Region: 'us-east-1',
    Trigger: {
      Namespace: 'AWS/CloudFront',
      MetricName: '5xxErrorRate',
      Threshold: 5,
      Dimensions: [
        { name: 'DistributionId', value: 'E123ABC' },
        { name: 'Region', value: 'Global' },
      ],
    },
  };

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    // Org A (owner → admin), plus an issued ingest token.
    ownerAToken = await onboardUser(stack.app, 'trigger-owner-a@example.com');
    const orgA = await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ name: 'Trigger Org A', slug: slugA })
      .expect(201);
    orgAId = orgA.body.id as string;

    const issueA = await request(server)
      .post(`/o/${slugA}/triggers/ingest-token`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .expect(200);
    ingestTokenA = issueA.body.token as string;
    expect(ingestTokenA).toBeDefined();

    // Org B — an independent tenant with its own ingest token.
    const ownerBToken = await onboardUser(stack.app, 'trigger-owner-b@example.com');
    const orgB = await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerBToken}`)
      .send({ name: 'Trigger Org B', slug: slugB })
      .expect(201);
    orgBId = orgB.body.id as string;
    const issueB = await request(server)
      .post(`/o/${slugB}/triggers/ingest-token`)
      .set('Authorization', `Bearer ${ownerBToken}`)
      .expect(200);
    ingestTokenB = issueB.body.token as string;
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('creates an incident from a CloudWatch alarm (valid ingest token)', async () => {
    const res = await request(server)
      .post('/triggers')
      .set('Authorization', `Bearer ${ingestTokenA}`)
      .send(cloudWatchAlarm)
      .expect(201);

    const result = res.body as TriggerResult;
    expect(result.incidentId).toBeDefined();
    expect(result.tenantId).toBe(orgAId);
    // CloudFront distribution resolved from the alarm dimensions.
    expect(result.entity).toEqual({
      kind: 'cloudfront_distribution',
      id: 'E123ABC',
    });
    // 5xx metric + ALARM → sev2.
    expect(result.proposedSeverity).toBe('sev2');
    expect(result.workspaceUrl).toContain(
      `/o/${slugA}/incidents/${result.incidentId}`,
    );

    // `incident.triggered` is the incident's FIRST timeline event, then
    // `severity.proposed` — both system-attributed, carrying provenance.
    const timeline = await request(server)
      .get(`/o/${slugA}/incidents/${result.incidentId}/events`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .expect(200);
    const events = timeline.body as TimelineEvent[];

    expect(events[0].type).toBe('incident.triggered');
    expect(events[0].seq).toBe(0);
    expect(events[0].actorType).toBe('system');
    expect(events[0].actorId).toBe('cloudwatch');
    expect(events[0].payload).toMatchObject({
      source: 'cloudwatch',
      ingest: 'token',
      entity: { kind: 'cloudfront_distribution', id: 'E123ABC' },
    });

    expect(events[1].type).toBe('severity.proposed');
    expect(events[1].payload).toMatchObject({ severity: 'sev2' });
    expect(typeof events[1].payload['basis']).toBe('string');
  });

  it('creates an incident from a manual trigger (user session)', async () => {
    const res = await request(server)
      .post(`/o/${slugA}/triggers`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({
        title: 'Checkout latency spike',
        entityHint: 'service:checkout',
        severity: 'sev1',
      })
      .expect(201);

    const result = res.body as TriggerResult;
    expect(result.tenantId).toBe(orgAId);
    expect(result.entity).toEqual({ kind: 'service', id: 'checkout' });
    expect(result.proposedSeverity).toBe('sev1');

    const timeline = await request(server)
      .get(`/o/${slugA}/incidents/${result.incidentId}/events`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .expect(200);
    const events = timeline.body as TimelineEvent[];
    expect(events[0].type).toBe('incident.triggered');
    expect(events[0].actorType).toBe('system');
    expect(events[0].payload).toMatchObject({
      source: 'manual',
      ingest: 'session',
    });
    expect(events[1].type).toBe('severity.proposed');
    expect(events[1].payload).toMatchObject({ severity: 'sev1' });
  });

  it('rejects a manual trigger from a non-member (403)', async () => {
    const outsider = await onboardUser(stack.app, 'trigger-outsider@example.com');
    await request(server)
      .post(`/o/${slugA}/triggers`)
      .set('Authorization', `Bearer ${outsider}`)
      .send({ title: 'not allowed' })
      .expect(403);
  });

  it('rejects a missing or invalid ingest token (401) and audits it', async () => {
    await request(server).post('/triggers').send(cloudWatchAlarm).expect(401);

    await request(server)
      .post('/triggers')
      .set('Authorization', 'Bearer not-a-real-token')
      .send(cloudWatchAlarm)
      .expect(401);

    const rejections = await stack.prisma.auditLogEntry.findMany({
      where: { action: 'trigger.rejected', outcome: 'denied' },
    });
    expect(rejections.length).toBeGreaterThanOrEqual(2);
  });

  it('rotating the ingest token invalidates the previous token (401)', async () => {
    const reissue = await request(server)
      .post(`/o/${slugA}/triggers/ingest-token`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .expect(200);
    const rotated = reissue.body.token as string;
    expect(rotated).not.toBe(ingestTokenA);

    // The previous token no longer matches any org's hash.
    await request(server)
      .post('/triggers')
      .set('Authorization', `Bearer ${ingestTokenA}`)
      .send(cloudWatchAlarm)
      .expect(401);

    // The rotated token works.
    await request(server)
      .post('/triggers')
      .set('Authorization', `Bearer ${rotated}`)
      // 20260904-090804: a distinct alarm, so this opens (201) rather than
      // attaching to the room the first test's identical alarm already opened.
      .send({ ...cloudWatchAlarm, AlarmName: 'cloudfront-5xx-high-after-rotation' })
      .expect(201);
  });

  it('binds an ingest token to its own tenant (no cross-tenant seeding)', async () => {
    const res = await request(server)
      .post('/triggers')
      .set('Authorization', `Bearer ${ingestTokenB}`)
      .send(cloudWatchAlarm)
      .expect(201);
    // Org B's token seeds an incident in org B only — never org A.
    expect((res.body as TriggerResult).tenantId).toBe(orgBId);
    expect((res.body as TriggerResult).tenantId).not.toBe(orgAId);
  });
});
