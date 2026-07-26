// T067/T068 — incident event-backbone integration (US7). Boots the real app and
// exercises: create incident → append an ordered sequence of events → read the
// timeline in order and the projected state; append-only + optimistic
// concurrency (a stale expectedSeq is rejected 409); and replay (state as-of a
// past seq differs from current). SC-008, FR-016/FR-018/FR-031.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('incidents (US7) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  let incidentId: string;
  const slug = 'incident-org';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    ownerToken = await onboardUser(
      stack.app,
      stack.mailhogApiUrl,
      'incident-owner@example.com',
    );
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Incident Org', slug })
      .expect(201);

    const created = await request(server)
      .post(`/o/${slug}/incidents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);
    incidentId = created.body.id as string;
    expect(incidentId).toBeDefined();
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  const append = (event: {
    type: string;
    expectedSeq: number;
    payload: Record<string, unknown>;
  }) =>
    request(server)
      .post(`/o/${slug}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send(event);

  it('appends an ordered sequence and projects timeline + state', async () => {
    await append({
      type: 'incident.opened',
      expectedSeq: 0,
      payload: { title: 'Checkout is down', severity: 'sev2' },
    }).expect(201);

    await append({
      type: 'severity.changed',
      expectedSeq: 1,
      payload: { severity: 'sev1' },
    }).expect(201);

    await append({
      type: 'status.changed',
      expectedSeq: 2,
      payload: { status: 'mitigated' },
    }).expect(201);

    // Timeline is returned in seq order.
    const timeline = await request(server)
      .get(`/o/${slug}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const events = timeline.body as Array<{ seq: number; type: string }>;
    expect(events.map((e) => e.seq)).toEqual([0, 1, 2]);
    expect(events.map((e) => e.type)).toEqual([
      'incident.opened',
      'severity.changed',
      'status.changed',
    ]);

    // Current state == the fold over the full stream.
    const state = await request(server)
      .get(`/o/${slug}/incidents/${incidentId}/state`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    // toMatchObject (not toEqual): the projection also carries the feature-031
    // per-org `number` + `displayId`, which are asserted in incident-number.spec.
    expect(state.body.state).toMatchObject({
      title: 'Checkout is down',
      status: 'mitigated',
      severity: 'sev1',
    });
  });

  it('rejects a stale expectedSeq with 409 (append-only concurrency)', async () => {
    // seq 0 was already taken by the opened event → unique violation → 409.
    const res = await append({
      type: 'status.changed',
      expectedSeq: 0,
      payload: { status: 'closed' },
    }).expect(409);
    expect(String(res.body.message)).toMatch(/expectedSeq stale/i);

    // The timeline is unchanged — the rejected append wrote nothing.
    const timeline = await request(server)
      .get(`/o/${slug}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect((timeline.body as unknown[]).length).toBe(3);
  });

  it('replays historical state as-of a past seq (differs from current)', async () => {
    // As-of seq 0: only the opened event has been applied.
    const asOfOpen = await request(server)
      .get(`/o/${slug}/incidents/${incidentId}/state?throughSeq=0`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(asOfOpen.body.state).toMatchObject({
      title: 'Checkout is down',
      status: 'open',
      severity: 'sev2',
    });

    // As-of seq 1: severity bumped, status still open.
    const asOfSev = await request(server)
      .get(`/o/${slug}/incidents/${incidentId}/state?throughSeq=1`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(asOfSev.body.state).toMatchObject({
      title: 'Checkout is down',
      status: 'open',
      severity: 'sev1',
    });

    // Sanity: historical differs from current.
    const current = await request(server)
      .get(`/o/${slug}/incidents/${incidentId}/state`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(current.body.state.status).toBe('mitigated');
    expect(current.body.state.status).not.toBe(asOfOpen.body.state.status);
  });
});
