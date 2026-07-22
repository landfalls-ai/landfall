// Jest configuration for the @landfall/persistence RLS-proof integration test.
//
// This spec starts an ephemeral Postgres container (via @landfall/testing), applies
// the RAW migration SQL (0001..0006 — including RLS policies and the landfall_app
// role), and proves tenant isolation is enforced when connecting as the
// least-privilege role. It is slow and stateful, so it runs in-band with a long
// timeout — separate from the placeholder unit `test` target.
//
// Run with: `pnpm nx run persistence:test:integration`.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'persistence-integration',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.integration-spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  // Resolve the `@landfall/*` workspace aliases used by this spec to their
  // TypeScript sources so ts-jest compiles them inline.
  moduleNameMapper: {
    '^@landfall/persistence$': '<rootDir>/src/index.ts',
    '^@landfall/testing$': '<rootDir>/../testing/src/index.ts',
  },
  // Container startup + migration apply dominate; keep the ceiling generous.
  testTimeout: 180_000,
  maxWorkers: 1,
  forceExit: true,
};

export default config;
