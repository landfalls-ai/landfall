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
import { Test } from '@nestjs/testing';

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
  it('compiles — every module resolves, with no unbroken require cycle', async () => {
    stubEnvironment();
    const { WorkerAppModule } = require('./worker-app.module') as typeof import('./worker-app.module');

    const moduleRef = await Test.createTestingModule({ imports: [WorkerAppModule] }).compile();

    expect(moduleRef).toBeDefined();
    await moduleRef.close();
  }, 120_000);
});
