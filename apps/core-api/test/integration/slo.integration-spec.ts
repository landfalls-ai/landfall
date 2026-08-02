// Feature 032 (Slice A+B of GitHub issue #107) — SLO / error-budget engine.
// Covers: tenant isolation of SLO Definitions (SC-002), unknown-source
// rejection, and the evaluator producing a live burn-rate result reachable via
// GET .../burn-rate once a manual tick has run (US1/US2/US2b).
import request from 'supertest';
import type { Server } from 'node:http';
import { PluginRegistry } from '@landfall/signals';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { UNREACHABLE_AWS_ENDPOINT, seedAwsConnection } from './connections';
import { SloEvaluatorService } from '../../src/slo/slo-evaluator.service';

describe('SLO / error-budget engine (feature 032) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let token: string;
  const slug = 'slo-org';
  const otherSlug = 'slo-other-org';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    token = await onboardUser(stack.app, 'slo-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Slo Org', slug })
      .expect(201);
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Slo Other Org', slug: otherSlug })
      .expect(201);

    // Feature 046: `create` refuses a source the ORGANIZATION has not connected,
    // so `cloudwatch` has to exist for this org before an SLO can name it.
    // Deliberately pointed at a closed port: this spec never reads a real
    // metric — the evaluator tests stub the transport or assert graceful
    // degradation — and a blank endpoint would send the read to real AWS.
    await seedAwsConnection(stack.app, stack.prisma, slug, {
      endpoint: UNREACHABLE_AWS_ENDPOINT,
      region: 'us-east-1',
      accessKeyId: 'test',
      secretAccessKey: 'test',
      label: 'unreachable (fixture)',
    });
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  const auth = () => ({ Authorization: `Bearer ${token}` });

  const createBody = {
    name: 'checkout-availability',
    source: 'cloudwatch',
    operation: 'getMetricStatistics',
    params: { Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate' },
    totalCountPath: 'Datapoints[].SampleCount',
    badCountPath: 'Datapoints[].Errors',
    objectiveBps: 9990,
    windowDays: 30,
  };

  it('creates an SLO Definition, tenant-scoped and readable back (US1#1)', async () => {
    const created = await request(server)
      .post(`/o/${slug}/slo`)
      .set(auth())
      .send(createBody)
      .expect(201);

    expect(created.body.id).toBeDefined();
    expect(created.body.name).toBe('checkout-availability');

    const list = await request(server).get(`/o/${slug}/slo`).set(auth()).expect(200);
    expect(list.body.some((s: { id: string }) => s.id === created.body.id)).toBe(true);
  });

  it('never returns another org\'s SLO Definitions (US1#2, SC-002)', async () => {
    const created = await request(server)
      .post(`/o/${slug}/slo`)
      .set(auth())
      .send({ ...createBody, name: 'isolation-check' })
      .expect(201);

    const otherList = await request(server).get(`/o/${otherSlug}/slo`).set(auth()).expect(200);
    expect(otherList.body.some((s: { id: string }) => s.id === created.body.id)).toBe(false);

    // and a direct GET by id under the other org's slug is a 404, not a leak
    await request(server).get(`/o/${otherSlug}/slo/${created.body.id}`).set(auth()).expect(404);
  });

  it('rejects an SLO referencing an unknown signal source', async () => {
    await request(server)
      .post(`/o/${slug}/slo`)
      .set(auth())
      .send({ ...createBody, name: 'bad-source', source: 'not-a-real-source' })
      .expect(404);
  });

  it('produces a live burn-rate result reachable via GET .../burn-rate once evaluated (US2b)', async () => {
    const created = await request(server)
      .post(`/o/${slug}/slo`)
      .set(auth())
      .send({ ...createBody, name: 'evaluated-slo' })
      .expect(201);
    const id = created.body.id as string;

    // Not yet evaluated → 404 (contracts.md's "not yet available" convention).
    await request(server).get(`/o/${slug}/slo/${id}/burn-rate`).set(auth()).expect(404);

    // Manually trigger a tick (the evaluator itself is jest-gated separately in
    // libs/slo; this only proves the wiring reaches the cache + HTTP surface).
    const org = await stack.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
    const evaluator = stack.app.get(SloEvaluatorService);
    await evaluator.evaluateOne({
      id,
      tenantId: org!.id,
      source: createBody.source,
      operation: createBody.operation,
      params: createBody.params,
      totalCountPath: createBody.totalCountPath,
      badCountPath: createBody.badCountPath,
      objectiveBps: createBody.objectiveBps,
      windowDays: createBody.windowDays,
    });

    const result = await request(server).get(`/o/${slug}/slo/${id}/burn-rate`).set(auth()).expect(200);
    expect(result.body.sloId).toBe(id);
    expect(result.body).toHaveProperty('remainingBudgetFraction');
    expect(result.body).toHaveProperty('burnMultiple');
    expect(result.body).toHaveProperty('stale');
  });

  it('reports stale:true (never a crash/empty response) when the signal read is partial (T029)', async () => {
    const created = await request(server)
      .post(`/o/${slug}/slo`)
      .set(auth())
      .send({ ...createBody, name: 'partial-read-slo' })
      .expect(201);
    const id = created.body.id as string;

    const org = await stack.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
    const evaluator = stack.app.get(SloEvaluatorService);
    const registry = stack.app.get(PluginRegistry);

    // Controlled `partial: true` fixture (graceful degradation, FR-010) —
    // stub the registry's invoke rather than pointing a real source at a dead
    // endpoint, so this is deterministic and independent of LocalStack/network.
    const invokeSpy = jest.spyOn(registry, 'invoke').mockResolvedValue({
      source: createBody.source,
      operation: createBody.operation,
      params: createBody.params,
      fetchedAt: new Date().toISOString(),
      raw: undefined,
      partial: true,
      error: 'stubbed transport failure',
    });

    try {
      await evaluator.evaluateOne({
        id,
        tenantId: org!.id,
        source: createBody.source,
        operation: createBody.operation,
        params: createBody.params,
        totalCountPath: createBody.totalCountPath,
        badCountPath: createBody.badCountPath,
        objectiveBps: createBody.objectiveBps,
        windowDays: createBody.windowDays,
      });
    } finally {
      invokeSpy.mockRestore();
    }

    // Never a crash/empty response — a well-formed 200 with stale:true.
    const result = await request(server).get(`/o/${slug}/slo/${id}/burn-rate`).set(auth()).expect(200);
    expect(result.body.sloId).toBe(id);
    expect(result.body.stale).toBe(true);
    expect(result.body).toHaveProperty('remainingBudgetFraction');
    expect(result.body).toHaveProperty('burnMultiple');
    expect(Array.isArray(result.body.windows)).toBe(true);
  });

  it('deletes an SLO Definition (admin)', async () => {
    const created = await request(server)
      .post(`/o/${slug}/slo`)
      .set(auth())
      .send({ ...createBody, name: 'to-delete' })
      .expect(201);

    await request(server).delete(`/o/${slug}/slo/${created.body.id}`).set(auth()).expect(204);
    await request(server).get(`/o/${slug}/slo/${created.body.id}`).set(auth()).expect(404);
  });
});
