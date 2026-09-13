// ingest-app-module-graph.spec.ts — does IngestAppModule's own module graph actually build?
//
// Hotfix, 2026-09-13: `IngestAppModule` (the trigger-ingest process) crash-looped in production
// for ~2 days after epic #2029 (vendor-status-watch) shipped `VendorStatusEntitlementService`
// into `TenantSignalsModule`'s providers, injecting `FlagsService`. `FlagsModule` is `@Global()`
// (see its own header: "so a feature module injects `FlagsService` without importing this"), but
// `@Global` only reaches modules bootstrapped in the SAME process — `app.module.ts` and
// `worker-app.module.ts` both already import `FlagsModule` for exactly this reason; this
// entrypoint, which also reaches `TenantSignalsModule` via `TriggersModule`, was missed.
//
// Mirrors `apps/core-api/src/app-module-graph.spec.ts` and
// `apps/core-api/src/worker/worker-app-module-graph.spec.ts`'s exact rationale — a mis-wired
// provider is exactly the class of defect a unit spec constructing its subject with `new` never
// catches, and `IngestAppModule` had no compile-time graph check of its own before this file.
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

describe('the trigger-ingest module graph', () => {
  it('compiles — every module resolves, with no unbroken require cycle', async () => {
    stubEnvironment();
    const { IngestAppModule } = require('./ingest-app.module') as typeof import('./ingest-app.module');

    const moduleRef = await Test.createTestingModule({ imports: [IngestAppModule] }).compile();

    expect(moduleRef).toBeDefined();
    await moduleRef.close();
  }, 120_000);
});
