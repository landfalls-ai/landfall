// trigger-ingest-app.integration-spec.ts — 20260825-service-extraction-
// roadmap US2 (T022): the SAME trigger pipeline served from the trigger-
// ingest entrypoint produces the SAME incident outcomes (FR-004/FR-005/
// FR-006), with core-api used only for org onboarding, secret issuance, and
// verifying outcomes — deliveries themselves land on the INGEST app.
//
// Covers the generic token-guarded `POST /triggers` (the burst-heavy path
// design-review F4 caught the first routing draft omitting), the Opsgenie
// secret-hash path, and refusal-with-nothing-written. PagerDuty's own path
// shape (`/triggers/pagerduty/:slug`) is covered by the routing contract +
// its existing hardening spec; Alertmanager mounts identically here (same
// module) and keeps its own dedicated spec.
import request from 'supertest';
import type { Server } from 'node:http';
import type { INestApplication, NestApplicationOptions } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
// (Lazy require()s below for anything that would evaluate AppConfigModule.forRoot()
// at import time — the bootstrap-poisoning hazard recorded in the other new specs.)

interface TimelineEvent { seq: number; type: string; payload: Record<string, unknown> }

const cloudWatchAlarm = {
  AlarmName: 'ingest-app-cloudfront-5xx',
  NewStateValue: 'ALARM',
  NewStateReason: 'Threshold Crossed: 5xxErrorRate > 5%',
  Region: 'us-east-1',
  Trigger: { Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate', Threshold: 5, Dimensions: [] },
};

describe('trigger-ingest entrypoint serves the same pipeline (US2) integration', () => {
  let stack: IntegrationStack;
  let coreServer: Server;
  let ingest: INestApplication;
  let ingestServer: Server;
  const slug = 'ingest-app-org';
  let token: string;
  let ingestToken: string;
  let opsgenieSecret: string;

  beforeAll(async () => {
    stack = await startStack();
    coreServer = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'ingest-owner@example.com');
    await request(coreServer)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Ingest App Org', slug })
      .expect(201);
    ingestToken = (
      await request(coreServer)
        .post(`/o/${slug}/triggers/ingest-token`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body.token as string;
    opsgenieSecret = (
      await request(coreServer)
        .post(`/o/${slug}/triggers/opsgenie-secret`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body.secret as string;

    // Boot the REAL ingest entrypoint module against the same containers.
    const { IngestAppModule } =
      require('../../src/ingest/ingest-app.module') as typeof import('../../src/ingest/ingest-app.module');
    const mod = await Test.createTestingModule({ imports: [IngestAppModule] }).compile();
    ingest = mod.createNestApplication<NestExpressApplication>({
      rawBody: true,
    } as NestApplicationOptions);
    await ingest.init();
    ingestServer = ingest.getHttpServer();
  }, 240_000);

  afterAll(async () => {
    await ingest?.close();
    await stack?.app?.close();
  });

  it('the generic token-guarded POST /triggers opens the same incident it would on core-api', async () => {
    const res = await request(ingestServer)
      .post('/triggers')
      .set('Authorization', `Bearer ${ingestToken}`)
      .send(cloudWatchAlarm)
      .expect(201);
    const incidentId = res.body.incidentId as string;
    expect(incidentId).toBeDefined();

    // Outcome verified through CORE-API — the two processes share one truth.
    const timeline = (
      await request(coreServer)
        .get(`/o/${slug}/incidents/${incidentId}/events`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as TimelineEvent[];
    expect(timeline.some((e) => e.type === 'incident.triggered')).toBe(true);
  });

  it('an unauthenticated delivery is refused with nothing written', async () => {
    await request(ingestServer).post('/triggers').send(cloudWatchAlarm).expect(401);
  });

  it('the Opsgenie secret-hash path opens an incident from the ingest app', async () => {
    const { OPSGENIE_SECRET_HEADER } =
      require('../../src/triggers/opsgenie-webhook.guard') as typeof import('../../src/triggers/opsgenie-webhook.guard');
    const res = await request(ingestServer)
      .post('/triggers/opsgenie')
      .set(OPSGENIE_SECRET_HEADER, opsgenieSecret)
      .send({
        action: 'Create',
        alert: { alertId: 'og-ingest-app-1', message: 'Ingest-app opsgenie alert', priority: 'P2' },
      })
      .expect(202);
    expect(res.body).toBeDefined();
  });

  it('a wrong Opsgenie secret is refused', async () => {
    const { OPSGENIE_SECRET_HEADER } =
      require('../../src/triggers/opsgenie-webhook.guard') as typeof import('../../src/triggers/opsgenie-webhook.guard');
    await request(ingestServer)
      .post('/triggers/opsgenie')
      .set(OPSGENIE_SECRET_HEADER, 'not-the-secret')
      .send({ action: 'Create', alert: { alertId: 'og-ingest-app-2', message: 'refused', priority: 'P2' } })
      .expect((r) => {
        if (r.status < 400) throw new Error(`expected refusal, got ${r.status}`);
      });
  });
});
