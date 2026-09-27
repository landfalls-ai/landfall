// worker-app-module-graph.spec.ts — does WorkerAppModule's own module graph actually build?
//
// 20260825-architecture-auto-mapping: added alongside this feature's own `ArchitectureModule`/
// `MappingPassConsumerService` additions to `worker-app.module.ts`, mirroring
// `apps/core-api/src/app-module-graph.spec.ts`'s exact rationale for `AppModule` — a
// mis-wired provider (this feature's own `SharedRateWindow` not being exported by
// `DiagnosisModule`, and `ARCHITECTURE_MAP_WRITE_PORT` having no binding at all before the
// `NoopArchitectureMapWritePort` default was added) is exactly the class of defect a unit spec
// constructing its subject with `new` never catches, and `WorkerAppModule` had no compile-time
// graph check of its own before this file — only Testcontainers integration specs reference it
// (`background-roles.integration-spec.ts`, `diagnosis-queue-mode.integration-spec.ts`), which
// do not run on every PR (CLAUDE.md: `integration` is gated to the `dev` push).
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Test, type TestingModule } from '@nestjs/testing';

const SRC_ROOT = join(__dirname, '..');

/**
 * Role-gated services that are deliberately absent from the worker graph in
 * this spec's environment. Their modules are flag-gated `register()` modules,
 * default-off here, so they are absent from EVERY process (see the comment on
 * the register() pair in worker-app.module.ts).
 */
const FLAG_GATED = new Set(['McpSweepService', 'SelfMonReconcileService']);

/**
 * Every class in core-api that only acts where BACKGROUND_ROLES grants it a
 * role: `@ScheduledJobProvider` jobs (the registry gates them on `ownedBy`)
 * and services that check `runsBackgroundRole(...)` themselves. Deployed
 * core-api runs with BACKGROUND_ROLES=none, so each one must be reachable
 * from the worker's graph or it runs nowhere.
 */
/**
 * The exported classes in `source` that are role-gated: each class decorated
 * with `@ScheduledJobProvider()`, and each class whose body calls
 * `runsBackgroundRole(`. A file can export several classes, so every class is
 * checked, not only the first.
 */
function gatedClassesIn(source: string): string[] {
  const classes = [...source.matchAll(/export class (\w+)/g)].map((m) => ({ name: m[1]!, at: m.index! }));
  const gated = new Set<string>();
  classes.forEach((cls, i) => {
    const bodyEnd = classes[i + 1]?.at ?? source.length;
    if (source.slice(cls.at, bodyEnd).includes('runsBackgroundRole(')) gated.add(cls.name);
    const decoratorsStart = classes[i - 1]?.at ?? 0;
    const before = source.slice(decoratorsStart, cls.at);
    const lastClose = before.lastIndexOf('}');
    if (before.slice(lastClose + 1).includes('@ScheduledJobProvider(')) gated.add(cls.name);
  });
  return [...gated];
}

function roleGatedServices(): Array<{ name: string; file: string }> {
  const found: Array<{ name: string; file: string }> = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(path);
        continue;
      }
      if (!entry.name.endsWith('.ts') || /\.(spec|module)\.ts$/.test(entry.name)) continue;
      const source = readFileSync(path, 'utf8');
      for (const name of gatedClassesIn(source)) found.push({ name, file: path });
    }
  };
  walk(SRC_ROOT);
  return found;
}

function stubEnvironment(): void {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL ??= 'postgresql://u:p@127.0.0.1:1/db';
  process.env.REDIS_URL ??= 'redis://127.0.0.1:1';
  process.env.NATS_URL ??= 'nats://127.0.0.1:1';
  process.env.OPENFGA_API_URL ??= 'http://127.0.0.1:1';
  process.env.KEYCLOAK_URL ??= 'http://127.0.0.1:1';
  process.env.SMTP_HOST ??= '127.0.0.1';
  process.env.SMTP_PORT ??= '1';
  process.env.PUBLIC_BASE_URL ??= 'http://localhost:3000';
  process.env.STRIPE_API_BASE ??= 'http://127.0.0.1:1';
  process.env.STRIPE_WEBHOOK_SECRET ??= 'whsec_test';
  process.env.INTEGRATION_SECRETS_BACKEND ??= 'memory';
  process.env.AUTH_SESSION_SECRET ??= 'a'.repeat(48);
  process.env.WIDGET_TOKEN_SECRET ??= 'w'.repeat(48);
}

describe('the background-worker module graph', () => {
  let moduleRef: TestingModule | undefined;

  afterAll(async () => {
    await moduleRef?.close();
  });

  it('compiles — every module resolves, with no unbroken require cycle', async () => {
    stubEnvironment();
    const { WorkerAppModule } = require('./worker-app.module') as typeof import('./worker-app.module');

    moduleRef = await Test.createTestingModule({ imports: [WorkerAppModule] }).compile();

    expect(moduleRef).toBeDefined();
  }, 120_000);

  it('holds every role-gated service, so none of them runs nowhere', () => {
    expect(moduleRef).toBeDefined();
    const services = roleGatedServices();
    // Guards the scan itself: an empty result would pass vacuously.
    expect(services.length).toBeGreaterThan(20);

    const missing = services
      .filter(({ name }) => !FLAG_GATED.has(name))
      .filter(({ name, file }) => {
        const cls = (require(file) as Record<string, unknown>)[name];
        try {
          moduleRef!.get(cls as never, { strict: false });
          return false;
        } catch {
          return true;
        }
      })
      .map(({ name, file }) => `${name} (${relative(SRC_ROOT, file)})`);

    expect(missing).toEqual([]);
  });
});
