// diagnosis-run-concurrency.integration-spec.ts — 112-diagnosis-run-scope-fix, US3.
//
// Proves the fix for the review-caught check-then-act race in PR #1928: two
// TRULY CONCURRENT `POST .../diagnose` requests (fired together via
// Promise.all, not sequentially) against the same incident must never both
// succeed. `DiagnosisService.startRun()`'s Postgres advisory lock
// (`withRunStartLock`, keyed per-incident) is what has to make this true —
// a sequential test (request 1, await, THEN request 2) would prove nothing
// about the race the review actually found, since a check-then-act bug only
// shows up when the two checks genuinely overlap in time.
//
// DIAGNOSIS_AUTOSTART is deliberately left unset (unlike
// diagnosis-autostart.integration-spec.ts) so this spec controls exactly
// when startRun is invoked. The lock section (timeline check + the
// agent.run.started append) runs BEFORE esm-loader.ts's dynamic import of
// the diagnosis engine, so — unlike the deadline/cancellation path (see
// tasks.md T007) — this test is NOT affected by that unrelated, pre-existing
// Jest/ESM limitation: the race being tested here is fully resolved before
// the engine load is ever attempted.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

interface TimelineEvent { seq: number; type: string; payload: Record<string, unknown> }

describe('diagnosis: two genuinely concurrent POST .../diagnose calls never both start a run (112-diagnosis-run-scope-fix, US3)', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'run-concurrency-org';
  let token: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'run-concurrency-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Run Concurrency Org', slug })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  it('exactly one of two simultaneous diagnose requests succeeds; the timeline never carries two agent.run.started events', async () => {
    const trig = await request(server)
      .post(`/o/${slug}/triggers`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'CloudFront 5xx', entityHint: 'service:web-edge', severity: 'sev2' })
      .expect(201);
    const incidentId = trig.body.incidentId as string;

    // Fired together, not awaited one at a time — this is the whole point.
    const [first, second] = await Promise.all([
      request(server).post(`/o/${slug}/incidents/${incidentId}/diagnose`).set('Authorization', `Bearer ${token}`),
      request(server).post(`/o/${slug}/incidents/${incidentId}/diagnose`).set('Authorization', `Bearer ${token}`),
    ]);

    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([202, 409]);

    const events = (
      await request(server)
        .get(`/o/${slug}/incidents/${incidentId}/events`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as TimelineEvent[];
    const startedCount = events.filter((e) => e.type === 'agent.run.started').length;
    expect(startedCount).toBe(1);
  }, 60_000);

  it('a THIRD request, fired after the first two have already settled, also never starts a second run', async () => {
    const trig = await request(server)
      .post(`/o/${slug}/triggers`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'CloudFront 5xx', entityHint: 'service:web-edge', severity: 'sev2' })
      .expect(201);
    const incidentId = trig.body.incidentId as string;

    const [a, b, c] = await Promise.all([
      request(server).post(`/o/${slug}/incidents/${incidentId}/diagnose`).set('Authorization', `Bearer ${token}`),
      request(server).post(`/o/${slug}/incidents/${incidentId}/diagnose`).set('Authorization', `Bearer ${token}`),
      request(server).post(`/o/${slug}/incidents/${incidentId}/diagnose`).set('Authorization', `Bearer ${token}`),
    ]);

    const succeeded = [a.status, b.status, c.status].filter((s) => s === 202);
    const refused = [a.status, b.status, c.status].filter((s) => s === 409);
    expect(succeeded.length).toBe(1);
    expect(refused.length).toBe(2);

    const events = (
      await request(server)
        .get(`/o/${slug}/incidents/${incidentId}/events`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as TimelineEvent[];
    expect(events.filter((e) => e.type === 'agent.run.started').length).toBe(1);
  }, 60_000);
});
