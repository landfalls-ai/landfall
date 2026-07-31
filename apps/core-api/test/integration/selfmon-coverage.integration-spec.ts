// selfmon-coverage.integration-spec.ts (T042) — US3's read surface.
//
// The endpoint that makes SILENCE DISTINGUISHABLE FROM HEALTH. Its most
// important behaviour is the least glamorous one: BEFORE the first sweep it must
// report `sweepStale: true` — "coverage unknown" — rather than a green tick.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { TEST_REGION, TEST_TOPIC_ARN } from '../../../../libs/self-monitoring/test/fixtures/sign';
import { SelfMonReconcileService } from '../../src/selfmon/selfmon-reconcile.service';

const SLUG = 'selfmon-coverage-org';

describe('feature 040 US3 — GET /o/:slug/self-monitoring/coverage', () => {
  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  let outsiderToken: string;

  beforeAll(async () => {
    process.env.SELFMON_ENABLED = 'true';
    process.env.SELFMON_SNS_TOPIC_ARN = TEST_TOPIC_ARN;
    process.env.SELFMON_ORG_SLUG = SLUG;
    process.env.SELFMON_AWS_REGION = TEST_REGION;
    // The sweep itself is exercised through the service below rather than by
    // waiting for a cron tick, and no test may reach real AWS.
    process.env.SELFMON_RECONCILE_ENABLED = 'false';

    stack = await startStack();
    server = stack.app.getHttpServer() as Server;

    ownerToken = await onboardUser(stack.app, 'selfmon-coverage-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Selfmon Coverage Org', slug: SLUG })
      .expect(201);

    outsiderToken = await onboardUser(stack.app, 'selfmon-coverage-outsider@example.com');
  }, 240_000);

  afterAll(async () => {
    delete process.env.SELFMON_ENABLED;
    delete process.env.SELFMON_SNS_TOPIC_ARN;
    delete process.env.SELFMON_ORG_SLUG;
    delete process.env.SELFMON_AWS_REGION;
    delete process.env.SELFMON_RECONCILE_ENABLED;
    await stack?.stop();
  });

  it('returns the contracts/coverage-api.md §2 shape', async () => {
    const res = await request(server)
      .get(`/o/${SLUG}/self-monitoring/coverage`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(res.body).toMatchObject({
      ingestEnabled: true,
      reconcileEnabled: false,
      topicArnConfigured: true,
      gapsLast24h: 0,
    });
    expect(Array.isArray(res.body.allowlistedAlarms)).toBe(true);
    expect(res.body.allowlistedAlarms.length).toBeGreaterThan(0);
    expect(res.body.allowlistedAlarms[0]).toHaveProperty('alarmName');
    expect(res.body.allowlistedAlarms[0]).toHaveProperty('lastAlertAt');
    expect(res.body.allowlistedAlarms[0]).toHaveProperty('openIncidentId');
  });

  it('reports sweepStale=true BEFORE the first sweep — coverage unknown, not healthy', async () => {
    const res = await request(server)
      .get(`/o/${SLUG}/self-monitoring/coverage`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(res.body.lastSweepAt).toBeNull();
    expect(res.body.sweepStale).toBe(true);
  });

  it('never returns the topic ARN itself — only a boolean (it embeds the account id)', async () => {
    const res = await request(server)
      .get(`/o/${SLUG}/self-monitoring/coverage`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(JSON.stringify(res.body)).not.toContain('arn:aws:sns');
    expect(typeof res.body.topicArnConfigured).toBe('boolean');
  });

  it('ships independentChannel.assumedActive=true WITH its honesty note attached', async () => {
    const res = await request(server)
      .get(`/o/${SLUG}/self-monitoring/coverage`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    // A constant, and the note ships in the payload precisely so no UI can
    // silently render it as a verified green tick.
    expect(res.body.independentChannel.assumedActive).toBe(true);
    expect(res.body.independentChannel.note).toContain('cannot verify');
  });

  it('is 403 for a non-member and 401 without a session', async () => {
    await request(server)
      .get(`/o/${SLUG}/self-monitoring/coverage`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(403);
    await request(server).get(`/o/${SLUG}/self-monitoring/coverage`).expect(401);
  });

  it('records selfmon.gap.detected idempotently, and the count surfaces in the API', async () => {
    const reconcile = stack.app.get(SelfMonReconcileService);
    const org = await stack.prisma.organization.findUniqueOrThrow({ where: { slug: SLUG } });

    // Drive the gap recorder directly with a stubbed CloudWatch answer — the
    // sweep's AWS call is the one thing an integration test must not make.
    const recordGap = (
      reconcile as unknown as {
        recordGap: (t: string, k: string, n: string, at: string) => Promise<void>;
      }
    ).recordGap.bind(reconcile);

    await recordGap(org.id, 'alarm:landfall-dev-log-ingest-daily', 'landfall-dev-log-ingest-daily', '2026-07-30T22:41:00.000Z');
    await recordGap(org.id, 'alarm:landfall-dev-log-ingest-daily', 'landfall-dev-log-ingest-daily', '2026-07-30T22:41:00.000Z');

    const entries = await stack.prisma.auditLogEntry.findMany({
      where: { tenantId: org.id, action: 'selfmon.gap.detected' },
    });
    expect(entries).toHaveLength(1);

    const res = await request(server)
      .get(`/o/${SLUG}/self-monitoring/coverage`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(res.body.gapsLast24h).toBe(1);
  });
});
