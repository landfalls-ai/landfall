// selfmon-ingest.integration-spec.ts (T029-T032) — US1's Independent Test.
//
// "Publish a test alarm notification to the topic; confirm exactly one incident
// appears in the operator's org, titled and described from the alarm, with the
// alarm's data on the timeline." Everything here is a validly-signed message
// through the real guard — nothing bypasses verification.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import {
  TEST_CERT_PEM,
  TEST_REGION,
  TEST_TOPIC_ARN,
  buildSignedNotification,
} from '../../../../libs/self-monitoring/test/fixtures/sign';
import { SELFMON_CERT_FETCHER } from '../../src/selfmon/sns-signature.guard';

const SLUG = 'selfmon-ingest-org';
const ALARM_NAME = 'landfall-dev-log-ingest-daily';
const ALARM_ARN = `arn:aws:cloudwatch:us-east-1:123456789012:alarm:${ALARM_NAME}`;

interface TimelineEvent {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
}

function alarmBody(state: 'ALARM' | 'OK' | 'INSUFFICIENT_DATA', name = ALARM_NAME): string {
  return JSON.stringify({
    AlarmName: name,
    AlarmArn: `arn:aws:cloudwatch:us-east-1:123456789012:alarm:${name}`,
    NewStateValue: state,
    OldStateValue: state === 'ALARM' ? 'OK' : 'ALARM',
    NewStateReason:
      state === 'ALARM'
        ? 'Threshold Crossed: 1 datapoint [41231234.0] was greater than the threshold (35651584.0).'
        : 'Threshold no longer crossed.',
    StateChangeTime: new Date().toISOString(),
    Region: 'US East (N. Virginia)',
    Trigger: {
      MetricName: 'IncomingBytes',
      Namespace: 'AWS/Logs',
      Statistic: 'SUM',
      Period: 86400,
      EvaluationPeriods: 1,
      ComparisonOperator: 'GreaterThanThreshold',
      Threshold: 35651584.0,
      Dimensions: [{ name: 'LogGroupName', value: '/landfall/dev/core-api' }],
    },
  });
}

describe('feature 040 US1 — an infrastructure alarm opens a real incident', () => {
  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;

  beforeAll(async () => {
    process.env.SELFMON_ENABLED = 'true';
    process.env.SELFMON_SNS_TOPIC_ARN = TEST_TOPIC_ARN;
    process.env.SELFMON_ORG_SLUG = SLUG;
    process.env.SELFMON_AWS_REGION = TEST_REGION;
    process.env.SELFMON_RECONCILE_ENABLED = 'false';

    stack = await startStack([
      { token: SELFMON_CERT_FETCHER, value: async () => TEST_CERT_PEM },
    ]);
    server = stack.app.getHttpServer() as Server;

    ownerToken = await onboardUser(stack.app, 'selfmon-ingest-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Selfmon Ingest Org', slug: SLUG })
      .expect(201);
  }, 240_000);

  afterAll(async () => {
    delete process.env.SELFMON_ENABLED;
    delete process.env.SELFMON_SNS_TOPIC_ARN;
    delete process.env.SELFMON_ORG_SLUG;
    delete process.env.SELFMON_AWS_REGION;
    delete process.env.SELFMON_RECONCILE_ENABLED;
    await stack?.stop();
  });

  function deliver(message: string, options: { messageId?: string; subject?: string } = {}) {
    return request(server)
      .post('/triggers/aws-sns')
      .set('Content-Type', 'text/plain')
      .set('x-amz-sns-message-type', 'Notification')
      .send(
        JSON.stringify(
          buildSignedNotification({
            message,
            messageId: options.messageId,
            subject: options.subject,
          }),
        ),
      );
  }

  async function timeline(incidentId: string): Promise<TimelineEvent[]> {
    const res = await request(server)
      .get(`/o/${SLUG}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    return res.body as TimelineEvent[];
  }

  async function incidentCount(): Promise<number> {
    const res = await request(server)
      .get(`/o/${SLUG}/incidents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    // feature 047: GET /o/:slug/incidents returns { items, nextCursor }, not a
    // bare array. This suite's counts stay well under the default page size.
    return (res.body as { items: unknown[] }).items.length;
  }

  let incidentId: string;

  it('SC-001/SC-002: an allow-listed ALARM creates EXACTLY ONE fully-described incident', async () => {
    const before = await incidentCount();
    const res = await deliver(alarmBody('ALARM'));
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('created');
    incidentId = res.body.incidentId as string;
    expect(await incidentCount()).toBe(before + 1);

    const events = await timeline(incidentId);
    expect(events[0].type).toBe('incident.triggered');
    expect(events[0].payload['ingest']).toBe('sns');
    expect(events[1].type).toBe('severity.proposed');
    expect(events[1].payload['severity']).toBe('sev4');
    expect(events[2].type).toBe('selfmon.marked');
    expect(events[2].payload['alarmKey']).toBe(ALARM_ARN);
    expect(events[3].type).toBe('selfmon.alert.raised');

    // FR-002 / SC-002: a responder needs no AWS console.
    const raised = events[3].payload;
    expect(raised).toMatchObject({
      alarmName: ALARM_NAME,
      environment: 'dev',
      state: 'ALARM',
      metric: 'IncomingBytes',
      namespace: 'AWS/Logs',
      comparisonOperator: 'GreaterThanThreshold',
      threshold: 35651584,
      period: 86400,
      repeat: false,
    });
    expect(String(raised['reason'])).toContain('Threshold Crossed');
    expect(raised['firedAt']).toBeDefined();
  });

  it('T006a: the read model carries a title identifying the alarm, and status open', async () => {
    const res = await request(server)
      .get(`/o/${SLUG}/incidents/${incidentId}/state`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(res.body.state.title).toContain(ALARM_NAME);
    expect(res.body.state.status).toBe('open');
    expect(res.body.state.selfMonitoring).toBe(true);
    expect(res.body.state.alarmKey).toBe(ALARM_ARN);
    // A proposal is not a decision (Principle V).
    expect(res.body.state.severity).toBeNull();
  });

  it('FR-006: a REPLAYED MessageId returns 200 duplicate and creates nothing', async () => {
    const messageId = '00000000-0000-4000-8000-0000000000d1';
    const before = await incidentCount();
    const first = await deliver(alarmBody('ALARM'), { messageId });
    expect([200, 201]).toContain(first.status);
    const replay = await deliver(alarmBody('ALARM'), { messageId });
    // Never a non-2xx: a non-2xx makes SNS retry, turning one duplicate into a
    // retry storm.
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ status: 'duplicate' });
    expect(await incidentCount()).toBe(before);
  });

  it('SC-003/FR-003: a repeat ALARM APPENDS to the open episode — still one incident', async () => {
    const before = await incidentCount();
    const res = await deliver(alarmBody('ALARM'));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'appended', incidentId });
    expect(await incidentCount()).toBe(before);

    const events = await timeline(incidentId);
    const repeats = events.filter(
      (e) => e.type === 'selfmon.alert.raised' && e.payload['repeat'] === true,
    );
    expect(repeats.length).toBeGreaterThan(0);
  });

  it('FR-004: an OK appends a recovery and leaves status UNCHANGED — nothing auto-closes', async () => {
    const res = await deliver(alarmBody('OK'));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'recovered', incidentId });

    const events = await timeline(incidentId);
    expect(events.some((e) => e.type === 'selfmon.alert.recovered')).toBe(true);
    // The load-bearing assertion: NO status.changed was written.
    expect(events.some((e) => e.type === 'status.changed')).toBe(false);

    const state = await request(server)
      .get(`/o/${SLUG}/incidents/${incidentId}/state`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(state.body.state.status).toBe('open');
  });

  it('FR-013: a flap (ALARM -> OK -> ALARM) stays in the SAME incident', async () => {
    const before = await incidentCount();
    const res = await deliver(alarmBody('ALARM'));
    expect(res.status).toBe(200);
    expect(res.body.incidentId).toBe(incidentId);
    expect(await incidentCount()).toBe(before);
  });

  it('FR-003: once a HUMAN resolves it, the next ALARM opens a NEW incident', async () => {
    const events = await timeline(incidentId);
    await request(server)
      .post(`/o/${SLUG}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        type: 'status.changed',
        expectedSeq: events.length,
        payload: { status: 'resolved' },
      })
      .expect(201);

    const before = await incidentCount();
    const res = await deliver(alarmBody('ALARM'));
    expect(res.status).toBe(201);
    expect(res.body.incidentId).not.toBe(incidentId);
    expect(await incidentCount()).toBe(before + 1);
  });

  it('FR-014: a validly-signed alarm NOT in the allow-list is ignored, audited, and 200', async () => {
    const before = await incidentCount();
    const res = await deliver(alarmBody('ALARM', 'some-other-alarm'));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ignored' });
    expect(await incidentCount()).toBe(before);

    const audited = await stack.prisma.auditLogEntry.findFirst({
      where: { action: 'selfmon.alert.ignored' },
      orderBy: { occurredAt: 'desc' },
    });
    expect(audited).not.toBeNull();
  });

  it('INSUFFICIENT_DATA is neither raise nor recover — ignored with 200', async () => {
    const before = await incidentCount();
    const res = await deliver(alarmBody('INSUFFICIENT_DATA'));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ignored' });
    expect(await incidentCount()).toBe(before);
  });

  it('FR-012: the circuit breaker stops creating new incidents for one alarmKey', async () => {
    // Each round: fire, then RESOLVE whatever incident carried it — so the next
    // fire is a genuinely NEW episode rather than an append. That is what drives
    // the rolling-24h count up towards SELFMON_MAX_INCIDENTS_PER_DAY.
    let tripped = false;
    let countWhenTripped = 0;

    for (let round = 0; round < 8 && !tripped; round += 1) {
      const before = await incidentCount();
      const res = await deliver(alarmBody('ALARM'));

      if (res.body.status === 'throttled') {
        tripped = true;
        // The alert is still RECORDED — appended to the newest incident, never
        // silently dropped — and no new room was opened.
        expect(res.status).toBe(200);
        expect(res.body.incidentId).toBeDefined();
        countWhenTripped = await incidentCount();
        expect(countWhenTripped).toBe(before);
        break;
      }

      const carrier = res.body.incidentId as string;
      expect(carrier).toBeDefined();
      const events = await timeline(carrier);
      await request(server)
        .post(`/o/${SLUG}/incidents/${carrier}/events`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          type: 'status.changed',
          expectedSeq: events.length,
          payload: { status: 'resolved' },
        })
        .expect(201);
    }

    expect(tripped).toBe(true);

    const audited = await stack.prisma.auditLogEntry.findFirst({
      where: { action: 'selfmon.circuit_breaker.tripped' },
    });
    expect(audited).not.toBeNull();
  }, 120_000);
});
