// Read-only, credential-proxied telemetry (feature 002, US2 — RAW-data plugins)
// integration.
//
// Brings up real LocalStack (via the `startLocalStack()` Testcontainers fixture)
// and a tiny in-process Datadog stub, SEEDS them with AWS SDK *write* clients and
// canned HTTP responses (harness-only — the product plugins stay read-only),
// then asserts the product CloudWatch/Datadog plugins + the registry return the
// provider's RAW native response verbatim in the `RawResult` envelope (NO
// cross-provider normalization). Also asserts graceful degradation (SC-003,
// FR-010): a source pointed at a dead endpoint yields `partial:true` + `error`
// while another source still returns. Finally drives the plugin HTTP endpoints
// through the booted app end-to-end.
//
// Seeding (harness): PutMetricData (a 5xx series) + a log group with
// PutLogEvents (origin 5xx lines). Datadog: a local HTTP stub answering the v1
// metrics-query + logs-search endpoints.

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import request from 'supertest';
import {
  CloudWatchClient,
  PutMetricDataCommand,
} from '@aws-sdk/client-cloudwatch';
import {
  CloudWatchLogsClient,
  CreateLogGroupCommand,
  CreateLogStreamCommand,
  PutLogEventsCommand,
} from '@aws-sdk/client-cloudwatch-logs';
import { startLocalStack, type StartedLocalStack } from '@landfall/testing';
import {
  CloudWatchPlugin,
  DatadogPlugin,
  CoralogixPlugin,
  createPluginRegistry,
  type AwsPluginConfig,
  type TenantContext,
} from '@landfall/signals';
import type { ConfigStore } from '@landfall/integrations';
import { CONFIG_STORE } from '../../src/integrations/config-store.token';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

const DISTRIBUTION_ID = 'E123ABC';
const METRIC_NAME = '5xxErrorRate';
const NAMESPACE = 'AWS/CloudFront';
const LOG_GROUP = `/landfall/cloudfront_distribution/${DISTRIBUTION_ID}`;

const ctx: TenantContext = { tenantId: 'tenant-1', actorId: 'user-1' };

/** Start a minimal Datadog API stub answering the v1 metrics + logs reads. */
function startDatadogStub(): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        if (req.url?.startsWith('/api/v1/query')) {
          res.end(
            JSON.stringify({
              status: 'ok',
              series: [
                {
                  metric: 'aws.cloudfront.5xx_error_rate',
                  unit: [{ family: 'percentage', name: 'percent' }, null],
                  pointlist: [
                    [Date.now() - 120_000, 6.1],
                    [Date.now() - 60_000, 6.4],
                  ],
                  scope: `distribution:${DISTRIBUTION_ID}`,
                },
              ],
            }),
          );
        } else if (req.url?.startsWith('/api/v1/logs-queries')) {
          res.end(
            JSON.stringify({
              logs: [
                {
                  id: 'dd-1',
                  content: {
                    timestamp: new Date().toISOString(),
                    message: 'datadog: origin 502 bad gateway',
                    service: 'web-edge',
                    tags: ['env:prod'],
                    attributes: { status: 'error' },
                  },
                },
              ],
              status: 'done',
            }),
          );
        } else {
          res.statusCode = 404;
          res.end('{}');
        }
      });
    });
    server.listen(0, () => {
      const port = (server.address() as AddressInfo).port;
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

/** Start a minimal Coralogix DataPrime query-endpoint stub (story #277).
 * Responds 401 for the sentinel `Bearer unauthorized-key` (mirroring
 * `coralogix-adapter.ts`'s own 401/403 handling), 200 with a canned DataPrime
 * result otherwise — same shape for both `discover` and `query`, since both
 * dispatch through the one endpoint. */
function startCoralogixStub(): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        if (req.headers.authorization === 'Bearer unauthorized-key') {
          res.statusCode = 401;
          res.end('{"message":"Unauthorized"}');
          return;
        }
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            result: [
              { application: 'web-edge', subsystem: 'origin', count: 42 },
              { application: 'web-edge', subsystem: 'api', count: 7 },
            ],
          }),
        );
      });
    });
    server.listen(0, () => {
      const port = (server.address() as AddressInfo).port;
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

describe('signals: read-only credential-proxied RAW plugins (feature 002 US2)', () => {
  let localstack: StartedLocalStack;
  let datadog: { url: string; close: () => Promise<void> };
  let coralogix: { url: string; close: () => Promise<void> };
  let awsConfig: AwsPluginConfig;
  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  const slug = 'signals-org';
  let incidentId: string;

  // Query window straddling the seeded data.
  const now = Date.now();
  const window = {
    from: new Date(now - 15 * 60_000).toISOString(),
    to: new Date(now + 5 * 60_000).toISOString(),
  };

  beforeAll(async () => {
    localstack = await startLocalStack();
    datadog = await startDatadogStub();
    coralogix = await startCoralogixStub();
    awsConfig = {
      endpoint: localstack.endpoint,
      region: localstack.region,
      accessKeyId: localstack.credentials.accessKeyId,
      secretAccessKey: localstack.credentials.secretAccessKey,
    };

    // --- Seed CloudWatch metrics (harness write client) ---
    const cw = new CloudWatchClient({
      endpoint: awsConfig.endpoint,
      region: awsConfig.region,
      credentials: {
        accessKeyId: awsConfig.accessKeyId,
        secretAccessKey: awsConfig.secretAccessKey,
      },
    });
    const metricData = [6.1, 6.4, 5.9, 6.2, 6.0].map((value, i) => ({
      MetricName: METRIC_NAME,
      Timestamp: new Date(now - (5 - i) * 60_000),
      Value: value,
      Unit: 'Percent' as const,
      Dimensions: [{ Name: 'DistributionId', Value: DISTRIBUTION_ID }],
    }));
    await cw.send(
      new PutMetricDataCommand({ Namespace: NAMESPACE, MetricData: metricData }),
    );

    // --- Seed CloudWatch Logs (application logs) ---
    const logs = new CloudWatchLogsClient({
      endpoint: awsConfig.endpoint,
      region: awsConfig.region,
      credentials: {
        accessKeyId: awsConfig.accessKeyId,
        secretAccessKey: awsConfig.secretAccessKey,
      },
    });
    await logs.send(new CreateLogGroupCommand({ logGroupName: LOG_GROUP }));
    await logs.send(
      new CreateLogStreamCommand({
        logGroupName: LOG_GROUP,
        logStreamName: 'origin',
      }),
    );
    await logs.send(
      new PutLogEventsCommand({
        logGroupName: LOG_GROUP,
        logStreamName: 'origin',
        logEvents: [
          { timestamp: now - 180_000, message: 'origin 502 bad gateway' },
          { timestamp: now - 120_000, message: 'origin 200 ok' },
          { timestamp: now - 60_000, message: 'origin 502 bad gateway' },
        ],
      }),
    );

    // --- Boot the app ---
    //
    // Feature 046: AWS_* stays set only because LocalStack ALSO backs the
    // platform's own secret manager (041's AwsSecretsManagerBackend, reached via
    // AWS_ENDPOINT_URL). It is no longer a telemetry credential source — the
    // organization's own connections are configured below, and are what the read
    // path resolves. `DATADOG_API_BASE` is gone entirely (FR-028).
    process.env.AWS_ENDPOINT_URL = awsConfig.endpoint;
    process.env.AWS_REGION = awsConfig.region;
    process.env.AWS_ACCESS_KEY_ID = awsConfig.accessKeyId;
    process.env.AWS_SECRET_ACCESS_KEY = awsConfig.secretAccessKey;

    stack = await startStack();
    server = stack.app.getHttpServer();

    ownerToken = await onboardUser(stack.app, 'signals-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Signals Org', slug })
      .expect(201);

    // Feature 046 (FR-001/FR-033): this ORGANIZATION's own telemetry connections.
    // Written straight through the ConfigStore rather than the wizard endpoint so
    // the fixture does not depend on a real STS being reachable for FR-027's
    // verify-before-save. Secret values still go to the SecretsBackend, never a
    // column — the store is the same one production uses.
    const org = await stack.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
    const configStore = stack.app.get<ConfigStore>(CONFIG_STORE);
    await configStore.save(org!.id, {
      integrationId: 'aws',
      connectionId: 'default',
      label: 'LocalStack',
      configured: true,
      nonSecrets: {
        authMode: 'keys',
        region: awsConfig.region,
        endpoint: awsConfig.endpoint,
        accessKeyId: awsConfig.accessKeyId,
      },
      secretKeys: ['secretAccessKey'],
      secrets: { secretAccessKey: awsConfig.secretAccessKey },
      configuredAt: new Date().toISOString(),
    });
    await configStore.save(org!.id, {
      integrationId: 'datadog',
      connectionId: 'default',
      label: 'Datadog stub',
      configured: true,
      nonSecrets: { apiBase: datadog.url },
      secretKeys: ['apiKey', 'appKey'],
      secrets: { apiKey: 'k', appKey: 'a' },
      configuredAt: new Date().toISOString(),
    });

    // A trigger creates an incident whose resolved entity is the distribution.
    const issue = await request(server)
      .post(`/o/${slug}/triggers/ingest-token`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const ingestToken = issue.body.token as string;
    const trigger = await request(server)
      .post('/triggers')
      .set('Authorization', `Bearer ${ingestToken}`)
      .send({
        AlarmName: 'cloudfront-5xx-high',
        NewStateValue: 'ALARM',
        NewStateReason: 'Threshold Crossed: 5xxErrorRate > 5%',
        Trigger: {
          Namespace: 'AWS/CloudFront',
          MetricName: METRIC_NAME,
          Dimensions: [{ name: 'DistributionId', value: DISTRIBUTION_ID }],
        },
      })
      .expect(201);
    incidentId = trigger.body.incidentId as string;
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
    await datadog?.close();
    await coralogix?.close();
    await localstack?.stop();
    // Do not leak the LocalStack/stub endpoints into other suites' app boots.
    delete process.env.AWS_ENDPOINT_URL;
    delete process.env.DATADOG_API_BASE;
  }, 120_000);

  describe('CloudWatch plugin (LocalStack) — RAW passthrough', () => {
    let plugin: CloudWatchPlugin;
    beforeAll(() => {
      // specs/334-aws-endpoint-guard: constructed directly (not through the
      // factory/`TenantCredentialResolver`), so the dev/CI carve-out for
      // LocalStack's plain-http endpoint must be set explicitly here.
      plugin = new CloudWatchPlugin({ ...awsConfig, allowInsecureEndpoint: true });
    });

    it('advertises only read operations', () => {
      const ops = plugin.operations().map((o) => o.operation);
      expect(ops).toContain('getMetricStatistics');
      expect(ops).toContain('filterLogEvents');
      // No mutation verb in any advertised op.
      for (const op of ops) {
        expect(op).not.toMatch(/put|post|write|update|delete|create/i);
      }
    });

    it('getMetricStatistics returns the RAW SDK response (raw.Datapoints)', async () => {
      const params = {
        Namespace: NAMESPACE,
        MetricName: METRIC_NAME,
        StartTime: window.from,
        EndTime: window.to,
        Period: 60,
        Statistics: ['Average'],
        Dimensions: [{ Name: 'DistributionId', Value: DISTRIBUTION_ID }],
      };
      const result = await plugin.invoke('getMetricStatistics', params, ctx);

      // Envelope provenance.
      expect(result.source).toBe('cloudwatch');
      expect(result.operation).toBe('getMetricStatistics');
      expect(result.params).toEqual(params);
      expect(typeof result.fetchedAt).toBe('string');
      expect(result.partial).toBeFalsy();

      // RAW provider shape — the SDK's `Datapoints`, NOT a normalized series.
      const raw = result.raw as {
        Datapoints?: Array<{ Average?: number; Unit?: string }>;
      };
      expect(Array.isArray(raw.Datapoints)).toBe(true);
      expect(raw.Datapoints!.length).toBeGreaterThan(0);
      const values = raw.Datapoints!.map((d) => d.Average ?? 0);
      expect(Math.max(...values)).toBeGreaterThan(5);
      expect(raw.Datapoints![0].Unit).toBe('Percent');
    });

    it('filterLogEvents returns the RAW SDK response (raw.events)', async () => {
      const params = {
        logGroupName: LOG_GROUP,
        startTime: Date.parse(window.from),
        endTime: Date.parse(window.to),
      };
      const result = await plugin.invoke('filterLogEvents', params, ctx);

      expect(result.source).toBe('cloudwatch');
      expect(result.operation).toBe('filterLogEvents');
      expect(result.partial).toBeFalsy();

      // RAW provider shape — the SDK's `events`, NOT normalized `LogEntry`.
      const raw = result.raw as {
        events?: Array<{ message?: string; logStreamName?: string }>;
      };
      expect(Array.isArray(raw.events)).toBe(true);
      expect(raw.events!.length).toBe(3);
      const errorLines = raw.events!.filter((e) => e.message?.includes('502'));
      expect(errorLines.length).toBe(2);
      expect(raw.events![0].logStreamName).toBe('origin');
    });
  });

  describe('Datadog plugin (mock endpoint) — RAW passthrough', () => {
    let plugin: DatadogPlugin;
    beforeAll(() => {
      plugin = new DatadogPlugin({
        apiBase: datadog.url,
        apiKey: 'dev-key',
        appKey: 'dev-app-key',
      });
    });

    it('queryMetrics returns the RAW Datadog payload (raw.series)', async () => {
      const params = {
        from: Math.floor(Date.parse(window.from) / 1000),
        to: Math.floor(Date.parse(window.to) / 1000),
        query: 'avg:aws.cloudfront.5xx_error_rate{*}',
      };
      const result = await plugin.invoke('queryMetrics', params, ctx);

      expect(result.source).toBe('datadog');
      expect(result.operation).toBe('queryMetrics');
      expect(result.partial).toBeFalsy();

      // RAW Datadog shape — `series` + `pointlist`, verbatim.
      const raw = result.raw as {
        series?: Array<{ metric?: string; pointlist?: number[][] }>;
      };
      expect(Array.isArray(raw.series)).toBe(true);
      expect(raw.series!.length).toBe(1);
      expect(raw.series![0].metric).toBe('aws.cloudfront.5xx_error_rate');
      expect(raw.series![0].pointlist!.length).toBe(2);
    });

    it('listLogs returns the RAW Datadog payload (raw.logs)', async () => {
      const params = {
        query: 'status:error',
        from: window.from,
        to: window.to,
      };
      const result = await plugin.invoke('listLogs', params, ctx);

      expect(result.source).toBe('datadog');
      expect(result.operation).toBe('listLogs');
      expect(result.partial).toBeFalsy();

      // RAW Datadog shape — `logs[].content`, verbatim.
      const raw = result.raw as {
        logs?: Array<{ content?: { message?: string; service?: string } }>;
      };
      expect(Array.isArray(raw.logs)).toBe(true);
      expect(raw.logs!.length).toBe(1);
      expect(raw.logs![0].content?.message).toContain('502');
      expect(raw.logs![0].content?.service).toBe('web-edge');
    });
  });

  describe('Coralogix plugin (mock endpoint) — RAW passthrough (story #277)', () => {
    let plugin: CoralogixPlugin;
    beforeAll(() => {
      plugin = new CoralogixPlugin({ apiBase: coralogix.url, apiKey: 'dev-key' });
    });

    it('discover returns the RAW DataPrime result, unmodified', async () => {
      const result = await plugin.invoke('discover', { lookbackMinutes: 30 }, ctx);

      expect(result.source).toBe('coralogix');
      expect(result.operation).toBe('discover');
      expect(result.partial).toBeFalsy();

      const raw = result.raw as { result?: Array<{ application?: string; subsystem?: string }> };
      expect(Array.isArray(raw.result)).toBe(true);
      expect(raw.result!.length).toBe(2);
      expect(raw.result![0].application).toBe('web-edge');
    });

    it('query passes the caller\'s DataPrime string through and returns the RAW result', async () => {
      const params = { query: 'source logs | filter $l.applicationname == "web-edge"' };
      const result = await plugin.invoke('query', params, ctx);

      expect(result.source).toBe('coralogix');
      expect(result.operation).toBe('query');
      expect(result.params).toEqual(params);
      expect(result.partial).toBeFalsy();

      const raw = result.raw as { result?: unknown[] };
      expect(Array.isArray(raw.result)).toBe(true);
    });

    it('a 401-rejected key degrades to partial + error, never an empty healthy result', async () => {
      const rejected = new CoralogixPlugin({ apiBase: coralogix.url, apiKey: 'unauthorized-key' });
      // Direct plugin.invoke() throws (contracts.md's documented shape); the
      // registry-level test below asserts the CATCH into `partial: true`.
      await expect(rejected.invoke('query', { query: 'source logs' }, ctx)).rejects.toThrow('401');
    });

    it('an unreachable host degrades gracefully (partial + error) via the registry', async () => {
      const registry = createPluginRegistry({
        coralogix: { apiBase: 'http://127.0.0.1:1', apiKey: 'dev-key' },
      });
      const result = await registry.invoke('coralogix', 'query', { query: 'source logs' }, ctx);
      expect(result.partial).toBe(true);
      expect(typeof result.error).toBe('string');
      expect(result.error!.length).toBeGreaterThan(0);
    });

    it('a 401-rejected key degrades gracefully (partial + error) via the registry', async () => {
      const registry = createPluginRegistry({
        coralogix: { apiBase: coralogix.url, apiKey: 'unauthorized-key' },
      });
      const result = await registry.invoke('coralogix', 'query', { query: 'source logs' }, ctx);
      expect(result.partial).toBe(true);
      expect(result.error).toContain('401');
    });

    it('a dead coralogix source does not block a healthy source in the same registry', async () => {
      // specs/334-aws-endpoint-guard: `createPluginRegistry` called directly
      // (not through `TenantCredentialResolver`, which wires this itself from
      // `AppConfigService.nodeEnv`) needs the SAME dev/CI carve-out passed
      // explicitly — `awsConfig.endpoint` is LocalStack's plain-http endpoint.
      const registry = createPluginRegistry(
        {
          aws: awsConfig,
          coralogix: { apiBase: 'http://127.0.0.1:1', apiKey: 'dev-key' },
        },
        undefined,
        { remoteInsecureAllowed: true },
      );
      const dead = await registry.invoke('coralogix', 'query', { query: 'source logs' }, ctx);
      expect(dead.partial).toBe(true);

      const live = await registry.invoke(
        'cloudwatch',
        'getMetricStatistics',
        {
          Namespace: NAMESPACE,
          MetricName: METRIC_NAME,
          StartTime: window.from,
          EndTime: window.to,
          Period: 60,
          Statistics: ['Average'],
          Dimensions: [{ Name: 'DistributionId', Value: DISTRIBUTION_ID }],
        },
        ctx,
      );
      expect(live.partial).toBeFalsy();
      const raw = live.raw as { Datapoints?: unknown[] };
      expect((raw.Datapoints ?? []).length).toBeGreaterThan(0);
    });
  });

  describe('registry list + graceful degradation (FR-010)', () => {
    it('lists both connected plugins with their operations', () => {
      const registry = createPluginRegistry(
        { aws: awsConfig, datadog: { apiBase: datadog.url, apiKey: 'k', appKey: 'a' } },
        undefined,
        { remoteInsecureAllowed: true },
      );
      const listed = registry.list();
      const sources = listed.map((p) => p.source).sort();
      // 627-aws-security-signals (senior design review M2): `aws:` now constructs FOUR
      // plugins (cloudwatch/guardduty/securityhub/wafv2 all share proxyKey 'aws'), not one —
      // this assertion previously assumed exactly one AWS-backed source per `aws:` config.
      expect(sources).toEqual(['cloudwatch', 'datadog', 'guardduty', 'securityhub', 'wafv2']);
      const cw = listed.find((p) => p.source === 'cloudwatch')!;
      expect(cw.operations.length).toBeGreaterThan(0);
    });

    it('an organization with only coralogix configured gets coralogix and nothing else (FR-001/FR-002)', () => {
      const registry = createPluginRegistry({
        coralogix: { apiBase: coralogix.url, apiKey: 'k' },
      });
      const sources = registry.list().map((p) => p.source);
      expect(sources).toEqual(['coralogix']);
    });

    it('a dead source degrades (partial + error) while another still returns', async () => {
      const registry = createPluginRegistry(
        {
          aws: awsConfig,
          // Datadog pointed at a dead endpoint (connection refused).
          datadog: { apiBase: 'http://127.0.0.1:1', apiKey: 'k', appKey: 'a' },
        },
        undefined,
        { remoteInsecureAllowed: true },
      );

      const dead = await registry.invoke(
        'datadog',
        'queryMetrics',
        { from: 1, to: 2, query: 'avg:x{*}' },
        ctx,
      );
      expect(dead.partial).toBe(true);
      expect(typeof dead.error).toBe('string');
      expect(dead.error!.length).toBeGreaterThan(0);

      // The other source is unaffected and returns its RAW payload.
      const live = await registry.invoke(
        'cloudwatch',
        'getMetricStatistics',
        {
          Namespace: NAMESPACE,
          MetricName: METRIC_NAME,
          StartTime: window.from,
          EndTime: window.to,
          Period: 60,
          Statistics: ['Average'],
          Dimensions: [{ Name: 'DistributionId', Value: DISTRIBUTION_ID }],
        },
        ctx,
      );
      expect(live.partial).toBeFalsy();
      const raw = live.raw as { Datapoints?: unknown[] };
      expect((raw.Datapoints ?? []).length).toBeGreaterThan(0);
    });

    it('an unknown source degrades gracefully (partial + error), no throw', async () => {
      const registry = createPluginRegistry(
        { aws: awsConfig, datadog: { apiBase: datadog.url, apiKey: 'k', appKey: 'a' } },
        undefined,
        { remoteInsecureAllowed: true },
      );
      const result = await registry.invoke('pagerduty', 'anything', {}, ctx);
      expect(result.partial).toBe(true);
      expect(result.error).toContain('No plugin connected');
    });

    it('an unknown operation degrades gracefully (partial + error), no throw', async () => {
      const registry = createPluginRegistry(
        { aws: awsConfig, datadog: { apiBase: datadog.url, apiKey: 'k', appKey: 'a' } },
        undefined,
        { remoteInsecureAllowed: true },
      );
      const result = await registry.invoke('cloudwatch', 'deleteEverything', {}, ctx);
      expect(result.partial).toBe(true);
      expect(result.error).toContain('Unknown cloudwatch operation');
    });
  });

  describe('plugin endpoints (end-to-end via the app)', () => {
    it('GET /o/:slug/plugins lists the connected plugins + operations', async () => {
      const res = await request(server)
        .get(`/o/${slug}/plugins`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);

      const sources = (res.body.plugins as Array<{ source: string }>)
        .map((p) => p.source)
        .sort();
      expect(sources).toEqual(['cloudwatch', 'datadog']);
    });

    it('POST .../plugins/cloudwatch/invoke returns the RAW envelope', async () => {
      const res = await request(server)
        .post(`/o/${slug}/incidents/${incidentId}/plugins/cloudwatch/invoke`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          operation: 'getMetricStatistics',
          params: {
            Namespace: NAMESPACE,
            MetricName: METRIC_NAME,
            StartTime: window.from,
            EndTime: window.to,
            Period: 60,
            Statistics: ['Average'],
            Dimensions: [{ Name: 'DistributionId', Value: DISTRIBUTION_ID }],
          },
        })
        .expect(201);

      expect(res.body.source).toBe('cloudwatch');
      expect(res.body.operation).toBe('getMetricStatistics');
      expect(Array.isArray(res.body.raw.Datapoints)).toBe(true);
      expect(res.body.raw.Datapoints.length).toBeGreaterThan(0);
    });

    it('POST .../plugins/datadog/invoke returns the RAW Datadog payload', async () => {
      const res = await request(server)
        .post(`/o/${slug}/incidents/${incidentId}/plugins/datadog/invoke`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          operation: 'listLogs',
          params: { query: 'status:error', from: window.from, to: window.to },
        })
        .expect(201);

      expect(res.body.source).toBe('datadog');
      expect(res.body.raw.logs[0].content.message).toContain('502');
    });

    it('rejects an unauthenticated invoke (401)', async () => {
      await request(server)
        .post(`/o/${slug}/incidents/${incidentId}/plugins/cloudwatch/invoke`)
        .send({ operation: 'getMetricStatistics', params: {} })
        .expect(401);
    });

    it('records an audit entry per invocation', async () => {
      const entries = await stack.prisma.auditLogEntry.findMany({
        where: { action: 'signal.invoke' },
      });
      expect(entries.length).toBeGreaterThanOrEqual(2);
    });
  });
});
