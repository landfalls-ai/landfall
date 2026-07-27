// dashboard-live-demo.integration-spec.ts — the full Landfall vision, end to end
// (features 002 + 003). Boots real LocalStack + core-api, drives the canonical
// CloudFront-5xx scenario so the REAL trigger gateway opens an incident (war
// room), then:
//   1. builds a DEDICATED dashboard for that incident via the real HTTP API
//      (materialized as a dashboard.version.created event on the incident timeline)
//   2. RENDERS the 5xx widget from the LIVE seeded CloudWatch event — a signed
//      WASM widget module runs in the sandbox host behind the credential wall and
//      its transform shapes the live fault-window 5xx series into chart data.
//
// This is the loop from PRODUCT_PLAN: trigger → war room → agent-built dynamic
// dashboard driven by live telemetry. Prints the rendered dashboard.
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
import {
  buildModule,
  EphemeralKeyProvider,
  honestModule,
  ModuleRegistry,
  PanelHost,
  shapeWidgetData,
  validateWidgetData,
  type CallerContext,
  type DataProxy,
  type Invocation,
  type RawData,
  type Scope,
} from '@landfall/dashboard-engine';
import { startLocalStack, type StartedLocalStack } from '@landfall/testing';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

/**
 * The trusted "vocabulary translator": maps a widget's scoped resource id to a
 * real CloudWatch GetMetricStatistics call for THIS incident's distribution +
 * window. In production this lives in the credential-proxy/host; here it wraps the
 * read-only CloudWatch plugin so the sandboxed module gets live raw data (never
 * credentials, never the network).
 */
class LiveCloudWatchProxy implements DataProxy {
  constructor(
    private readonly plugin: CloudWatchPlugin,
    private readonly refs: CloudFront5xxRefs,
    private readonly window: PhaseWindow,
  ) {}

  async fetch(ctx: CallerContext, invocation: Invocation): Promise<RawData> {
    const tctx: TenantContext = { tenantId: ctx.tenantId, actorId: ctx.actorId };
    if (invocation.params.resource === 'cloudfront/5xxErrorRate') {
      const res = await this.plugin.invoke(
        'getMetricStatistics',
        {
          Namespace: this.refs.cloudfrontNamespace,
          MetricName: this.refs.fivexxMetric,
          Dimensions: this.refs.cloudfrontDimensions,
          StartTime: this.window.from,
          EndTime: this.window.to,
          Period: 60,
          Statistics: ['Average'],
        },
        tctx,
      );
      return res as RawData;
    }
    return { source: invocation.source, operation: invocation.operation, params: invocation.params, fetchedAt: new Date().toISOString(), raw: {}, partial: true, error: 'unmapped resource' };
  }
}

describe('Landfall end-to-end: trigger → war room → dedicated live dashboard', () => {
  let localstack: StartedLocalStack;
  let stack: IntegrationStack;
  let server: Server;
  let plugin: CloudWatchPlugin;
  let ownerToken: string;
  let ingestToken: string;
  let orgId: string;
  const slug = 'live-demo-org';

  beforeAll(async () => {
    localstack = await startLocalStack();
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

    ownerToken = await onboardUser(stack.app, stack.mailhogApiUrl, 'live-demo-owner@example.com');
    const org = await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${ownerToken}`).send({ name: 'Live Demo Org', slug }).expect(201);
    orgId = org.body.id as string;
    const issue = await request(server).post(`/o/${slug}/triggers/ingest-token`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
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

  function supertestGateway(token: string): HttpTriggerGateway {
    const fetchImpl: FetchLike = async (url, init) => {
      const path = new URL(url).pathname;
      const res = await request(server).post(path).set('authorization', init.headers['authorization']).set('content-type', 'application/json').send(JSON.parse(init.body) as Record<string, unknown>);
      return { ok: res.status < 400, status: res.status, json: async () => res.body as unknown };
    };
    return new HttpTriggerGateway('http://localhost', token, fetchImpl);
  }

  it('opens an incident from the trigger, builds its dedicated dashboard, and renders it from the live 5xx event', async () => {
    const auth = { Authorization: `Bearer ${ownerToken}` };
    const refs = cloudfront5xxRefs();

    // --- 1. Simulate the incident: seed telemetry + fire the REAL trigger. ---
    const simulator = new TelemetrySimulator({ endpoint: localstack.endpoint, region: localstack.region, accessKeyId: localstack.credentials.accessKeyId, secretAccessKey: localstack.credentials.secretAccessKey });
    const runner = new ScenarioRunner({ simulator, triggerGateway: supertestGateway(ingestToken) });
    const clock = new ManualClock(Date.now() - 40 * 60_000);
    const result = await runner.run(cloudfront5xxScenario(), { seed: 7, clock });

    expect(result.incident).toBeDefined();
    const incidentId = result.incident!.incidentId;
    expect(result.incident!.entity).toEqual({ kind: 'cloudfront_distribution', id: refs.distributionId });

    // the war room's first timeline event is the trigger
    const tl0 = await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth).expect(200);
    expect(tl0.body[0].type).toBe('incident.triggered');

    // --- 2. Build the DEDICATED dashboard for this incident (real HTTP API). ---
    const built = await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/dashboard`)
      .set(auth)
      .send({ widgets: [{ type: 'chart', title: 'CloudFront 5xx error rate', question: '5xx error rate for the affected distribution' }] })
      .expect(201);
    expect(built.body.version).toBe(1);
    expect(built.body.widgets[0].moduleId).toMatch(/^mod_/);

    // it materialized as a version event on the incident timeline
    const tl1 = await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth).expect(200);
    expect((tl1.body as Array<{ type: string }>).some((e) => e.type === 'dashboard.version.created')).toBe(true);

    // --- 3. RENDER the 5xx widget from the LIVE seeded CloudWatch event. ---
    // A signed WASM widget module runs in the sandbox host behind the credential
    // wall; its transform shapes the live fault-window 5xx series into chart data.
    const keys = new EphemeralKeyProvider();
    const registry = new ModuleRegistry(keys);
    const scope: Scope = { tenantId: orgId, sources: ['cloudwatch'], operations: ['getMetricData'], resources: ['cloudfront/5xxErrorRate'] };
    const manifest = await buildModule({ code: honestModule('cf-5xx-live'), scope }, keys, registry);
    const host = new PanelHost({
      registry,
      proxy: new LiveCloudWatchProxy(plugin, refs, result.windows.fault),
      audit: { record() {} },
      tenants: [orgId],
    });
    const rendered = await host.render({
      ctx: { tenantId: orgId, actorId: 'diagnosis-agent' },
      moduleId: manifest.moduleId,
      incidentId,
      config: { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 },
    });

    expect(rendered.outcome).toBe('ok');
    const series = rendered.data!.series;
    expect(series.length).toBeGreaterThan(0);
    // the live fault window shows the 5xx spike (≈6% per §13)
    const peak = Math.max(...series);
    expect(peak).toBeGreaterThan(5);
    expect(peak).toBeLessThan(8);
    // provenance: the data came through the read-only CloudWatch plugin
    expect(rendered.provenance.pluginCalls[0]).toMatchObject({ source: 'cloudwatch', operation: 'getMetricStatistics' });

    // shape into the chart contract the typed renderer consumes
    const chart = shapeWidgetData('chart', series);
    expect(validateWidgetData('chart', chart).ok).toBe(true);

    // --- Print the dedicated, live dashboard. ---
    const points = (chart.series as Array<{ points: Array<{ v: number }> }>)[0].points;
    const spark = points.map((p) => '▁▂▃▄▅▆▇█'[Math.min(7, Math.round((p.v / peak) * 7))]).join('');
    // eslint-disable-next-line no-console
    console.log(
      `\n════════ DEDICATED WAR-ROOM DASHBOARD · incident ${incidentId.slice(0, 8)} ════════\n` +
        `distribution ${refs.distributionId} · built by the agent from the live trigger\n\n` +
        `  [chart] CloudFront 5xx error rate (live)\n` +
        `    ${spark}\n` +
        `    peak ${peak.toFixed(2)}%  ·  ${series.length} live datapoints  ·  source: cloudwatch/getMetricStatistics\n` +
        `\n════════════════════════════════════════════════════════════════════\n`,
    );
  }, 300_000);
});
