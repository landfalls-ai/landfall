// Jest configuration for core-api integration (e2e) tests.
//
// These specs boot the real NestJS application against ephemeral Postgres /
// NATS / OpenFGA / MailHog containers (via @landfall/testing) and exercise the
// HTTP surface with supertest. They are slow and stateful, so they run
// in-band with a long timeout, separate from the unit `test` target.
//
// Run with: `pnpm nx run core-api:test:integration`.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'core-api-integration',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/integration/**/*.integration-spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
    '^.+\\.js$': ['ts-jest', { tsconfig: { allowJs: true, module: 'commonjs', target: 'es2022', esModuleInterop: true } }],
  },
  // Resolve the `@landfall/*` workspace aliases to their TypeScript sources so
  // ts-jest compiles them inline (mirrors tsconfig.base.json `paths`).
  moduleNameMapper: {
    '^@landfall/architecture-map$': '<rootDir>/../../libs/architecture-map/src/index.ts',
    '^@landfall/auth$': '<rootDir>/../../libs/auth/src/index.ts',
    // pluggable-core T112: the Authorizer conformance suite is not on the lib
    // barrel (Jest globals); openfga-authorizer-conformance.integration-spec.ts imports it here.
    '^@landfall/auth/conformance$': '<rootDir>/../../libs/auth/conformance/authorizer-conformance.ts',
    '^@landfall/brain-vault$': '<rootDir>/../../libs/brain-vault/src/index.ts',
    '^@landfall/buzz-bridge$': '<rootDir>/../../libs/buzz-bridge/src/index.ts',
    '^@landfall/config$': '<rootDir>/../../libs/config/src/index.ts',
    '^@landfall/contracts$': '<rootDir>/../../libs/contracts/src/index.ts',
    '^@landfall/dashboard-engine$': '<rootDir>/../../libs/dashboard-engine/src/index.ts',
    '^@landfall/email-templates$': '<rootDir>/../../libs/email-templates/src/index.ts',
    '^@landfall/entitlements$': '<rootDir>/../../libs/entitlements/src/index.ts',
    '^@landfall/events$': '<rootDir>/../../libs/events/src/index.ts',
    // T021 (feature 20260812-010632): incident-lifecycle.integration-spec.ts
    // imports this pure assertion library directly.
    '^@landfall/incident-sim$': '<rootDir>/../../libs/incident-sim/src/index.ts',
    // pluggable-core T039/T047: redis-kv-conformance.integration-spec.ts imports
    // the ports and the shared conformance suite from the lib.
    '^@landfall/kv$': '<rootDir>/../../libs/kv/src/index.ts',
    '^@landfall/kv/conformance$': '<rootDir>/../../libs/kv/conformance/kv-conformance.ts',
    '^@landfall/observability$': '<rootDir>/../../libs/observability/src/index.ts',
    // pluggable-core T115: the audit sink conformance suite is not on the lib
    // barrel (Jest globals); audit-sink-conformance.integration-spec.ts imports it here.
    '^@landfall/observability/conformance$': '<rootDir>/../../libs/observability/conformance/audit-sink-conformance.ts',
    '^@landfall/org-memory$': '<rootDir>/../../libs/org-memory/src/index.ts',
    // pluggable-core T076/T077: the memory conformance suite is not on the
    // lib barrel (Jest globals); the Postgres/Zep conformance specs import it here.
    '^@landfall/org-memory/conformance$': '<rootDir>/../../libs/org-memory/conformance/memory-conformance.ts',
    '^@landfall/org-metrics$': '<rootDir>/../../libs/org-metrics/src/index.ts',
    '^@landfall/persistence$': '<rootDir>/../../libs/persistence/src/index.ts',
    '^@landfall/self-monitoring$': '<rootDir>/../../libs/self-monitoring/src/index.ts',
    '^@landfall/signals$': '<rootDir>/../../libs/signals/src/index.ts',
    '^@landfall/simulation$': '<rootDir>/../../libs/simulation/src/index.ts',
    '^@landfall/tenant-idp$': '<rootDir>/../../libs/tenant-idp/src/index.ts',
    '^@landfall/testing$': '<rootDir>/../../libs/testing/src/index.ts',
    '^@landfall/voice$': '<rootDir>/../../libs/voice/src/index.ts',
  },
  // 20260905-104436-buzz-acp-integration: @landfall/buzz-bridge pulls in nostr-tools, whose
  // @noble/* and @scure/* dependencies are ESM-only; transform those (and only those).
  transformIgnorePatterns: ['/node_modules/(?!.*(?:@noble|@scure)[/+])'],
  // Pushes the Prisma schema ONCE when infrastructure is supplied externally
  // (CI service containers, i.e. TEST_POSTGRES_URL is set). Without it, each of
  // the 53 spec files that call `startStack()` shelled out to `prisma db push`
  // on its own — ~9 of the 10 minutes this job used to bill. No-ops entirely
  // when running locally against Testcontainers.
  globalSetup: '<rootDir>/test/integration/global-setup.ts',
  // Container startup + schema push dominate; keep the ceiling generous.
  testTimeout: 180_000,
  // Deliberately still 1. The specs now SHARE one Postgres, one NATS, one
  // OpenFGA and one Redis, so raising this would let two files truncate each
  // other's tables mid-run. Parallelism needs per-worker databases (and
  // per-worker OpenFGA stores) first — a separate change, not a knob to turn.
  maxWorkers: 1,
  forceExit: true,
};

export default config;
