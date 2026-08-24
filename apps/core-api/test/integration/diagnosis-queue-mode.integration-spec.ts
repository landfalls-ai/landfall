// diagnosis-queue-mode.integration-spec.ts — 20260825-service-extraction-
// roadmap US1 (T013): the full queue path against real containers —
// enqueue (launcher, outbox) → relay (worker role) → JetStream durable
// consumer → executeRun → terminal event on the timeline — plus the
// redelivery-idempotency drop.
//
// The run itself GIVES UP here (no Ollama/ESM engine loads under jest — the
// same accepted reality as diagnosis-autostart.integration-spec.ts): what
// this spec proves is that the run executed IN THE WORKER APP and reached a
// terminal state end to end. Inline-mode byte-identity is covered by the
// entire pre-existing diagnosis suite, which runs with DIAGNOSIS_EXECUTION
// unset.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
// WorkerAppModule is require()d lazily inside beforeAll, NEVER top-level:
// importing it evaluates AppConfigModule.forRoot(), which snapshots AND
// writes schema defaults back into process.env BEFORE startStack has set the
// container URLs/secrets — poisoning every `??=` in bootstrap.ts (the same
// reason bootstrap defers require('../../src/app.module')).

interface TimelineEvent { seq: number; type: string; occurredAt?: string; payload: Record<string, unknown> }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TERMINAL = new Set(['agent.run.concluded', 'agent.run.gaveup']);

describe('diagnosis queue mode — worker-executed runs (US1) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let worker: INestApplication;
  const slug = 'queue-mode-org';
  let token: string;

  beforeAll(async () => {
    // Core app: queue mode, NO background roles — it must only enqueue.
    process.env.DIAGNOSIS_EXECUTION = 'queue';
    process.env.BACKGROUND_ROLES = 'none';
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'queue-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Queue Mode Org', slug })
      .expect(201);

    // Worker app: owns diagnosis + the relay (without relay, outbox rows
    // never reach JetStream and the whole path would falsely "pass" by
    // timing out). Same process env → same containers.
    process.env.BACKGROUND_ROLES = 'diagnosis,relay';
    const { WorkerAppModule } =
      require('../../src/worker/worker-app.module') as typeof import('../../src/worker/worker-app.module');
    const mod = await Test.createTestingModule({ imports: [WorkerAppModule] }).compile();
    worker = mod.createNestApplication();
    await worker.init();
  }, 240_000);

  afterAll(async () => {
    delete process.env.DIAGNOSIS_EXECUTION;
    delete process.env.BACKGROUND_ROLES;
    await worker?.close();
    await stack?.app?.close();
  });

  const timeline = async (incidentId: string): Promise<TimelineEvent[]> =>
    (
      await request(server)
        .get(`/o/${slug}/incidents/${incidentId}/events`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as TimelineEvent[];

  it('a human start request is queued, executed by the worker, and reaches a terminal state on the timeline', async () => {
    const trig = await request(server)
      .post(`/o/${slug}/triggers`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Queue-mode incident', entityHint: 'service:web-edge', severity: 'sev2' })
      .expect(201);
    const incidentId = trig.body.incidentId as string;

    const res = await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/diagnose`)
      .set('Authorization', `Bearer ${token}`)
      .expect(202);
    expect(res.body.status).toBe('queued');

    // enqueue → 1s relay tick → durable consumer → claim + run + terminal.
    let events: TimelineEvent[] = [];
    let terminal = false;
    for (let i = 0; i < 120 && !terminal; i++) {
      events = await timeline(incidentId);
      terminal = events.some((e) => TERMINAL.has(e.type));
      if (!terminal) await sleep(500);
    }
    expect(events.some((e) => e.type === 'agent.run.started')).toBe(true);
    expect(terminal).toBe(true);
    // Ordering: the run start precedes its terminal event.
    const startSeq = events.find((e) => e.type === 'agent.run.started')!.seq;
    const termSeq = events.find((e) => TERMINAL.has(e.type))!.seq;
    expect(termSeq).toBeGreaterThan(startSeq);
  }, 120_000);

  it('a redelivered/duplicate job for an already-satisfied request is dropped, not re-run', async () => {
    const trig = await request(server)
      .post(`/o/${slug}/triggers`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Duplicate-job incident', entityHint: 'service:web-edge', severity: 'sev2' })
      .expect(201);
    const incidentId = trig.body.incidentId as string;

    await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/diagnose`)
      .set('Authorization', `Bearer ${token}`)
      .expect(202);

    let events: TimelineEvent[] = [];
    for (let i = 0; i < 120; i++) {
      events = await timeline(incidentId);
      if (events.some((e) => TERMINAL.has(e.type))) break;
      await sleep(500);
    }
    const startsBefore = events.filter((e) => e.type === 'agent.run.started').length;
    expect(startsBefore).toBe(1);

    // Simulate a crash-before-ack redelivery: a second job whose requestedAt
    // PREDATES the run that already satisfied it (that back-dating is what
    // makes it a REDELIVERY shape rather than a legitimate new request —
    // enqueued directly because the launcher can only mint now-stamped jobs).
    const { OutboxService } = await import('@landfall/events');
    const { PrismaService, withTenant, resolveTenantIdBySlug } = await import('@landfall/persistence');
    const prisma = stack.app.get(PrismaService);
    const outbox = stack.app.get(OutboxService);
    const tenantId = (await resolveTenantIdBySlug(prisma, slug))!;
    const backdated = new Date(Date.now() - 60_000).toISOString();
    await withTenant(prisma, tenantId, (tx) =>
      outbox.enqueue(tx, {
        id: randomUUID(),
        tenantId,
        type: 'diagnosis.run.requested',
        streamKey: `diagnosis-run:${incidentId}`,
        seq: 0,
        actorType: 'system',
        actorId: 'redelivery-test',
        payload: { tenantId, slug, incidentId, requestedBy: 'redelivery-test', requestedAt: backdated },
        occurredAt: backdated,
      }),
    );

    // Give relay + consumer ample time; the start count must not grow.
    await sleep(6_000);
    const after = await timeline(incidentId);
    expect(after.filter((e) => e.type === 'agent.run.started').length).toBe(startsBefore);
  }, 120_000);
});
