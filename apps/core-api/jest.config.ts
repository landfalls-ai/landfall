// Jest config for core-api UNIT specs (feature 026). Pure, in-process specs
// (src/**/*.spec.ts) — the Testcontainers integration suites run under the
// separate `test:integration` target, not here.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'core-api',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/src/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  testTimeout: 10_000,
  forceExit: true,
};

export default config;
