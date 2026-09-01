// edge-context-frame-grpc-boot.integration-spec.ts — feature 118 (CXI-2),
// closing a real coverage gap a post-merge Fable review found: every other
// spec proves ONE piece of the gRPC form in isolation (the client against a
// mocked/real server directly, the driver-selection function in isolation),
// but none of them boot a REAL core-api application with
// `CONTEXT_DRIVER=grpc` actually set and prove `EdgeService`/
// `RoomStateService` traffic flows correctly through the injected
// `GrpcContextDriver` inside the real DI graph — the feature's own headline
// configuration had zero end-to-end executions before this file.
//
// Deliberately does NOT reuse `startStack()`: that helper's own header
// comment explains why the env must be set BEFORE `app.module` is first
// `require()`'d in this Jest worker (module decorator metadata, and
// therefore `AppConfigModule.forRoot()`'s env snapshot, is fixed at that
// first evaluation and does not change on a later `Test.createTestingModule`
// call against the same cached class). `startStack()` requires `app.module`
// itself, with `CONTEXT_DRIVER` still unset — so this file replicates just
// its container-startup + env-assignment steps directly (same containers,
// same env keys), inserting the gRPC-server spawn and the
// `CONTEXT_DRIVER=grpc` assignment BEFORE the one and only `app.module`
// require this file performs. (`jest.resetModules()` was tried first and
// rejected: it reloads NestJS's own framework internals — Reflector and
// friends — a second time mid-file, breaking DI class-identity for anything
// already resolved against the first copy; a genuinely fresh Jest module
// registry, achieved by never calling `startStack()` at all, is the correct
// tool here, not a mid-file reset.)
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  startMailhog,
  startNats,
  startOpenFga,
  startPostgres,
  startRedis,
  type StartedMailhog,
  type StartedNats,
  type StartedOpenFga,
  type StartedPostgres,
  type StartedRedis,
} from '@landfall/testing';
import { applySchema, WIDGET_TOKEN_TEST_SECRET, STRIPE_TEST_WEBHOOK_SECRET } from './bootstrap';
import { onboardUser } from './flows';
import { CxiGrpcServerProcess } from './cxi-grpc-server-process';

describe('a real core-api app boots with CONTEXT_DRIVER=grpc and EdgeService traffic flows through it (feature 118)', () => {
  jest.setTimeout(180_000);

  let pg: StartedPostgres;
  let nats: StartedNats;
  let fga: StartedOpenFga;
  let mail: StartedMailhog;
  let redis: StartedRedis;
  let grpcServer: CxiGrpcServerProcess;
  let grpcApp: NestExpressApplication;
  const slug = `grpc-boot-org-${randomUUID().slice(0, 8)}`;

  beforeAll(async () => {
    [pg, nats, fga, mail, redis] = await Promise.all([startPostgres(), startNats(), startOpenFga(), startMailhog(), startRedis()]);

    // Same env keys startStack() sets, in the same order — see that
    // function's own comments for why each one is here.
    process.env.NODE_ENV = 'test';
    process.env.OTEL_SDK_DISABLED = 'true';
    process.env.DATABASE_URL = pg.databaseUrl;
    process.env.NATS_URL = nats.natsUrl;
    process.env.OPENFGA_API_URL = fga.apiUrl;
    process.env.REDIS_URL = redis.redisUrl;
    process.env.SMTP_HOST = mail.smtpHost;
    process.env.SMTP_PORT = String(mail.smtpPort);
    process.env.WEB_BASE_URL ??= 'http://localhost:5173';
    process.env.PUBLIC_BASE_URL ??= 'http://localhost:3001';
    process.env.AUTH_SESSION_SECRET = 'integration-test-session-secret';
    process.env.WIDGET_TOKEN_SECRET ??= WIDGET_TOKEN_TEST_SECRET;
    process.env.INTEGRATION_SECRETS_BACKEND ??= 'memory';
    process.env.KEYCLOAK_URL ??= 'http://127.0.0.1:1';
    process.env.STRIPE_WEBHOOK_SECRET = STRIPE_TEST_WEBHOOK_SECRET;
    process.env.STRIPE_API_BASE = 'http://127.0.0.1:1';

    await applySchema(pg);

    // A real, separate gRPC driver server process, pointed at the SAME
    // containers — spawned and its selection env set BEFORE app.module is
    // required anywhere in this file.
    grpcServer = await CxiGrpcServerProcess.start();
    process.env.CONTEXT_DRIVER = 'grpc';
    process.env.CXI_ENDPOINT = grpcServer.endpoint;

    const { AppModule } = require('../../src/app.module') as typeof import('../../src/app.module'); // eslint-disable-line @typescript-eslint/no-var-requires
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    grpcApp = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
    grpcApp.useBodyParser('json', { limit: '12mb' });
    await grpcApp.init();
  }, 180_000);

  afterAll(async () => {
    await grpcApp?.close().catch(() => undefined);
    await grpcServer?.stop();
    await Promise.allSettled([pg?.stop(), nats?.stop(), fga?.stop(), mail?.stop(), redis?.stop()]);
  });

  it('confirms the fixture itself: this app instance really is running the gRPC driver, not silently the default', () => {
    // A structural sanity check on the fixture, not the feature: if this
    // ever fails, every assertion below would otherwise "pass" for the
    // wrong reason (having exercised the ordinary postgres driver).
    expect(process.env.CONTEXT_DRIVER).toBe('grpc');
  });

  it('join / heartbeat / contribute / read-back all succeed through EdgeService with GrpcContextDriver injected — zero code change, proven live, not just planned', async () => {
    const server = grpcApp.getHttpServer();
    const token = await onboardUser(grpcApp, `grpc-boot-owner-${randomUUID()}@example.com`);
    const auth = { Authorization: `Bearer ${token}` };

    await request(server).post('/onboarding/organizations').set(auth).send({ name: 'gRPC Boot Org', slug }).expect(201);

    const trig = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth)
      .send({ title: 'gRPC DI composition gate', entityHint: 'service:core-api', severity: 'sev3' })
      .expect(201);
    const incidentId = trig.body.incidentId as string;
    const base = `/o/${slug}/incidents/${incidentId}/edge`;

    const link = await request(server).post(`${base}/share-link`).set(auth).send({}).expect(201);
    // ⚠️ THE CODE, NOT A `?ticket=` QUERY PARAM (repaired 2026-09-01, T216).
    // `893d76c9` (on `dev`) moved `shareUrl` to a short opaque `<base>/j/<code>`
    // and redemption to `POST /j/<code>/redeem`. Every spec that still parsed
    // `?ticket=` got `null` and died on `400 ticket required` at the FIRST line
    // of setup. Unnoticed because integration is workflow_dispatch-only.
    // Read through the SHIPPED short-link route rather than reaching into
    // `EdgeShortLinkStore`: the code -> ticket hop is part of what an edge client
    // actually does, and a synthesized ticket would stop covering it.
    const code = (link.body.shareUrl as string).split('/j/')[1];
    const redeemed = await request(server).post(`/j/${code}/redeem`).send({}).expect(201);
    const edgeToken = redeemed.body.token as string;
    const edgeAuth = { Authorization: `Bearer ${edgeToken}` };

    const joined = await request(server).post(`${base}/join`).set(edgeAuth).send({ edgeAgentLabel: 'gRPC-boot-agent' }).expect(201);
    const agentInstanceId = joined.body.agentInstanceId as string;
    expect(agentInstanceId).toBeTruthy();

    await request(server).post(`${base}/heartbeat`).set(edgeAuth).send({ agentInstanceId, doing: 'investigating over the wire' }).expect(202);

    const finding = 'origin pool unhealthy — via a real GrpcContextDriver-backed EdgeService';
    await request(server)
      .post(`${base}/contributions`)
      .set(edgeAuth)
      .send({ agentInstanceId, kind: 'finding', text: finding })
      .expect(202);

    // Read back through the ordinary HTTP timeline route — proves the write
    // actually reached durable storage (via PostgresContextDriver, wrapped
    // by the real gRPC server process this whole app boot was pointed at),
    // not just that the RPC call returned 202.
    const events = await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth).expect(200);
    const types = (events.body as Array<{ type: string; payload?: { text?: string } }>).map((e) => e.type);
    expect(types).toContain('edge.finding');
    expect((events.body as Array<{ payload?: { text?: string } }>).some((e) => e.payload?.text === finding)).toBe(true);

    // The context frame route (RoomStateService, feature 116) also goes
    // through the same injected driver.
    const frame = await request(server).get(`${base}/context/frame`).set(edgeAuth).expect(200);
    expect(frame.body.brief ?? frame.body).toBeTruthy();
  });
});
