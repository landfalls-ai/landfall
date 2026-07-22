// Jest configuration for core-api integration (e2e) tests.
//
// These specs boot the real NestJS application against ephemeral Postgres /
// NATS / OpenFGA / MailHog containers (via @situ/testing) and exercise the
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
  // Resolve the `@situ/*` workspace aliases to their TypeScript sources so
  // ts-jest compiles them inline (mirrors tsconfig.base.json `paths`).
  moduleNameMapper: {
    '^@situ/auth$': '<rootDir>/../../libs/auth/src/index.ts',
    '^@situ/config$': '<rootDir>/../../libs/config/src/index.ts',
    '^@situ/contracts$': '<rootDir>/../../libs/contracts/src/index.ts',
    '^@situ/dashboard-engine$': '<rootDir>/../../libs/dashboard-engine/src/index.ts',
    '^@situ/entitlements$': '<rootDir>/../../libs/entitlements/src/index.ts',
    '^@situ/events$': '<rootDir>/../../libs/events/src/index.ts',
    '^@situ/observability$': '<rootDir>/../../libs/observability/src/index.ts',
    '^@situ/persistence$': '<rootDir>/../../libs/persistence/src/index.ts',
    '^@situ/signals$': '<rootDir>/../../libs/signals/src/index.ts',
    '^@situ/simulation$': '<rootDir>/../../libs/simulation/src/index.ts',
    '^@situ/testing$': '<rootDir>/../../libs/testing/src/index.ts',
  },
  // Container startup + schema push dominate; keep the ceiling generous.
  testTimeout: 180_000,
  maxWorkers: 1,
  forceExit: true,
};

export default config;
