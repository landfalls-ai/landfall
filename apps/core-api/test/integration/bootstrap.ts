// Shared bootstrap for core-api integration tests.
//
// Brings up ephemeral Postgres + NATS + OpenFGA + MailHog, points the app's
// environment at them, pushes the Prisma schema into the throwaway database,
// then boots the real NestJS application with an in-memory HTTP server for
// supertest. `stop()` tears everything down.

import { execSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  startMailhog,
  startNats,
  startOpenFga,
  startPostgres,
  type StartedMailhog,
  type StartedNats,
  type StartedOpenFga,
  type StartedPostgres,
} from '@situ/testing';
import { PrismaService } from '@situ/persistence';

/** Repo root — three levels up from apps/core-api/test/integration. */
const REPO_ROOT = resolve(__dirname, '..', '..', '..', '..');

/** A fully booted integration stack: app + containers + a Prisma handle. */
export interface IntegrationStack {
  app: INestApplication;
  prisma: PrismaService;
  mailhogApiUrl: string;
  stop(): Promise<void>;
}

/**
 * Apply the Prisma schema to the freshly-started database. The `citext`
 * extension is created first (the schema uses `@db.Citext`), then
 * `prisma db push` materialises every table. Push (not migrate) is used because
 * integration DBs are disposable and we only need the current shape.
 */
async function applySchema(pg: StartedPostgres): Promise<void> {
  await pg.container.exec([
    'psql',
    '-U',
    'situ',
    '-d',
    'situ',
    '-c',
    'CREATE EXTENSION IF NOT EXISTS citext;',
  ]);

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
 * Start the whole integration stack and return handles for the specs. All four
 * containers start in parallel; the schema is pushed before the Nest app boots
 * so `PrismaService.onModuleInit` / `PlansSeedService` succeed.
 */
export async function startStack(): Promise<IntegrationStack> {
  let pg: StartedPostgres | undefined;
  let nats: StartedNats | undefined;
  let fga: StartedOpenFga | undefined;
  let mail: StartedMailhog | undefined;

  try {
    [pg, nats, fga, mail] = await Promise.all([
      startPostgres(),
      startNats(),
      startOpenFga(),
      startMailhog(),
    ]);

    // Point config at the containers BEFORE the Nest app (and its zod-validated
    // AppConfigModule) is constructed.
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = pg.databaseUrl;
    process.env.NATS_URL = nats.natsUrl;
    process.env.OPENFGA_API_URL = fga.apiUrl;
    process.env.SMTP_HOST = mail.smtpHost;
    process.env.SMTP_PORT = String(mail.smtpPort);
    process.env.WEB_BASE_URL = 'http://localhost:5173';
    process.env.PUBLIC_BASE_URL = 'http://localhost:3001';
    process.env.AUTH_SESSION_SECRET = 'integration-test-session-secret';
    // Keycloak brokering is best-effort; point it at a closed port so it fails
    // fast (connection refused) instead of blocking on a real host.
    process.env.KEYCLOAK_URL = 'http://127.0.0.1:1';

    await applySchema(pg);

    // Load AppModule ONLY now: importing it evaluates
    // `AppConfigModule.forRoot()` → `ConfigModule.forRoot()`, which snapshots
    // process.env synchronously. It must therefore run after the env above is
    // set, or the app would fall back to localhost defaults for NATS/OpenFGA.
    const { AppModule } =
      require('../../src/app.module') as typeof import('../../src/app.module');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    const prisma = app.get(PrismaService);
    const mailhogApiUrl = mail.apiUrl;

    const containers = [pg, nats, fga, mail];
    return {
      app,
      prisma,
      mailhogApiUrl,
      stop: async () => {
        await app.close();
        await Promise.allSettled(containers.map((c) => c.stop()));
      },
    };
  } catch (error) {
    // Ensure any containers that did start are cleaned up on a partial failure.
    await Promise.allSettled(
      [pg, nats, fga, mail].map((c) => c?.stop() ?? Promise.resolve()),
    );
    throw error;
  }
}
