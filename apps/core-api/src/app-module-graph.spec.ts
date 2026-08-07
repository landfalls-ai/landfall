// app-module-graph.spec.ts — does the application's module graph actually build?
//
// WHY THIS EXISTS. Task #235 gave `EdgeModule` an import of `TriggersModule`,
// which closed an indirect module cycle:
//
//   EdgeModule → TriggersModule → DiagnosisModule → VettingModule → EdgeModule
//
// Every unit spec still passed — 371 of them — because a unit spec constructs
// its subject with `new` and never asks Nest to build the graph. The failure
// surfaced only in the Testcontainers integration suite, where it took out
// 65 of 67 files at once with `Nest cannot create the TriggersModule instance.
// The module at index [2] ... is undefined`. That suite does not run on a pull
// request (it is gated on the deploy ref), so the defect could reach `main`
// with a green PR.
//
// The graph itself needs no container: the scanner fails long before anything
// connects. So this check belongs in the cheap job that runs on EVERY push,
// and it is deliberately the whole of `AppModule` rather than one module —
// the next cycle will not be in the pair anybody thought to test.
//
// If this fails with "the module at index [n] ... is undefined", read it as
// "there is a require cycle through this module"; the fix is `forwardRef()` on
// the import at that index AND on whatever new edge created the cycle.
import { Test } from '@nestjs/testing';

/**
 * Env the graph needs to be BUILDABLE — not connectable. `AppConfigModule`
 * snapshots `process.env` when `app.module` is first required, so these must be
 * set before the import below. Every host points at a closed port: nothing here
 * should dial out, and if some future provider starts doing so in its
 * constructor, failing fast on a refused connection is the outcome we want.
 */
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
  // The in-memory adapter refuses to construct when NODE_ENV=production, which
  // is exactly why NODE_ENV is pinned to 'test' above.
  process.env.INTEGRATION_SECRETS_BACKEND ??= 'memory';
  process.env.AUTH_SESSION_SECRET ??= 'a'.repeat(48);
  process.env.WIDGET_TOKEN_SECRET ??= 'w'.repeat(48);
}

describe('the application module graph', () => {
  it('compiles — every module resolves, with no unbroken require cycle', async () => {
    stubEnvironment();
    // Required AFTER the env above, for the same reason `bootstrap.ts` defers it.
    const { AppModule } = require('./app.module') as typeof import('./app.module');

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();

    expect(moduleRef).toBeDefined();
    // `compile()` builds the container and instantiates providers; it does NOT
    // run `onModuleInit`, so nothing opens a socket. Closing is still correct
    // hygiene rather than leaving the container to the GC.
    await moduleRef.close();
  }, 120_000);
});
