// Jest config for @landfall/observability — the readiness contract behind
// `/health/ready` (issue #161). Pure in-process specs: the checks are injected, so a
// fake `ReadinessCheck` stands in for Postgres/Redis/NATS and no container, socket or
// real dependency is involved.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'observability',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  testTimeout: 10_000,
  forceExit: true,
};

export default config;
