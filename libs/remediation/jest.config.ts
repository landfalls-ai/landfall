// Jest config for @landfall/remediation — pure-TS projection specs.
// No containers: presence / activity-summary / member-trail are pure functions
// over a timeline event list, so the whole feature's core is testable in-process.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'remediation',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  // The in-memory adapter imports `assertNotProduction` from @landfall/config;
  // resolve it to source so ts-jest compiles it inline (same as @landfall/kv).
  moduleNameMapper: {
    '^@landfall/config$': '<rootDir>/../config/src/index.ts',
  },
  testTimeout: 10_000,
  forceExit: true,
};

export default config;
