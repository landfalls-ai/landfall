// T085/T086 — statelessness + resilience across replicas (US10, SC-013, FR-039,
// FR-040). Boots TWO independent app replicas (`appA`, `appB`) sharing ONE set
// of Postgres + Redis + NATS + OpenFGA containers via the exported
// `startRealtimeStack()` helper (bootstrap.ts is REUSED unchanged).
//
// The suite proves that the backend services are stateless: because every piece
// of durable state lives in externalized stores (Postgres for the event store /
// read models, OpenFGA for authz relations, Redis for realtime fan-out) and the
// session JWT is signed with a shared `AUTH_SESSION_SECRET`, ANY replica can
// serve ANY request with no sticky sessions.
//
//  - T086 (statelessness, FR-039): data is written through replica A's HTTP API,
//    then read back through replica B's HTTP API — no affinity, identical result.
//  - T085 (resilience, SC-013/FR-040): replica A is then `close()`d to simulate a
//    lost pod/replica. Replica B must keep serving reads AND accept new writes,
//    and the committed event-sourced timeline must be intact (zero state loss).

import request from 'supertest';
import type { Server } from 'node:http';
import { startRealtimeStack, type RealtimeStack } from './bootstrap';
import { onboardUser } from './flows';

interface TimelineEventMsg {
  seq: number;
  type: string;
}

describe('resilience + statelessness (US10) cross-instance integration', () => {
  let stack: RealtimeStack;
  let serverA: Server;
  let serverB: Server;
  let ownerToken: string;
  let incidentId: string;
  const slug = 'resilience-org';
  const orgName = 'Resilience Org';

  beforeAll(async () => {
    stack = await startRealtimeStack();
    serverA = stack.appA.getHttpServer();
    serverB = stack.appB.getHttpServer();

    // --- All writes go through replica A only ---------------------------------
    ownerToken = await onboardUser(stack.appA, 'resilience-owner@example.com');

    await request(serverA)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: orgName, slug })
      .expect(201);

    const created = await request(serverA)
      .post(`/o/${slug}/incidents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);
    incidentId = created.body.id as string;
    expect(incidentId).toBeDefined();

    // Feature 20260904-095747 (FR-021): the create above already committed the
    // declaration (`incident.opened`, seq 0) in the same transaction as the
    // row. Commit one more durable event (seq 1) via replica A through the
    // events API, so both write paths are exercised on A.
    await request(serverA)
      .post(`/o/${slug}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        type: 'incident.opened',
        expectedSeq: 1,
        payload: { title: 'Primary region degraded', severity: 'sev2' },
      })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('T086/FR-039: data written via replica A is readable via replica B (stateless, no sticky sessions)', async () => {
    // Same session token minted against A is accepted by B (auth state is not
    // held in-process; the JWT is verified with the shared session secret).
    const org = await request(serverB)
      .get(`/o/${slug}/organization`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(org.body.slug).toBe(slug);
    expect(org.body.name).toBe(orgName);

    // The event-sourced timeline created on A is served identically by B.
    const timeline = await request(serverB)
      .get(`/o/${slug}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const events = timeline.body as TimelineEventMsg[];
    expect(events).toHaveLength(2);
    expect(events.map((e) => e.seq)).toEqual([0, 1]);
    expect(events.map((e) => e.type)).toEqual(['incident.opened', 'incident.opened']);
  }, 30_000);

  it('T085/SC-013/FR-040: after replica A is lost, replica B keeps serving with zero committed-state loss', async () => {
    // Simulate a lost replica: A goes away entirely.
    await stack.appA.close();

    // B's readiness probe still reports healthy (its critical deps are shared,
    // externalized stores — unaffected by A's departure).
    const ready = await request(serverB).get('/health/ready').expect(200);
    expect(ready.body.status).toBe('ok');

    // Continuity of reads: the committed event survives on B (durable in Postgres).
    const timeline = await request(serverB)
      .get(`/o/${slug}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const events = timeline.body as TimelineEventMsg[];
    expect(events).toHaveLength(2);
    expect(events.map((e) => e.seq)).toEqual([0, 1]);
    expect(events.map((e) => e.type)).toEqual(['incident.opened', 'incident.opened']);

    // Continuity of writes: B accepts a NEW event now that A is gone, and the
    // append lands on the same durable stream (seq 2) with no data loss.
    await request(serverB)
      .post(`/o/${slug}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        type: 'severity.changed',
        expectedSeq: 2,
        payload: { severity: 'sev1' },
      })
      .expect(201);

    const after = await request(serverB)
      .get(`/o/${slug}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const afterEvents = after.body as TimelineEventMsg[];
    expect(afterEvents).toHaveLength(3);
    expect(afterEvents.map((e) => e.seq)).toEqual([0, 1, 2]);
    expect(afterEvents[2].type).toBe('severity.changed');
  }, 60_000);
});
