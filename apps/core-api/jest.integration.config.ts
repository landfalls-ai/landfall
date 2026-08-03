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
  },
  // Resolve the `@landfall/*` workspace aliases to their TypeScript sources so
  // ts-jest compiles them inline (mirrors tsconfig.base.json `paths`).
  moduleNameMapper: {
    '^@landfall/auth$': '<rootDir>/../../libs/auth/src/index.ts',
    '^@landfall/config$': '<rootDir>/../../libs/config/src/index.ts',
    '^@landfall/contracts$': '<rootDir>/../../libs/contracts/src/index.ts',
    '^@landfall/dashboard-engine$': '<rootDir>/../../libs/dashboard-engine/src/index.ts',
    '^@landfall/email-templates$': '<rootDir>/../../libs/email-templates/src/index.ts',
    '^@landfall/entitlements$': '<rootDir>/../../libs/entitlements/src/index.ts',
    '^@landfall/events$': '<rootDir>/../../libs/events/src/index.ts',
    '^@landfall/observability$': '<rootDir>/../../libs/observability/src/index.ts',
    '^@landfall/org-metrics$': '<rootDir>/../../libs/org-metrics/src/index.ts',
    '^@landfall/persistence$': '<rootDir>/../../libs/persistence/src/index.ts',
    '^@landfall/self-monitoring$': '<rootDir>/../../libs/self-monitoring/src/index.ts',
    '^@landfall/signals$': '<rootDir>/../../libs/signals/src/index.ts',
    '^@landfall/simulation$': '<rootDir>/../../libs/simulation/src/index.ts',
    '^@landfall/tenant-idp$': '<rootDir>/../../libs/tenant-idp/src/index.ts',
    '^@landfall/testing$': '<rootDir>/../../libs/testing/src/index.ts',
    '^@landfall/voice$': '<rootDir>/../../libs/voice/src/index.ts',
  },
  // Container startup + schema push dominate; keep the ceiling generous.
  testTimeout: 180_000,
  maxWorkers: 1,
  forceExit: true,
};

export default config;
