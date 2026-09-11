// credential-invalidation-wiring.spec.ts — feature 091 (GitHub issue #308,
// epic #307), senior design review M3.
//
// WHY THIS EXISTS. With `@Optional()` injection, "wired correctly" and
// "silently absent" are indistinguishable in every OTHER test in this
// feature: `PrismaConfigStore`, `SlackWebhookSecrets`, and
// `PagerDutyWebhookSecrets` are all constructed with bare `new` in their own
// specs, so the invalidator argument there is always explicitly supplied (or
// deliberately omitted) by the test — never resolved by Nest's own container.
// That is exactly the class of gap the senior design review's M1 finding
// shipped through undetected: the review reproduced a REAL Nest bootstrap
// deadlock in an earlier `useExisting`/`@Optional()` design, and nothing in
// this feature's other unit tests would ever have caught it, because none of
// them ask Nest to build the graph.
//
// This spec does what `app-module-graph.spec.ts` already does for the general
// case (compile the REAL `AppModule`) and adds the specific assertion that
// would have caught M1 directly: not just "the graph compiles", but "the hub
// token resolves to a real, POPULATED hub".
import { Test } from '@nestjs/testing';
import { CREDENTIAL_CACHE_INVALIDATOR } from './integrations/credential-cache-invalidator.token';
import { CredentialInvalidationHub } from './integrations/credential-invalidation-hub';
import { CONFIG_STORE } from './integrations/config-store.token';
import { PrismaConfigStore } from './integrations/prisma-config-store';

/** Copied from `app-module-graph.spec.ts` — env the graph needs to be
 * BUILDABLE, not connectable. Kept in sync deliberately rather than imported,
 * since that file intentionally has no exports (it is a bare `describe`). */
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

describe('credential-cache invalidation wiring — the real, compiled app graph (M1/M3)', () => {
  it('resolves a real, populated invalidation hub, and PrismaConfigStore is the ConfigStore that would use it', async () => {
    stubEnvironment();
    // Required AFTER the env above, same reason `app-module-graph.spec.ts` defers it.
    const { AppModule } = require('./app.module') as typeof import('./app.module');

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();

    const invalidator = moduleRef.get(CREDENTIAL_CACHE_INVALIDATOR, { strict: false });
    expect(invalidator).toBeInstanceOf(CredentialInvalidationHub);

    // The specific M1 regression guard: an earlier design would either fail
    // to resolve this at all, or (worse, per the review) hang forever with no
    // exception. A hub with a `size` of 0 here would mean the token exists
    // but nothing real registered with it — "wired" only in appearance.
    expect((invalidator as CredentialInvalidationHub).size).toBeGreaterThan(0);

    const configStore = moduleRef.get(CONFIG_STORE, { strict: false });
    expect(configStore).toBeInstanceOf(PrismaConfigStore);

    await moduleRef.close();
  }, 120_000);
});
