// CloudFront 5xx scenario-as-eval (feature 002, US4 — T031/T032/T034) integration.
//
// The canonical `cloudfront-5xx` scenario doubles as a deterministic eval /
// regression suite (PRODUCT_PLAN §13, contracts/scenario.md). This spec boots
// real LocalStack + the real core-api app, onboards a tenant, runs the scenario
// end-to-end (baseline → fault → recovery, firing the REAL trigger gateway),
// then runs the golden `EvalExpectation`s from `@landfall/simulation` against the
// created incident and the RAW signals read back through the product's
// `SignalsService.invoke(...)`:
//
//   T031 — POSITIVE: every golden expectation passes (correct entity + sev2 from
//     the trigger; fault-window root-cause signals — 5xx ~6%, origin p99 ~4x
//     baseline, HealthyHostCount=2, eu-west-1 error lines, the 14:32 deploy;
//     recovery back to baseline) → reports deterministic pass/fail (SC-009,
//     FR-018).
//   T032 — NEGATIVE: the same golden expectations are pointed at a controlled
//     fault (a regressed entity, and an adapter that stops returning datapoints)
//     and MUST fail with a clear `detail` — proving the eval catches regressions
//     rather than always passing (FR-019).
//
// Named `*-eval.integration-spec.ts` so the existing core-api `test:integration`
// target / CI `integration` job (`jest.integration.config.ts` testMatch
// `**/*.integration-spec.ts`, run via `pnpm nx run-many -t test:integration`)
// picks it up with no config change (T034).
//
// The simulator (write clients) is the dev/CI test double; the product signals
// plugins stay strictly read-only. No production AWS is ever touched (SC-006/7).

import request from 'supertest';
import type { Server } from 'node:http';
import type { TenantContext } from '@landfall/signals';
import {
  ScenarioRunner,
  HttpTriggerGateway,
  TelemetrySimulator,
  ManualClock,
  cloudfront5xxScenario,
  cloudfront5xxRefs,
  runEvals,
  cloudfront5xxExpectations,
  type FetchLike,
  type EvalContext,
  type SignalsReader,
  type ScenarioRunResult,
} from '@landfall/simulation';
import { startLocalStack, type StartedLocalStack } from '@landfall/testing';
import { seedAwsConnection } from './connections';
import { SignalsService } from '../../src/signals/signals.service';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('cloudfront-5xx scenario-as-eval (feature 002 US4)', () => {
  let localstack: StartedLocalStack;
  let stack: IntegrationStack;
  let server: Server;
  let signalsService: SignalsService;
  let ownerToken: string;
  let ingestToken: string;
  let orgId: string;
  let tenantCtx: TenantContext;
  let run: ScenarioRunResult;
  const slug = 'eval-org';

  beforeAll(async () => {
    localstack = await startLocalStack();

    // Point the app's AWS config at LocalStack BEFORE startStack() requires the
    // AppModule (which snapshots process.env), so the product SignalsService's
    // CloudWatch plugin reads back from the same LocalStack the simulator wrote.
    process.env.AWS_ENDPOINT_URL = localstack.endpoint;
    process.env.AWS_REGION = localstack.region;
    process.env.AWS_ACCESS_KEY_ID = localstack.credentials.accessKeyId;
    process.env.AWS_SECRET_ACCESS_KEY = localstack.credentials.secretAccessKey;

    stack = await startStack();
    server = stack.app.getHttpServer();
    signalsService = stack.app.get(SignalsService);

    ownerToken = await onboardUser(stack.app, 'eval-owner@example.com');
    const org = await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Eval Org', slug })
      .expect(201);
    orgId = org.body.id as string;
    tenantCtx = { tenantId: orgId, actorId: 'eval' };

    // Feature 046: the eval reads RAW signals through the tenant registry, which
    // resolves credentials from this organization's own connection. Without it
    // every golden expectation fails on `undefined.Datapoints`.
    await seedAwsConnection(stack.app, stack.prisma, slug, {
      endpoint: localstack.endpoint,
      region: localstack.region,
      accessKeyId: localstack.credentials.accessKeyId,
      secretAccessKey: localstack.credentials.secretAccessKey,
    });

    const issue = await request(server)
      .post(`/o/${slug}/triggers/ingest-token`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    ingestToken = issue.body.token as string;

    // Run the canonical scenario once; both the positive and negative evals
    // assert against this single deterministic run.
    const simulator = new TelemetrySimulator({
      endpoint: localstack.endpoint,
      region: localstack.region,
      accessKeyId: localstack.credentials.accessKeyId,
      secretAccessKey: localstack.credentials.secretAccessKey,
    });
    const runner = new ScenarioRunner({
      simulator,
      triggerGateway: supertestGateway(ingestToken),
    });
    // Base the run in the recent past so every datapoint is a valid CloudWatch ts.
    const clock = new ManualClock(Date.now() - 40 * 60_000);
    run = await runner.run(cloudfront5xxScenario(), { seed: 7, clock });
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
    await localstack?.stop();
    delete process.env.AWS_ENDPOINT_URL;
    delete process.env.AWS_REGION;
    delete process.env.AWS_ACCESS_KEY_ID;
    delete process.env.AWS_SECRET_ACCESS_KEY;
  }, 120_000);

  /** A FetchLike backed by supertest so `fireTrigger` exercises the real gateway. */
  function supertestGateway(token: string): HttpTriggerGateway {
    const fetchImpl: FetchLike = async (url, init) => {
      const path = new URL(url).pathname;
      const res = await request(server)
        .post(path)
        .set('authorization', init.headers['authorization'])
        .set('content-type', 'application/json')
        .send(JSON.parse(init.body) as Record<string, unknown>);
      return {
        ok: res.status < 400,
        status: res.status,
        json: async () => res.body as unknown,
      };
    };
    return new HttpTriggerGateway('http://localhost', token, fetchImpl);
  }

  /** A SignalsReader backed by the REAL product SignalsService (RAW results). */
  function serviceReader(): SignalsReader {
    return {
      invoke: (source, operation, params) =>
        signalsService.invoke(source, operation, params, tenantCtx),
    };
  }

  it('T031: golden expectations all pass against the incident + RAW signals (SC-009, FR-018)', async () => {
    const ctx: EvalContext = {
      signals: serviceReader(),
      refs: cloudfront5xxRefs(),
      windows: run.windows,
      incident: run.incident,
    };

    const report = await runEvals(cloudfront5xxExpectations(), ctx);

    // Deterministic pass/fail is reported; every golden expectation holds.
    const failures = report.results
      .filter((r) => !r.ok)
      .map((r) => `- ${r.description}: ${r.detail ?? '(no detail)'}`)
      .join('\n');
    expect(failures).toBe('');
    expect(report.failed).toBe(0);
    expect(report.passed).toBe(report.results.length);
    expect(report.results.length).toBeGreaterThanOrEqual(7);
  }, 120_000);

  it('T032: a regressed entity makes the eval fail with a clear detail (FR-019)', async () => {
    // Controlled fault: point the expectations at an entity that was never
    // written (as a broken trigger-normalization / adapter would surface — the
    // signals for this distribution do not exist), while the real incident is
    // still for the correct one. The golden expectations must catch it.
    const ctx: EvalContext = {
      signals: serviceReader(),
      refs: cloudfront5xxRefs({ distributionId: 'E-REGRESSION' }),
      windows: run.windows,
      incident: run.incident,
    };

    const report = await runEvals(cloudfront5xxExpectations(), ctx);

    expect(report.failed).toBeGreaterThan(0);
    // Every failure carries a clear, non-empty detail (never a silent failure).
    for (const result of report.results.filter((r) => !r.ok)) {
      expect(typeof result.detail).toBe('string');
      expect((result.detail ?? '').length).toBeGreaterThan(0);
    }
    // The entity-mismatch and the missing fault-window 5xx signal are both caught.
    const entity = report.results.find((r) => r.description.includes('correct entity'));
    expect(entity?.ok).toBe(false);
    expect(entity?.detail).toContain('E-REGRESSION');
    const fault5xx = report.results.find((r) => r.description.includes('5xx error rate'));
    expect(fault5xx?.ok).toBe(false);
    expect(fault5xx?.detail).toContain('datapoints');
  }, 120_000);

  it('T032: a regressed adapter that drops datapoints fails the eval with a clear detail (FR-019)', async () => {
    // Controlled fault: wrap the real reader to simulate an adapter/signal-model
    // regression that stops returning metric datapoints. The correct entity is
    // used, so only the signal-shape regression is under test.
    const real = serviceReader();
    const brokenAdapter: SignalsReader = {
      async invoke(source, operation, params) {
        const res = await real.invoke(source, operation, params);
        if (operation === 'getMetricStatistics') {
          return { ...res, raw: { Datapoints: [] } };
        }
        return res;
      },
    };
    const ctx: EvalContext = {
      signals: brokenAdapter,
      refs: cloudfront5xxRefs(),
      windows: run.windows,
      incident: run.incident,
    };

    const report = await runEvals(cloudfront5xxExpectations(), ctx);

    expect(report.failed).toBeGreaterThan(0);
    const fault5xx = report.results.find((r) => r.description.includes('5xx error rate'));
    expect(fault5xx?.ok).toBe(false);
    expect(fault5xx?.detail).toContain('no 5xx datapoints');
  }, 120_000);
});
