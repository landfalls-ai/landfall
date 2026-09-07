// sandbox-routes.spec.ts — pluggable-core T059/T061: the worker's publish/render
// routes over real HTTP against the real AppModule. A real module is compiled and
// signed with the engine (as core-api does), shipped base64 to `/sandbox/publish`,
// then rendered through `/sandbox/render`. No network beyond the loopback server:
// the render is sent WITHOUT a capability token, so the capability-token proxy
// fails closed locally (partial-data) instead of calling anything.
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import {
  buildModule,
  encodePublication,
  EphemeralKeyProvider,
  ModuleRegistry,
  TemplateCodeGenerator,
  type ExecutionResult,
  type RenderRequest,
  type WidgetExecutorPublishBody,
} from '@landfall/dashboard-engine';

const TOKEN = 'test-worker-token';
const TENANT = '11111111-1111-1111-1111-111111111111';

async function publication(): Promise<WidgetExecutorPublishBody> {
  const keys = new EphemeralKeyProvider();
  const registry = new ModuleRegistry(keys);
  const name = `w-${Math.random().toString(16).slice(2, 10)}`;
  const code = await new TemplateCodeGenerator({ transform: 'passthrough' }).generate({ type: 'chart', name, question: '' });
  const manifest = await buildModule(
    { code, scope: { tenantId: TENANT, sources: ['cloudwatch'], operations: ['getMetricData'], resources: ['cloudfront/5xxErrorRate'] } },
    keys,
    registry,
  );
  const artifact = registry.getArtifact(manifest.moduleId);
  if (!artifact) throw new Error('no artifact');
  return encodePublication({ manifest, artifact });
}

function renderBody(moduleId: string): RenderRequest {
  return { ctx: { tenantId: TENANT, actorId: 'viewer' }, moduleId, config: { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 }, widgetType: 'chart' };
}

describe('sandbox-worker — POST /sandbox/publish and /sandbox/render', () => {
  let app: NestExpressApplication;
  const previousToken = process.env.SANDBOX_WORKER_TOKEN;

  beforeAll(async () => {
    process.env.SANDBOX_WORKER_TOKEN = TOKEN;
    // Import after the env is set: AppConfigModule validates process.env at forRoot().
    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.useBodyParser('json', { limit: '4mb' });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    if (previousToken === undefined) delete process.env.SANDBOX_WORKER_TOKEN;
    else process.env.SANDBOX_WORKER_TOKEN = previousToken;
  });

  it('GET /sandbox/info stays unguarded', async () => {
    const res = await request(app.getHttpServer()).get('/sandbox/info');
    expect(res.status).toBe(200);
    expect(res.body.engine).toBe('@landfall/dashboard-engine');
  });

  it('publish and render refuse a missing or wrong bearer (403)', async () => {
    const body = await publication();
    expect((await request(app.getHttpServer()).post('/sandbox/publish').send(body)).status).toBe(403);
    expect((await request(app.getHttpServer()).post('/sandbox/publish').set('authorization', 'Bearer nope').send(body)).status).toBe(403);
    expect((await request(app.getHttpServer()).post('/sandbox/render').send(renderBody('mod_x'))).status).toBe(403);
  });

  it('publish returns the moduleId, then render returns an ExecutionResult for it', async () => {
    const body = await publication();
    const pub = await request(app.getHttpServer()).post('/sandbox/publish').set('authorization', `Bearer ${TOKEN}`).send(body);
    expect(pub.status).toBe(200);
    expect(pub.body).toEqual({ moduleId: body.manifest.moduleId });

    const res = await request(app.getHttpServer())
      .post('/sandbox/render')
      .set('authorization', `Bearer ${TOKEN}`)
      .send(renderBody(body.manifest.moduleId));
    expect(res.status).toBe(200);
    const result = res.body as ExecutionResult;
    expect(result.provenance.moduleId).toBe(body.manifest.moduleId);
    expect(result.provenance.hash).toBe(body.manifest.hash);
    // No capability token was sent, so the worker's only data path fails closed
    // locally: an honest partial-data error, not a fabricated series and not a call out.
    expect(result.outcome).toBe('error');
    expect(result.error?.kind).toBe('partial-data');
    expect(result.error?.message).toMatch(/no capability token/);
  });

  it('publish rejects a tampered artifact (422)', async () => {
    const body = await publication();
    const bytes = Buffer.from(body.artifact, 'base64');
    bytes[bytes.length - 1] ^= 0xff;
    const res = await request(app.getHttpServer())
      .post('/sandbox/publish')
      .set('authorization', `Bearer ${TOKEN}`)
      .send({ ...body, artifact: bytes.toString('base64') });
    expect(res.status).toBe(422);
    expect(res.body.error).toBe('rejected');
  });

  it('render of a module never published here is 404 not-found', async () => {
    const res = await request(app.getHttpServer())
      .post('/sandbox/render')
      .set('authorization', `Bearer ${TOKEN}`)
      .send(renderBody('mod_000000000000'));
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'not-found', moduleId: 'mod_000000000000' });
  });
});
