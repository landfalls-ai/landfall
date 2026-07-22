// Jest config for @landfall/edge-consolidation — pure-TS projection specs.
// No containers: presence / activity-summary / member-trail are pure functions
// over a timeline event list, so the whole feature's core is testable in-process.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'edge-consolidation',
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
