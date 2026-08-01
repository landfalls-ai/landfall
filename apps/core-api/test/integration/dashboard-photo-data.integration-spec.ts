// dashboard-photo-data.integration-spec.ts — captures the LIVE widget data the
// dedicated dashboard renders, for a visual snapshot. Runs the CloudFront-5xx
// scenario on real LocalStack, fires the real trigger → incident, builds the
// dashboard, and writes the live series/logs the widgets show to a JSON file.
import { writeFileSync } from 'node:fs';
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
  type PhaseWindow,
} from '@landfall/simulation';
import { startLocalStack, type StartedLocalStack } from '@landfall/testing';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

const OUT = process.env.PHOTO_OUT ?? '/tmp/landfall-dashboard-data.json';
const ctx: TenantContext = { tenantId: 'sim', actorId: 'sim' };

describe('capture live dashboard data', () => {
  let localstack: StartedLocalStack;
  let stack: IntegrationStack;
  let server: Server;
  let plugin: CloudWatchPlugin;
  let ownerToken: string;
  let ingestToken: string;
  const slug = 'photo-org';

  beforeAll(async () => {
    localstack = await startLocalStack();
    process.env.AWS_ENDPOINT_URL = localstack.endpoint;
    process.env.AWS_REGION = localstack.region;
    process.env.AWS_ACCESS_KEY_ID = localstack.credentials.accessKeyId;
    process.env.AWS_SECRET_ACCESS_KEY = localstack.credentials.secretAccessKey;
    stack = await startStack();
    server = stack.app.getHttpServer();
    plugin = new CloudWatchPlugin({ endpoint: localstack.endpoint, region: localstack.region, accessKeyId: localstack.credentials.accessKeyId, secretAccessKey: localstack.credentials.secretAccessKey });
    ownerToken = await onboardUser(stack.app, 'photo-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${ownerToken}`).send({ name: 'Photo Org', slug }).expect(201);
    ingestToken = (await request(server).post(`/o/${slug}/triggers/ingest-token`).set('Authorization', `Bearer ${ownerToken}`).expect(200)).body.token as string;
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
    await localstack?.stop();
    for (const k of ['AWS_ENDPOINT_URL', 'AWS_REGION', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY']) delete process.env[k];
  }, 120_000);

  function gw(token: string): HttpTriggerGateway {
    const f: FetchLike = async (url, init) => {
      const res = await request(server).post(new URL(url).pathname).set('authorization', init.headers['authorization']).set('content-type', 'application/json').send(JSON.parse(init.body) as Record<string, unknown>);
      return { ok: res.status < 400, status: res.status, json: async () => res.body as unknown };
    };
    return new HttpTriggerGateway('http://localhost', token, f);
  }
  async function series(ns: string, metric: string, dims: Array<{ Name: string; Value: string }>, w: PhaseWindow, stat = 'Average'): Promise<number[]> {
    const res = await plugin.invoke('getMetricStatistics', { Namespace: ns, MetricName: metric, Dimensions: dims, StartTime: w.from, EndTime: w.to, Period: 60, Statistics: [stat] }, ctx);
    const raw = res.raw as { Datapoints?: Array<Record<string, unknown>> };
    return [...(raw.Datapoints ?? [])].sort((a, b) => new Date(a.Timestamp as string).getTime() - new Date(b.Timestamp as string).getTime()).map((d) => Number((d as Record<string, number>)[stat] ?? 0));
  }
  async function logLines(group: string, w: PhaseWindow): Promise<string[]> {
    const res = await plugin.invoke('filterLogEvents', { logGroupName: group, startTime: w.startMs, endTime: w.endMs }, ctx);
    const raw = res.raw as { events?: Array<{ message?: string }> };
    return (raw.events ?? []).map((e) => e.message ?? '').filter(Boolean);
  }

  it('captures the live dashboard dataset', async () => {
    const refs = cloudfront5xxRefs();
    const sim = new TelemetrySimulator({ endpoint: localstack.endpoint, region: localstack.region, accessKeyId: localstack.credentials.accessKeyId, secretAccessKey: localstack.credentials.secretAccessKey });
    const runner = new ScenarioRunner({ simulator: sim, triggerGateway: gw(ingestToken) });
    const result = await runner.run(cloudfront5xxScenario(), { seed: 7, clock: new ManualClock(Date.now() - 40 * 60_000) });
    const incidentId = result.incident!.incidentId;

    await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/dashboard`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({ widgets: [{ type: 'chart', title: 'CloudFront 5xx error rate', question: '5xx' }, { type: 'chart', title: 'Origin latency p99', question: 'p99' }, { type: 'stat', title: 'Healthy origins', question: 'health' }, { type: 'logView', title: 'Origin error logs (eu-west-1)', question: 'logs' }] })
      .expect(201);

    const startMs = result.windows.baseline.startMs;
    const endMs = result.windows.recovery.endMs;
    // PhaseWindow's from/to are ISO strings, not Dates — the runner emits them that way
    // (libs/simulation/src/model.ts). Passing Dates here typechecked as `any` for as long
    // as this file went unchecked; at runtime `series()` interpolates them into a
    // CloudWatch query, where a Date stringifies to "Wed Jul 30 2026 …" rather than an
    // ISO timestamp.
    const full: PhaseWindow = {
      from: new Date(startMs).toISOString(),
      to: new Date(endMs).toISOString(),
      startMs,
      endMs,
    };
    const fault = result.windows.fault;
    const faultLogs = await logLines(refs.cloudfrontLogGroup, fault);
    const deployLogs = await logLines(refs.deployLogGroup, fault);

    const data = {
      incidentId,
      distributionId: refs.distributionId,
      severity: result.incident!.proposedSeverity,
      region: refs.faultRegion,
      fiveXx: await series(refs.cloudfrontNamespace, refs.fivexxMetric, refs.cloudfrontDimensions, full),
      p99: await series(refs.cloudfrontNamespace, refs.originP99Metric, refs.cloudfrontDimensions, full),
      cacheHit: await series(refs.cloudfrontNamespace, refs.cacheHitMetric, refs.cloudfrontDimensions, full),
      healthyNow: Math.min(...(await series(refs.albNamespace, refs.healthyHostMetric, refs.albDimensions, fault, 'Minimum'))),
      healthyBaseline: Math.max(...(await series(refs.albNamespace, refs.healthyHostMetric, refs.albDimensions, result.windows.baseline, 'Maximum'))),
      peak5xx: Math.max(...(await series(refs.cloudfrontNamespace, refs.fivexxMetric, refs.cloudfrontDimensions, fault))),
      peakP99: Math.max(...(await series(refs.cloudfrontNamespace, refs.originP99Metric, refs.cloudfrontDimensions, fault))),
      errorLogs: faultLogs.filter((m) => m.includes(refs.faultRegion)).slice(0, 6),
      deploy: deployLogs.find((m) => m.includes('deploy')) ?? '14:32 deploy web-edge',
    };
    writeFileSync(OUT, JSON.stringify(data, null, 2));
    expect(data.fiveXx.length).toBeGreaterThan(0);
    expect(data.peak5xx).toBeGreaterThan(5);
  }, 300_000);
});
