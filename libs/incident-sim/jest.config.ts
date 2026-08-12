// Jest config for @landfall/incident-sim — pure-TS pitfall-assertion specs. No
// containers: every assertion is a total, deterministic fold over a synthetic
// HarnessRun fixture, so the whole feature's pass/fail logic is testable
// in-process (mirrors @landfall/vetting's own "pure, no I/O" jest setup).
import type { Config } from 'jest';

const config: Config = {
  displayName: 'incident-sim',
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
