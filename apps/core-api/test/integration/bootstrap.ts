// Shared bootstrap for core-api integration tests.
//
// Brings up ephemeral Postgres + NATS + OpenFGA + MailHog, points the app's
// environment at them, pushes the Prisma schema into the throwaway database,
// then boots the real NestJS application with an in-memory HTTP server for
// supertest. `stop()` tears everything down.

import { execSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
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
import { AUTHORIZER, OpenFgaService, type Authorizer } from '@landfall/auth';
import { PrismaService } from '@landfall/persistence';
import type { RedisIoAdapter } from '../../src/realtime/redis-io.adapter';
import {
  SLACK_WEBHOOK_BODY_LIMIT,
  isSlackInteractivityRequest,
} from '../../src/triggers/slack-body-limit';
import {
  BUZZ_WEBHOOK_BODY_LIMIT,
  isBuzzWebhookFormRequest,
  isBuzzWebhookJsonRequest,
} from '../../src/triggers/buzz-body-limit';

/** Repo root — three levels up from apps/core-api/test/integration. */
const REPO_ROOT = resolve(__dirname, '..', '..', '..', '..');

/** Deterministic Stripe webhook secret used to sign test webhook events (US5). */
export const STRIPE_TEST_WEBHOOK_SECRET = 'whsec_integration_test_secret';

/**
 * Deterministic widget capability-token signing key (feature 046).
 *
 * `WidgetTokenService` refuses to construct on an empty secret — deliberately,
 * because a forgeable capability token is worse than no feature — and
 * `WidgetDataModule` is imported unconditionally by `AppModule`. So an unset
 * `WIDGET_TOKEN_SECRET` is not a widget-data problem: the DI graph never
 * finishes compiling, and EVERY integration spec dies inside `startStack`
 * before its first assertion. Exported so a spec that needs to mint or forge a
 * token can sign with the same key rather than reaching into the container.
 */
export const WIDGET_TOKEN_TEST_SECRET = 'integration-test-widget-token-secret';

/**
 * Blocks until the booted app's authorizer has a usable OpenFGA store +
 * model, or fails loudly.
 *
 * research.md R22: `OpenFgaService.onModuleInit()` makes exactly one attempt
 * at ensuring its store/model and swallows a failure (logs and default-denies
 * forever) rather than crashing boot — right for production, where OpenFGA
 * being briefly unreachable must not take the whole app down. But it means a
 * suite whose OpenFGA container was not yet accepting connections on that
 * first attempt got a `storeId` that would *never* become set: every check
 * for that organization's owner then 403s all-or-nothing for the life of the
 * run, and retrying the check itself cannot recover — there is no tuple a
 * ready store would find, because the tuple write against the not-ready store
 * was itself best-effort and lost. `OpenFgaService.ready()` is the retry
 * `onModuleInit` deliberately doesn't do; calling it here means `startStack`/
 * `startRealtimeStack` simply do not hand back an app until authorization is
 * actually usable, instead of every suite discovering the gap as a mysterious
 * 403 (or, as `room-context.integration-spec.ts` did, working around it with
 * its own create-and-probe retry).
 *
 * Resolved via the `AUTHORIZER` token — the exact object `OrganizationsService`
 * (the owner-tuple writer) and `PoliciesGuard` (the checker) both get from
 * `@Inject(AUTHORIZER)` — rather than `app.get(OpenFgaService)` directly.
 * `AuthModule.forRoot()` is imported a second time by
 * `apps/core-api/src/edge/cxi-grpc-server.module.ts`, and `app.get(Token, {
 * strict: false })` searches the whole container rather than only the root
 * module's resolution path; against this app's real module graph that was
 * observed to non-deterministically return either compiled module's own
 * `OpenFgaService` instance — two independent stores, waited-on and
 * ready-per-instance, but not necessarily the one `AUTHORIZER` itself
 * resolves to for a real request. Going through `AUTHORIZER` sidesteps the
 * ambiguity entirely: whatever instance authorization actually runs through
 * is the one this waits on.
 *
 * `AUTHORIZER` resolves to an `InMemoryAuthorizer` when `AUTHORIZER=memory`
 * (`libs/auth/src/auth.module.ts`, `resolveAuthorizer`) — nothing to wait for
 * there, since it has no async init.
 */
async function awaitAuthorizationReady(app: INestApplication): Promise<void> {
  const authz = app.get<Authorizer>(AUTHORIZER);
  const openfga = authz instanceof OpenFgaService ? authz : null;
  if (!openfga) return;
  try {
    await openfga.ready(20_000);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `startStack(): OpenFGA authorization never became ready — ${message}. Every ` +
        'org/incident permission check would default-deny for the life of this run.',
    );
  }
}

/** A fully booted integration stack: app + containers + a Prisma handle. */
export interface IntegrationStack {
  app: INestApplication;
  prisma: PrismaService;
  mailhogApiUrl: string;
  stop(): Promise<void>;
}

/**
 * Apply the Prisma schema to the freshly-started database. The `citext`
 * extension is created first (the schema uses `@db.Citext`), then `vector`
 * (20260823-grandbo-memory-architecture: `OrgMemoryEntry.embedding` is
 * `Unsupported("vector(1024)")` — without this, `prisma db push` fails on
 * every integration spec, not just org-memory's, since it materialises the
 * whole schema in one pass). `POSTGRES_IMAGE` (`libs/testing/src/
 * containers.ts`) is already `pgvector/pgvector:pg16`, so the extension's
 * binaries are present in the image — it was just never `CREATE EXTENSION`'d
 * for these disposable databases before this feature needed it. Then
 * `prisma db push` materialises every table. Push (not migrate) is used
 * because integration DBs are disposable and we only need the current shape.
 */
export async function applySchema(pg: StartedPostgres): Promise<void> {
  await pg.execSql('CREATE EXTENSION IF NOT EXISTS citext;');
  await pg.execSql('CREATE EXTENSION IF NOT EXISTS vector;');

  execSync(
    'pnpm exec prisma db push --schema prisma/schema.prisma --skip-generate --accept-data-loss',
    {
      cwd: join(REPO_ROOT, 'libs', 'persistence'),
      env: { ...process.env, DATABASE_URL: pg.databaseUrl },
      stdio: 'inherit',
    },
  );
}

/**
 * Reset a database whose schema is ALREADY current, without re-pushing it.
 *
 * `prisma db push` spawns a Node process, loads the Prisma engine, introspects
 * and then emits DDL — several seconds, and it was running once per spec file
 * (53 of them). When `globalSetup` has already pushed the schema, the only
 * thing a spec actually needs is an empty set of tables, which is one round
 * trip.
 *
 * The table list is read from `pg_tables` rather than hard-coded so a new model
 * cannot silently start leaking rows between specs the day it is added.
 * `RESTART IDENTITY` keeps sequence-derived values (e.g. per-org incident
 * numbers, feature 031) starting from the same place each file, and `CASCADE`
 * handles the foreign-key graph without needing a topological order.
 *
 * Row-level-security policies, extensions and sequences all survive truncation,
 * so the database stays byte-identical in shape to one `db push` just produced.
 * Seed data does NOT need restoring here: `PlansSeedService` re-seeds on every
 * app boot, which is per spec file already.
 */
async function resetSchema(prisma: PrismaService): Promise<void> {
  const rows: { tablename: string }[] = await prisma.$queryRaw`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename NOT LIKE '\\_prisma%'
  `;
  if (rows.length === 0) return;
  const list = rows.map((row) => `"public"."${row.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE;`);
}

/**
 * True when `globalSetup` has already created and migrated the shared database.
 *
 * Set by `global-setup.ts`, never by a human. When absent — which is every local
 * run without the CI service containers — `startStack()` falls back to the
 * original per-file `prisma db push`, so behaviour is unchanged off CI. That
 * fallback is also the revert path: unset the variable and the fast path is
 * gone, with no code change.
 */
function sharedSchemaReady(): boolean {
  return process.env.TEST_SHARED_SCHEMA === '1';
}

/**
 * Start the whole integration stack and return handles for the specs. All four
 * containers start in parallel; the schema is pushed before the Nest app boots
 * so `PrismaService.onModuleInit` / `PlansSeedService` succeed.
 */
/**
 * Optional DI overrides applied to the compiled AppModule (feature 040).
 *
 * Additive and defaulted, so every existing caller is unaffected. Used to swap a
 * pure TRANSPORT (e.g. the SNS signing-certificate fetch) for one that does not
 * touch the network — never to disable a check.
 */
export interface StackOverride {
  token: unknown;
  value: unknown;
}

export async function startStack(
  overrides: readonly StackOverride[] = [],
): Promise<IntegrationStack> {
  let pg: StartedPostgres | undefined;
  let nats: StartedNats | undefined;
  let fga: StartedOpenFga | undefined;
  let mail: StartedMailhog | undefined;
  // Redis is a hard dependency of the app, not an optional extra: the SLO
  // burn-rate cache (feature 032) reads and writes it on the request path.
  // Without it, that endpoint 500s instead of serving.
  let redis: StartedRedis | undefined;

  try {
    [pg, nats, fga, mail, redis] = await Promise.all([
      startPostgres(),
      startNats(),
      startOpenFga(),
      startMailhog(),
      startRedis(),
    ]);

    // Point config at the containers BEFORE the Nest app (and its zod-validated
    // AppConfigModule) is constructed.
    process.env.NODE_ENV = 'test';
    // The first-run demo seed (feature 036) is fire-and-forget at org
    // creation. In CI it never runs (no `.env`); on a dev machine whose `.env`
    // enables it, it races the suite's own first incident and prepends a demo
    // incident to every organization — shifting every `{Org} N` number and
    // every incident count a suite asserts (`incident-number`,
    // `incident-metrics-rebuild`, `mcp-connector`). `.env` never overrides a
    // variable already set, so this pins every suite to the CI branch.
    process.env.FIRST_RUN_DEMO_ENABLED = 'false';
    // Same reason: the admission gate is enforcing by default for every
    // organization (migration 0053) and the suites are written against that
    // shipped default; a dev `.env` that turns it off must not reach them.
    process.env.ADMISSION_GATE_ENABLED = 'true';
    // Disable the OpenTelemetry SDK in integration tests: no exporter, no
    // instrumentation overhead, and no spans emitted to a (non-existent)
    // collector. Tracing must never break or slow the app when disabled.
    process.env.OTEL_SDK_DISABLED = 'true';
    process.env.DATABASE_URL = pg.databaseUrl;
    process.env.NATS_URL = nats.natsUrl;
    process.env.OPENFGA_API_URL = fga.apiUrl;
    process.env.REDIS_URL = redis.redisUrl;
    process.env.SMTP_HOST = mail.smtpHost;
    process.env.SMTP_PORT = String(mail.smtpPort);
    // `??=` so a spec that must serve on a REAL socket can pin these before
    // calling startStack(). Feature 042's connector builds every OAuth metadata
    // document and every credential's `resource` claim from PUBLIC_BASE_URL, and
    // AppConfigModule snapshots the environment at import time — an
    // unconditional assignment here made the server advertise a port nothing was
    // listening on, which no in-memory (supertest) spec could ever have noticed.
    process.env.WEB_BASE_URL ??= 'http://localhost:5173';
    process.env.PUBLIC_BASE_URL ??= 'http://localhost:3001';
    process.env.AUTH_SESSION_SECRET = 'integration-test-session-secret';
    // Feature 046's widget capability token. `WIDGET_TOKEN_SECRET` is in the zod
    // schema but defaults to '', and `WidgetTokenService` deliberately THROWS on
    // an empty secret rather than inventing one — a forgeable capability token is
    // worse than no feature. That is right for production, and it also means the
    // app cannot boot without it. Nothing here set it, so every spec calling
    // startStack() died in DI with "WidgetTokenService requires a non-empty
    // signing secret". `fix(deploy): provision WIDGET_TOKEN_SECRET` fixed the
    // deployed environments and missed the test harness.
    //
    // Deliberately DISTINCT from AUTH_SESSION_SECRET above: these are separate
    // credential families (the same separation `assertMcpGatewayConfig` enforces
    // for the connector key), and a fixture that collapsed them would be a bad
    // example for whoever copies it next.
    //
    // `??=` so a spec that must pin a specific key — to assert a token minted
    // under a different one is rejected, say — can set it before calling. The
    // value comes from the exported constant so a spec that needs to mint or
    // forge a token signs with the same key rather than hard-coding a copy.
    process.env.WIDGET_TOKEN_SECRET ??= WIDGET_TOKEN_TEST_SECRET;
    // Feature 041: default the durable ConfigStore's secrets backend to the
    // test-only in-memory adapter, so specs that don't care about secret
    // durability (most of them) don't need a LocalStack `secretsmanager`
    // container. A spec exercising the real AWS-Secrets-Manager path sets this
    // to 'aws' BEFORE calling startStack() (mirrors the artifacts spec's
    // AWS_ENDPOINT_URL override), which takes precedence here.
    process.env.INTEGRATION_SECRETS_BACKEND ??= 'memory';
    // Keycloak brokering is best-effort; point it at a closed port so it fails
    // fast (connection refused) instead of blocking on a real host.
    //
    // `??=`, not `=`, for the same reason PUBLIC_BASE_URL above uses it: feature
    // 043's slice-6 spec serves a REAL local JWKS so it can drive an authentic
    // Keycloak token through the real guard, and it pins this before calling
    // startStack(). An unconditional assignment would silently point the
    // verifier at a closed port and make every such token fail for the wrong
    // reason — which would look exactly like the refusal the spec is asserting.
    process.env.KEYCLOAK_URL ??= 'http://127.0.0.1:1';
    // Billing (US5): a deterministic webhook secret so specs can sign test
    // events; Stripe network calls are best-effort and target a closed port so
    // they fail fast (the local Subscription is the entitlement source of truth).
    process.env.STRIPE_WEBHOOK_SECRET = STRIPE_TEST_WEBHOOK_SECRET;
    process.env.STRIPE_API_BASE = 'http://127.0.0.1:1';

    if (sharedSchemaReady()) {
      // globalSetup already pushed the schema into this database. Empty the
      // tables and move on — seconds per file saved, 53 files.
      // `PrismaService` reads DATABASE_URL, which the block above has already
      // pointed at `pg.databaseUrl`. Using it avoids importing @prisma/client
      // directly (core-api's tsconfig does not resolve it — the generated client
      // reaches this app only via @landfall/persistence).
      const resetClient = new PrismaService();
      try {
        await resetSchema(resetClient);
      } finally {
        await resetClient.$disconnect();
      }
    } else {
      await applySchema(pg);
    }

    // Load AppModule ONLY now: importing it evaluates
    // `AppConfigModule.forRoot()` → `ConfigModule.forRoot()`, which snapshots
    // process.env synchronously. It must therefore run after the env above is
    // set, or the app would fall back to localhost defaults for NATS/OpenFGA.
    const { AppModule } =
      require('../../src/app.module') as typeof import('../../src/app.module');

    let builder = Test.createTestingModule({ imports: [AppModule] });
    for (const override of overrides) {
      builder = builder.overrideProvider(override.token).useValue(override.value);
    }
    const moduleRef = await builder.compile();

    // `rawBody: true` mirrors main.ts so the Stripe webhook route (US5) can read
    // the exact request bytes (`req.rawBody`) for signature verification.
    const app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
    // Mirror main.ts: raise the JSON body limit so a near-5-MiB artifact
    // (feature 025) fits as a base64 body and reaches the server-side policy.
    app.useBodyParser('json', { limit: '12mb' });
    // Mirror main.ts again (Landfall Edge US8): the Slack interactivity route's
    // own FORM parser, registered before `init()` so it binds ahead of the
    // default urlencoded parser Nest installs there. Registered here rather than
    // left to the default because the inbound bridge's signature is computed
    // over the EXACT request bytes, and "which parser claimed this request" is
    // precisely what decides whether those bytes survive — a spec exercising the
    // route under a parser the deployed app does not use would be proving
    // something about the harness.
    app.useBodyParser('urlencoded', {
      limit: SLACK_WEBHOOK_BODY_LIMIT,
      type: isSlackInteractivityRequest,
      extended: false,
    });
    // Mirror main.ts once more (20260905-104436-buzz-acp-integration, US4): the
    // Buzz workflow webhook route's two route-scoped parsers — JSON and form —
    // registered here for the same reason the Slack one is: the spec must run
    // under the parsers the deployed app uses, or it proves something about
    // the harness.
    app.useBodyParser('json', {
      limit: BUZZ_WEBHOOK_BODY_LIMIT,
      type: isBuzzWebhookJsonRequest,
    });
    app.useBodyParser('urlencoded', {
      limit: BUZZ_WEBHOOK_BODY_LIMIT,
      type: isBuzzWebhookFormRequest,
      extended: false,
    });
    await app.init();
    // R22: do not hand the app back until authorization is actually usable —
    // see awaitAuthorizationReady's doc comment.
    await awaitAuthorizationReady(app);

    const prisma = app.get(PrismaService);
    const mailhogApiUrl = mail.apiUrl;

    const containers = [pg, nats, fga, mail, redis];
    // `stop` reads `result.app` (not the closed-over `app` const) so a spec
    // that rebuilds the Nest context mid-test (feature 041's "restart the
    // platform" pattern — reassigns `stack.app` to a fresh app on the SAME
    // database) still closes the CURRENT app on teardown, not a stale one.
    // Closing is best-effort: an app closed early by the spec itself must
    // never block the container teardown that follows.
    const result: IntegrationStack = {
      app,
      prisma,
      mailhogApiUrl,
      stop: async () => {
        await result.app.close().catch(() => undefined);
        await Promise.allSettled(containers.map((c) => c.stop()));
      },
    };
    return result;
  } catch (error) {
    // Ensure any containers that did start are cleaned up on a partial failure.
    await Promise.allSettled(
      [pg, nats, fga, mail, redis].map((c) => c?.stop() ?? Promise.resolve()),
    );
    throw error;
  }
}

/** Two independent app replicas sharing one set of containers (US8). */
export interface RealtimeStack {
  /** First replica — used for HTTP writes (create org/incident, append). */
  appA: INestApplication;
  /** Second replica — the client connects its WebSocket here. */
  appB: INestApplication;
  /** Base HTTP/WS URL of `appB` (e.g. `http://127.0.0.1:PORT`). */
  urlB: string;
  prisma: PrismaService;
  mailhogApiUrl: string;
  stop(): Promise<void>;
}

/** A booted replica: the Nest app, its listening base URL, and the WS adapter. */
interface BootedInstance {
  app: INestApplication;
  baseUrl: string;
  adapter: RedisIoAdapter;
}

/**
 * Boots one app replica: compiles a fresh DI container from the (already
 * env-configured) AppModule, wires the Redis Socket.IO adapter, then listens on
 * an ephemeral port so a real socket.io-client can connect over TCP.
 */
async function bootInstance(): Promise<BootedInstance> {
  const { AppModule } =
    require('../../src/app.module') as typeof import('../../src/app.module');
  const { RedisIoAdapter } =
    require('../../src/realtime/redis-io.adapter') as typeof import('../../src/realtime/redis-io.adapter');

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleRef.createNestApplication();
  const adapter = new RedisIoAdapter(app);
  await adapter.connectToRedis();
  app.useWebSocketAdapter(adapter);

  await app.listen(0);

  const address = app.getHttpServer().address();
  const port =
    typeof address === 'object' && address !== null ? address.port : 0;
  return { app, baseUrl: `http://127.0.0.1:${port}`, adapter };
}

/**
 * Start the multi-instance realtime stack (US8, T073/T074): one shared set of
 * Postgres + NATS + OpenFGA + MailHog + **Redis** containers, and two
 * independent Nest replicas (`appA`, `appB`) both using the Redis Socket.IO
 * adapter. Because both replicas point at the same Redis, a room broadcast on
 * one is delivered to subscribers on the other (cross-instance fan-out).
 */
export async function startRealtimeStack(): Promise<RealtimeStack> {
  let pg: StartedPostgres | undefined;
  let nats: StartedNats | undefined;
  let fga: StartedOpenFga | undefined;
  let mail: StartedMailhog | undefined;
  let redis: StartedRedis | undefined;
  const apps: INestApplication[] = [];
  const adapters: RedisIoAdapter[] = [];

  try {
    [pg, nats, fga, mail, redis] = await Promise.all([
      startPostgres(),
      startNats(),
      startOpenFga(),
      startMailhog(),
      startRedis(),
    ]);

    process.env.NODE_ENV = 'test';
    // The first-run demo seed (feature 036) is fire-and-forget at org
    // creation. In CI it never runs (no `.env`); on a dev machine whose `.env`
    // enables it, it races the suite's own first incident and prepends a demo
    // incident to every organization — shifting every `{Org} N` number and
    // every incident count a suite asserts (`incident-number`,
    // `incident-metrics-rebuild`, `mcp-connector`). `.env` never overrides a
    // variable already set, so this pins every suite to the CI branch.
    process.env.FIRST_RUN_DEMO_ENABLED = 'false';
    // Same reason: the admission gate is enforcing by default for every
    // organization (migration 0053) and the suites are written against that
    // shipped default; a dev `.env` that turns it off must not reach them.
    process.env.ADMISSION_GATE_ENABLED = 'true';
    process.env.OTEL_SDK_DISABLED = 'true';
    process.env.DATABASE_URL = pg.databaseUrl;
    process.env.NATS_URL = nats.natsUrl;
    process.env.OPENFGA_API_URL = fga.apiUrl;
    process.env.REDIS_URL = redis.redisUrl;
    process.env.SMTP_HOST = mail.smtpHost;
    process.env.SMTP_PORT = String(mail.smtpPort);
    // `??=` so a spec that must serve on a REAL socket can pin these before
    // calling startStack(). Feature 042's connector builds every OAuth metadata
    // document and every credential's `resource` claim from PUBLIC_BASE_URL, and
    // AppConfigModule snapshots the environment at import time — an
    // unconditional assignment here made the server advertise a port nothing was
    // listening on, which no in-memory (supertest) spec could ever have noticed.
    process.env.WEB_BASE_URL ??= 'http://localhost:5173';
    process.env.PUBLIC_BASE_URL ??= 'http://localhost:3001';
    process.env.AUTH_SESSION_SECRET = 'integration-test-session-secret';
    // Same reason as in startStack() above — this path boots AppModule too, so
    // WidgetTokenService is constructed here as well and throws without it.
    process.env.WIDGET_TOKEN_SECRET ??= WIDGET_TOKEN_TEST_SECRET;
    process.env.INTEGRATION_SECRETS_BACKEND ??= 'memory';
    process.env.KEYCLOAK_URL = 'http://127.0.0.1:1';

    await applySchema(pg);

    // Boot the two replicas sequentially (they share containers; the AppModule
    // require is cached after the first).
    const a = await bootInstance();
    apps.push(a.app);
    adapters.push(a.adapter);
    const b = await bootInstance();
    apps.push(b.app);
    adapters.push(b.adapter);

    // R22: each replica compiled its own DI container and so its own
    // OpenFgaService instance — wait on both before handing the stack back.
    await Promise.all([awaitAuthorizationReady(a.app), awaitAuthorizationReady(b.app)]);

    const containers = [pg, nats, fga, mail, redis];
    return {
      appA: a.app,
      appB: b.app,
      urlB: b.baseUrl,
      prisma: a.app.get(PrismaService),
      mailhogApiUrl: mail.apiUrl,
      stop: async () => {
        await Promise.allSettled(apps.map((app) => app.close()));
        await Promise.allSettled(adapters.map((ad) => ad.disconnectFromRedis()));
        await Promise.allSettled(containers.map((c) => c.stop()));
      },
    };
  } catch (error) {
    await Promise.allSettled(apps.map((app) => app.close()));
    await Promise.allSettled(adapters.map((ad) => ad.disconnectFromRedis()));
    await Promise.allSettled(
      [pg, nats, fga, mail, redis].map((c) => c?.stop() ?? Promise.resolve()),
    );
    throw error;
  }
}
