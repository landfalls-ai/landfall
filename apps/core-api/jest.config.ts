// Jest config for core-api UNIT specs (feature 026). Pure, in-process specs
// (src/**/*.spec.ts) — the Testcontainers integration suites run under the
// separate `test:integration` target, not here.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'core-api',
  rootDir: __dirname,
  testEnvironment: 'node',
  // `test/**/*.spec.ts` picks up the pure, server-free specs that cover shared
  // integration-test HELPERS (e.g. `test/integration/support/`). The helpers
  // themselves are assertions, so a broken one reports green suites — they need
  // covering, and covering them here means `pnpm test` (which gates every PR)
  // runs it, rather than the Docker-gated `test:integration` target which does
  // not. The integration suites are NOT swept in: they are named
  // `*.integration-spec.ts`, which `*.spec.ts` does not match.
  testMatch: ['<rootDir>/src/**/*.spec.ts', '<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  testTimeout: 10_000,
  forceExit: true,
};

export default config;
