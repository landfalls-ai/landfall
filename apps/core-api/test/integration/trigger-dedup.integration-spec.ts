// trigger-dedup.integration-spec.ts — 20260904-090804 (alert dedup and
// recovery). Drives `POST /triggers` with a real ingest token against the real
// stack: a repeat attaches, a recovery is recorded, nothing opens twice, and a
// resolved room is a new situation.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

interface TimelineEvent { seq: number; type: string; payload: Record<string, unknown> }

describe('alert dedup and recovery (20260904-090804) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'dedup-org';
  let ownerToken: string;
  let ingestToken: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    ownerToken = await onboardUser(stack.app, 'dedup-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${ownerToken}`).send({ name: 'Dedup Org', slug }).expect(201);
    const issue = await request(server).post(`/o/${slug}/triggers/ingest-token`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    ingestToken = issue.body.token as string;
  }, 180_000);

  afterAll(async () => { await stack?.stop(); }, 60_000);

  const post = (body: Record<string, unknown>) => request(server).post('/triggers').set('Authorization', `Bearer ${ingestToken}`).send(body);
  const events = async (id: string): Promise<TimelineEvent[]> =>
    (await request(server).get(`/o/${slug}/incidents/${id}/events`).set('Authorization', `Bearer ${ownerToken}`).expect(200)).body as TimelineEvent[];
  const types = (tl: TimelineEvent[]) => tl.map((e) => e.type);
  const resolveAsHuman = async (id: string) => {
    const tl = await events(id);
    const expectedSeq = Math.max(...tl.map((e) => e.seq)) + 1;
    await request(server).post(`/o/${slug}/incidents/${id}/events`).set('Authorization', `Bearer ${ownerToken}`).send({ type: 'status.changed', expectedSeq, payload: { status: 'resolved' } }).expect(201);
  };

  const datadog = (overrides: Record<string, unknown> = {}) => ({
    title: '[checkout] p99 latency above 2s',
    alert_type: 'error',
    alert_transition: 'Triggered',
    alert_id: 'mon-42',
    event_id: 'evt-1',
    priority: 'P2',
    body: 'p99 crossed 2s over 5 minutes',
    tags: ['service:checkout', 'env:prod'],
    link: 'https://app.datadoghq.com/monitors/42',
    ...overrides,
  });

  it('Datadog: opens once, attaches repeats, ignores a replay, records a recovery, reopens after a human resolves', async () => {
    const opened = await post(datadog()).expect(201);
    expect(opened.body.outcome).toBe('opened');
    const id = opened.body.incidentId as string;
    const seed = await events(id);
    const triggered = seed.find((e) => e.type === 'incident.triggered');
    expect(triggered?.payload.externalRef).toMatchObject({ system: 'datadog', id: 'datadog:alert:mon-42', deliveryId: 'evt-1', url: 'https://app.datadoghq.com/monitors/42' });

    // Same delivery again (same provider event id): replay → attached, nothing appended.
    const replay = await post(datadog()).expect(200);
    expect(replay.body).toMatchObject({ outcome: 'attached', incidentId: id });
    expect((await events(id)).length).toBe(seed.length);

    // A re-notification with a new event id: one repeat entry.
    const repeat = await post(datadog({ event_id: 'evt-2', alert_transition: 'Re-Triggered' })).expect(200);
    expect(repeat.body).toMatchObject({ outcome: 'attached', incidentId: id });
    const afterRepeat = await events(id);
    expect(types(afterRepeat).filter((t) => t === 'trigger.repeated')).toHaveLength(1);
    expect(afterRepeat.find((e) => e.type === 'trigger.repeated')?.payload).toMatchObject({ kind: 'repeat', source: 'datadog', state: 'error' });

    // Recovery: recorded on the room, status unchanged, no new incident.
    const recovery = await post(datadog({ event_id: 'evt-3', alert_transition: 'Recovered', alert_type: 'success', body: 'p99 back under 2s' })).expect(200);
    expect(recovery.body).toMatchObject({ outcome: 'recorded', incidentId: id });
    const afterRecovery = await events(id);
    expect(types(afterRecovery)).toContain('trigger.recovered');
    expect(afterRecovery.some((e) => e.type === 'status.changed')).toBe(false);
    const state = await request(server).get(`/o/${slug}/incidents/${id}/state`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect(String((state.body as { state?: { status?: string } }).state?.status ?? 'open')).not.toMatch(/resolv|closed/i);

    // A flap while the room is open is still one situation.
    await post(datadog({ event_id: 'evt-4', alert_transition: 'Triggered' })).expect(200);
    const list = await request(server).get(`/o/${slug}/incidents?limit=200`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    const mine = (list.body.items as Array<{ id: string; title: string }>).filter((i) => i.title === '[checkout] p99 latency above 2s');
    expect(mine).toHaveLength(1);

    // A human resolves; the next trigger is a new situation.
    await resolveAsHuman(id);
    const reopened = await post(datadog({ event_id: 'evt-5' })).expect(201);
    expect(reopened.body.outcome).toBe('opened');
    expect(reopened.body.incidentId).not.toBe(id);
  }, 120_000);

  it('Datadog: a recovery for an alert with no open room is ignored and writes nothing', async () => {
    const before = await request(server).get(`/o/${slug}/incidents?limit=200`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    const r = await post(datadog({ alert_id: 'mon-never-seen', event_id: 'evt-x', alert_transition: 'Recovered', alert_type: 'success' })).expect(200);
    expect(r.body).toMatchObject({ outcome: 'ignored', reason: 'no-open-incident', incidentId: '' });
    const after = await request(server).get(`/o/${slug}/incidents?limit=200`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect(after.body.items.length).toBe(before.body.items.length);
  }, 60_000);

  it('Datadog: the documented pre-feature payload (no ids) attaches by title + tags and records every unchanged re-notify', async () => {
    const legacy = { title: '[core-api] Log volume above expected on dev', alert_type: 'error', priority: 'P3', body: 'core-api is logging above its expected volume on dev.', tags: ['service:core-api', 'env:dev'] };
    const opened = await post(legacy).expect(201);
    const id = opened.body.incidentId as string;
    expect((await events(id)).find((e) => e.type === 'incident.triggered')?.payload.externalRef).toMatchObject({ system: 'datadog', id: expect.stringMatching(/^datadog:title:/) });
    // Two identical re-notifies: derived ids are never replay keys, so both are repeats.
    await post(legacy).expect(200);
    await post(legacy).expect(200);
    expect(types(await events(id)).filter((t) => t === 'trigger.repeated')).toHaveLength(2);
    // The recovery message (alert_type success) lands on the same room.
    const rec = await post({ ...legacy, alert_type: 'success', body: 'Log volume is back within the expected range.' }).expect(200);
    expect(rec.body).toMatchObject({ outcome: 'recorded', incidentId: id });
  }, 60_000);

  it('CloudWatch: ALARM opens, a second ALARM attaches, OK is recorded, a replayed message never opens twice', async () => {
    const alarm = (state: string, at: string) => ({
      AlarmName: 'core-api-db-cpu-high',
      AlarmArn: 'arn:aws:cloudwatch:eu-west-1:123456789012:alarm:core-api-db-cpu-high',
      AWSAccountId: '123456789012',
      Region: 'EU (Ireland)',
      NewStateValue: state,
      NewStateReason: `state ${state}`,
      StateChangeTime: at,
      Trigger: { Namespace: 'AWS/RDS', MetricName: 'CPUUtilization', Threshold: 90, Dimensions: [{ name: 'DBInstanceIdentifier', value: 'core-api-db' }] },
    });
    const opened = await post(alarm('ALARM', '2026-09-04T09:41:00.000+0000')).expect(201);
    const id = opened.body.incidentId as string;
    expect((await post(alarm('ALARM', '2026-09-04T09:41:00.000+0000')).expect(200)).body.outcome).toBe('attached'); // replay
    expect((await post(alarm('ALARM', '2026-09-04T09:46:00.000+0000')).expect(200)).body.outcome).toBe('attached');
    const ok = await post(alarm('OK', '2026-09-04T09:52:00.000+0000')).expect(200);
    expect(ok.body).toMatchObject({ outcome: 'recorded', incidentId: id });
    const insufficient = await post(alarm('INSUFFICIENT_DATA', '2026-09-04T09:55:00.000+0000')).expect(200);
    expect(insufficient.body.outcome).toBe('recorded');
    const tl = await events(id);
    expect(types(tl).filter((t) => t === 'trigger.repeated')).toHaveLength(2); // second ALARM + no-data
    expect(types(tl).filter((t) => t === 'trigger.recovered')).toHaveLength(1);
    expect(tl.find((e) => e.type === 'incident.triggered')?.payload.externalRef).toMatchObject({ system: 'cloudwatch', id: 'cloudwatch:arn:aws:cloudwatch:eu-west-1:123456789012:alarm:core-api-db-cpu-high' });
    // OK with no open room → ignored.
    const orphan = await post({ ...alarm('OK', '2026-09-04T10:00:00.000+0000'), AlarmArn: 'arn:aws:cloudwatch:eu-west-1:123456789012:alarm:never-seen', AlarmName: 'never-seen' }).expect(200);
    expect(orphan.body).toMatchObject({ outcome: 'ignored', reason: 'no-open-incident' });
  }, 90_000);
});
