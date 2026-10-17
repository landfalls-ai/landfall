// Jest config for @landfall/follow-ups: pure fold, candidate and builder specs.
// No containers: follow-ups are a projection of the incident timeline, so the
// whole lib is testable in-process (mirrors @landfall/dual-track).
import type { Config } from 'jest';

const config: Config = {
  displayName: 'follow-ups',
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
