// Jest config for @landfall/org-metrics — pure-TS metric specs.
// MTTR/MTTA + incident aggregates are pure folds over timeline event lists, so the
// whole feature core is testable in-process (no containers).
import type { Config } from 'jest';

const config: Config = {
  displayName: 'org-metrics',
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
