// widget-executor-parity.integration-spec.ts — pluggable-core T061
// (contracts/phase-1-ports.md, research.md R13): the same compiled module and the
// same RenderRequest give an IDENTICAL `ExecutionResult` on WIDGET_EXECUTOR=inprocess
// and WIDGET_EXECUTOR=sandbox-worker.
//
// No containers. The module is compiled + signed the way `DashboardsEngine` does
// it (TemplateCodeGenerator → buildModule into core-api's registry). Side (a) is
// the in-process executor `resolve-widget-executor.ts` builds over that registry,
// with a fixture data proxy. Side (b) is `SandboxWorkerWidgetExecutor` pointed at
// the REAL sandbox-worker AppModule, started in this process on an ephemeral
// port, whose only data path (`CapabilityTokenDataProxy`) is pointed at a tiny
// loopback `widget-data` fixture answering with the same RawData envelope the
// in-process fixture proxy returns. The capability token the executor forwards
// is asserted at that fixture, so the worker's credential wall is exercised for
// real: no token, no data.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  buildModule,
  EphemeralKeyProvider,
  ModuleRegistry,
  TemplateCodeGenerator,
  WidgetExecutorNotFoundError,
  WidgetExecutorRejectedError,
  type CallerContext,
  type DataProxy,
  type ExecutionResult,
  type Invocation,
  type ModuleManifest,
  type RawData,
  type RenderRequest,
  type WidgetExecutor,
} from '@landfall/dashboard-engine';
import { resolveWidgetExecutor } from '../../src/dashboards/resolve-widget-executor';

const WORKER_TOKEN = 'parity-worker-token';
const CAPABILITY_TOKEN = 'v1.parity-capability-token.sig';
const TENANT = '11111111-1111-1111-1111-111111111111';
const FETCHED_AT = '1970-01-01T00:00:00.000Z';
const RAW = { series: [3, 1, 4, 1, 5] };

/** The in-process side's data: the same envelope the loopback fixture serves. */
const fixtureProxy: DataProxy = {
  fetch: (_ctx: CallerContext, inv: Invocation): Promise<RawData> =>
    Promise.resolve({ source: inv.source, operation: inv.operation, params: inv.params, fetchedAt: FETCHED_AT, raw: RAW }),
};

/** A loopback `widget-data` endpoint: refuses without the capability token, else
 * echoes the invocation back as the fixture envelope. */
function startWidgetDataFixture(seen: string[]): Promise<{ server: Server; url: string }> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      seen.push(String(req.headers.authorization ?? ''));
      if (req.headers.authorization !== `Bearer ${CAPABILITY_TOKEN}`) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid-token' }));
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { source: string; operation: string; params: unknown };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ source: body.source, operation: body.operation, params: body.params, fetchedAt: FETCHED_AT, raw: RAW }));
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/widget-data` })),
  );
}

function renderRequest(moduleId: string): RenderRequest {
  return {
    ctx: { tenantId: TENANT, actorId: 'viewer-1' },
    moduleId,
    incidentId: 'inc-parity',
    widgetId: 'w-parity',
    config: { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 },
    widgetType: 'chart',
    window: { fromMs: 0, toMs: 60_000 },
  };
}

/** Timing is the one field that legitimately differs between two executions. */
function stripTiming(result: ExecutionResult): Omit<ExecutionResult, 'resourceUsage'> {
  const { resourceUsage: _timing, ...rest } = JSON.parse(JSON.stringify(result)) as ExecutionResult;
  void _timing;
  return rest;
}

describe('WidgetExecutor parity: inprocess and sandbox-worker (pluggable-core T061)', () => {
  const savedEnv = { ...process.env };
  const seenAuth: string[] = [];
  let fixture: { server: Server; url: string };
  let worker: NestExpressApplication;
  let workerUrl: string;

  // core-api's side: the registry codegen compiles + signs into.
  const keys = new EphemeralKeyProvider();
  const registry = new ModuleRegistry(keys);
  let manifest: ModuleManifest;
  let inprocess: WidgetExecutor;
  let sandbox: WidgetExecutor;

  beforeAll(async () => {
    fixture = await startWidgetDataFixture(seenAuth);

    // The worker validates process.env at AppConfigModule.forRoot(), which runs
    // when app.module is evaluated: set the env, THEN import.
    process.env.SANDBOX_WORKER_TOKEN = WORKER_TOKEN;
    process.env.WIDGET_DATA_ENDPOINT = fixture.url;
    const { AppModule } = await import('../../../sandbox-worker/src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    worker = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    worker.useBodyParser('json', { limit: '4mb' });
    await worker.init();
    await worker.listen(0, '127.0.0.1');
    workerUrl = `http://127.0.0.1:${(worker.getHttpServer().address() as AddressInfo).port}`;

    const code = await new TemplateCodeGenerator({ transform: 'passthrough' }).generate({ type: 'chart', name: 'parity-5xx', question: '' });
    manifest = await buildModule(
      { code, scope: { tenantId: TENANT, sources: ['cloudwatch'], operations: ['getMetricData'], resources: ['cloudfront/5xxErrorRate'] } },
      keys,
      registry,
    );

    const deps = { registry, keys, proxy: fixtureProxy };
    inprocess = resolveWidgetExecutor({ widgetExecutor: { executor: 'inprocess', workerUrl: '', workerToken: '' }, nodeEnv: 'test' }, deps);
    sandbox = resolveWidgetExecutor(
      { widgetExecutor: { executor: 'sandbox-worker', workerUrl, workerToken: WORKER_TOKEN }, nodeEnv: 'test' },
      deps,
    );
  }, 120_000);

  afterAll(async () => {
    await worker?.close();
    await new Promise<void>((r) => fixture?.server.close(() => r()));
    process.env = savedEnv;
  });

  it('both executors report healthy and their declared isolation', async () => {
    expect(await inprocess.health()).toEqual({ ok: true });
    expect(await sandbox.health()).toEqual({ ok: true });
    expect(inprocess.capabilities()).toEqual({ isolation: 'in-process', wallMs: 2000 });
    expect(sandbox.capabilities()).toEqual({ isolation: 'worker', wallMs: 2000 });
  });

  it('the same publication is accepted by both under the same moduleId', async () => {
    const artifact = registry.getArtifact(manifest.moduleId);
    expect(artifact).toBeDefined();
    expect(await inprocess.publish({ manifest, artifact: artifact! })).toEqual({ moduleId: manifest.moduleId });
    expect(await sandbox.publish({ manifest, artifact: artifact! })).toEqual({ moduleId: manifest.moduleId });
  });

  it('the same RenderRequest gives an identical ExecutionResult on both, modulo timing', async () => {
    const request = renderRequest(manifest.moduleId);
    const a = await inprocess.render(request);
    const b = await sandbox.render(request, { capabilityToken: CAPABILITY_TOKEN });

    expect(a.outcome).toBe('ok');
    expect(a.data?.series).toEqual(RAW.series);
    expect(a.provenance).toEqual({
      moduleId: manifest.moduleId,
      hash: manifest.hash,
      pluginCalls: [{ source: 'cloudwatch', operation: 'getMetricData', fetchedAt: FETCHED_AT }],
    });
    expect(stripTiming(b)).toEqual(stripTiming(a));
    expect(typeof b.resourceUsage.wallMs).toBe('number');
    // The worker really went through its credential wall with the token core-api forwarded.
    expect(seenAuth).toContain(`Bearer ${CAPABILITY_TOKEN}`);
  });

  it('without a capability token the worker fails closed (partial-data) where in-process, holding the proxy itself, does not', async () => {
    const request = renderRequest(manifest.moduleId);
    const b = await sandbox.render(request);
    expect(b.outcome).toBe('error');
    expect(b.error?.kind).toBe('partial-data');
    expect(b.error?.message).toMatch(/no capability token/);
    expect((await inprocess.render(request)).outcome).toBe('ok');
  });

  it('an unpublished moduleId is the port\'s NotFound on both', async () => {
    const request = renderRequest('mod_000000000000');
    await expect(inprocess.render(request)).rejects.toBeInstanceOf(WidgetExecutorNotFoundError);
    await expect(sandbox.render(request)).rejects.toBeInstanceOf(WidgetExecutorNotFoundError);
  });

  it('a tampered artifact is the port\'s Rejected on both', async () => {
    const bytes = new Uint8Array(registry.getArtifact(manifest.moduleId)!);
    bytes[bytes.length - 1] ^= 0xff;
    const tampered = { manifest: { ...manifest, moduleId: 'mod_tampered0000' }, artifact: bytes };
    await expect(inprocess.publish(tampered)).rejects.toBeInstanceOf(WidgetExecutorRejectedError);
    await expect(sandbox.publish(tampered)).rejects.toBeInstanceOf(WidgetExecutorRejectedError);
  });
});
