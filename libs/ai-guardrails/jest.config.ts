// Jest config for @landfall/ai-guardrails: pure functions over numbers and strings. No containers,
// no network, no Nest. The persistence and HTTP halves live in apps/core-api/src/ai-guardrails.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'ai-guardrails',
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
