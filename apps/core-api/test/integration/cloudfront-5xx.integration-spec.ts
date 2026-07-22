// CloudFront 5xx simulation harness (feature 002, US3 — T025/T026) integration.
//
// Boots real LocalStack (via `startLocalStack()`) + the real core-api app, then
// drives the canonical `cloudfront-5xx` scenario end-to-end with the @landfall/
// simulation runner:
//   T025 — baseline telemetry is normal; the fault phase fires the REAL trigger
//     gateway (POST /triggers) → an incident is created (`incident.triggered`);
//     reading the fault window back through the read-only @landfall/signals
//     CloudWatch plugin reproduces §13 (5xx ≈6%, origin p99 ≈4× baseline,
//     HealthyHostCount=2, eu-west-1 error lines, the 14:32 deploy line); recovery
//     returns to baseline. No production AWS (SC-006/007).
//   T026 — running the scenario twice with the same seed + clock yields identical
//     observable telemetry at equivalent points (SC-008).
//
// The simulator (write clients) is the dev/CI test double; the product signals
// plugins stay strictly read-only. Native ELBv2/CloudTrail are Pro-gated on
// community LocalStack, so target health is a HealthyHostCount metric and the
// deploy is a deploy log line + a DeploymentCount annotation (see the scenario).

import request from 'supertest';
import type { Server } from 'node:http';
import { CloudWatchPlugin, type TenantContext } from '@landfall/signals';
import {
  ScenarioRunner,
  HttpTriggerGateway,
  TelemetrySimulator,
  ManualClock,
  cloudfront5xxScenario,
  cloudfront5xxRefs,
  type FetchLike,
  type CloudFront5xxRefs,
  type PhaseWindow,
} from '@landfall/simulation';
import { startLocalStack, type StartedLocalStack } from '@landfall/testing';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

interface Datapoint {
  Timestamp?: Date;
  Average?: number;
  Maximum?: number;
  Minimum?: number;
  Unit?: string;
}
interface LogEvent {
  message?: string;
}
interface TimelineEvent {
  seq: number;
  type: string;
}

const ctx: TenantContext = { tenantId: 'sim', actorId: 'sim' };

describe('cloudfront-5xx simulation harness (feature 002 US3)', () => {
  let localstack: StartedLocalStack;
  let stack: IntegrationStack;
  let server: Server;
  let plugin: CloudWatchPlugin;
  let ownerToken: string;
  let ingestToken: string;
  let orgId: string;
  const slug = 'sim-org';

  /** GetMetricStatistics → sorted-by-time datapoints for a metric series. */
  async function stats(
    namespace: string,
    metricName: string,
    dimensions: Array<{ Name: string; Value: string }>,
    window: PhaseWindow,
  ): Promise<Datapoint[]> {
    const res = await plugin.invoke(
      'getMetricStatistics',
      {
        Namespace: namespace,
        MetricName: metricName,
        Dimensions: dimensions,
        StartTime: window.from,
        EndTime: window.to,
        Period: 60,
        Statistics: ['Average', 'Maximum', 'Minimum'],
      },
      ctx,
    );
    expect(res.partial).toBeFalsy();
    const raw = res.raw as { Datapoints?: Datapoint[] };
    return [...(raw.Datapoints ?? [])].sort(
      (a, b) => (a.Timestamp?.getTime() ?? 0) - (b.Timestamp?.getTime() ?? 0),
    );
  }

  /** FilterLogEvents → raw events for a log group over a window. */
  async function logs(logGroupName: string, window: PhaseWindow): Promise<LogEvent[]> {
    const res = await plugin.invoke(
      'filterLogEvents',
      {
        logGroupName,
        startTime: window.startMs,
        endTime: window.endMs,
      },
      ctx,
    );
    expect(res.partial).toBeFalsy();
    const raw = res.raw as { events?: LogEvent[] };
    return raw.events ?? [];
  }

  beforeAll(async () => {
    localstack = await startLocalStack();

    // Point the app's AWS config at LocalStack (mirrors the signals spec); make
    // sure not to leak these into other suites (cleaned in afterAll).
    process.env.AWS_ENDPOINT_URL = localstack.endpoint;
    process.env.AWS_REGION = localstack.region;
    process.env.AWS_ACCESS_KEY_ID = localstack.credentials.accessKeyId;
    process.env.AWS_SECRET_ACCESS_KEY = localstack.credentials.secretAccessKey;

    stack = await startStack();
    server = stack.app.getHttpServer();

    plugin = new CloudWatchPlugin({
      endpoint: localstack.endpoint,
      region: localstack.region,
      accessKeyId: localstack.credentials.accessKeyId,
      secretAccessKey: localstack.credentials.secretAccessKey,
    });

    ownerToken = await onboardUser(stack.app, stack.mailhogApiUrl, 'sim-owner@example.com');
    const org = await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Sim Org', slug })
      .expect(201);
    orgId = org.body.id as string;

    const issue = await request(server)
      .post(`/o/${slug}/triggers/ingest-token`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    ingestToken = issue.body.token as string;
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

  it('T025: drives baseline → fault → recovery, fires the real trigger, reproduces §13', async () => {
    const refs: CloudFront5xxRefs = cloudfront5xxRefs();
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
    const result = await runner.run(cloudfront5xxScenario(), { seed: 7, clock });

    // --- The fault phase fired the REAL trigger → an incident exists. ---
    expect(result.incident).toBeDefined();
    const incident = result.incident!;
    expect(incident.incidentId).toBeDefined();
    expect(incident.tenantId).toBe(orgId);
    expect(incident.entity).toEqual({
      kind: 'cloudfront_distribution',
      id: refs.distributionId,
    });
    expect(incident.proposedSeverity).toBe('sev2');

    const timeline = await request(server)
      .get(`/o/${slug}/incidents/${incident.incidentId}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const events = timeline.body as TimelineEvent[];
    expect(events[0].type).toBe('incident.triggered');
    expect(events[0].seq).toBe(0);

    // --- Baseline: 5xx ≈ 0.2%, origin p99 ≈ 40ms, ALB 6/6 healthy. ---
    const base5xx = await stats(
      refs.cloudfrontNamespace,
      refs.fivexxMetric,
      refs.cloudfrontDimensions,
      result.windows.baseline,
    );
    expect(base5xx.length).toBeGreaterThan(0);
    expect(Math.max(...base5xx.map((d) => d.Average ?? 0))).toBeLessThan(1);
    const baseHealth = await stats(
      refs.albNamespace,
      refs.healthyHostMetric,
      refs.albDimensions,
      result.windows.baseline,
    );
    expect(Math.max(...baseHealth.map((d) => d.Maximum ?? 0))).toBe(6);

    // --- Fault: 5xx ≈ 6%, origin p99 ≈ 4× baseline, HealthyHostCount = 2. ---
    const fault5xx = await stats(
      refs.cloudfrontNamespace,
      refs.fivexxMetric,
      refs.cloudfrontDimensions,
      result.windows.fault,
    );
    const maxFault5xx = Math.max(...fault5xx.map((d) => d.Average ?? 0));
    expect(maxFault5xx).toBeGreaterThan(5);
    expect(maxFault5xx).toBeLessThan(8);

    const faultP99 = await stats(
      refs.cloudfrontNamespace,
      refs.originP99Metric,
      refs.cloudfrontDimensions,
      result.windows.fault,
    );
    // ~160ms vs ~40ms baseline → comfortably > 4× the baseline floor.
    expect(Math.max(...faultP99.map((d) => d.Average ?? 0))).toBeGreaterThan(120);

    const faultHealth = await stats(
      refs.albNamespace,
      refs.healthyHostMetric,
      refs.albDimensions,
      result.windows.fault,
    );
    expect(faultHealth.length).toBeGreaterThan(0);
    expect(Math.max(...faultHealth.map((d) => d.Maximum ?? 0))).toBe(2);
    expect(Math.min(...faultHealth.map((d) => d.Minimum ?? 0))).toBe(2);

    // --- Fault logs: error lines concentrated in the fault region (eu-west-1). ---
    const faultLogs = await logs(refs.cloudfrontLogGroup, result.windows.fault);
    const euWest = faultLogs.filter((e) => e.message?.includes(refs.faultRegion));
    const elsewhere = faultLogs.filter((e) => !e.message?.includes(refs.faultRegion));
    expect(euWest.length).toBeGreaterThanOrEqual(6);
    expect(euWest.length).toBeGreaterThan(elsewhere.length);

    // --- The seeded "14:32 deploy" change line is present. ---
    const deployLogs = await logs(refs.deployLogGroup, result.windows.fault);
    expect(deployLogs.some((e) => e.message?.includes('14:32 deploy'))).toBe(true);

    // --- Recovery: series + health return to baseline. ---
    const rec5xx = await stats(
      refs.cloudfrontNamespace,
      refs.fivexxMetric,
      refs.cloudfrontDimensions,
      result.windows.recovery,
    );
    expect(Math.max(...rec5xx.map((d) => d.Average ?? 0))).toBeLessThan(1);
    const recHealth = await stats(
      refs.albNamespace,
      refs.healthyHostMetric,
      refs.albDimensions,
      result.windows.recovery,
    );
    expect(Math.max(...recHealth.map((d) => d.Maximum ?? 0))).toBe(6);
  }, 300_000);

  it('T026: same seed + clock → identical observable telemetry (SC-008)', async () => {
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

    // Same seed + same fixed clock, but distinct distribution ids so the two runs
    // write to isolated series in one LocalStack (no collision, comparable back).
    const seed = 42;
    const base = Date.parse('2026-07-21T14:22:00.000Z');

    const refsA = cloudfront5xxRefs({ distributionId: 'E-DET-A' });
    const refsB = cloudfront5xxRefs({ distributionId: 'E-DET-B' });

    const runA = await runner.run(cloudfront5xxScenario({ distributionId: 'E-DET-A' }), {
      seed,
      clock: new ManualClock(base),
    });
    const runB = await runner.run(cloudfront5xxScenario({ distributionId: 'E-DET-B' }), {
      seed,
      clock: new ManualClock(base),
    });

    // Observable telemetry at equivalent points must match value-for-value.
    for (const metric of ['fivexxMetric', 'cacheHitMetric', 'originP99Metric'] as const) {
      const a = await stats(
        refsA.cloudfrontNamespace,
        refsA[metric],
        refsA.cloudfrontDimensions,
        runA.windows.fault,
      );
      const b = await stats(
        refsB.cloudfrontNamespace,
        refsB[metric],
        refsB.cloudfrontDimensions,
        runB.windows.fault,
      );
      const va = a.map((d) => d.Average);
      const vb = b.map((d) => d.Average);
      expect(va.length).toBeGreaterThan(0);
      expect(va).toEqual(vb);
    }

    // The deterministic trigger resolves identically on both runs.
    expect(runA.incident?.proposedSeverity).toBe(runB.incident?.proposedSeverity);
    expect(runA.incident?.entity.kind).toBe(runB.incident?.entity.kind);
  }, 300_000);
});
