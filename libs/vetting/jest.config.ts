// Jest config for @landfall/vetting — pure-TS vetting projection specs. No
// containers: the tally/quarantine decision, path-confidence, and wrong-context
// summary are all pure functions over a timeline event list, so the whole
// feature's core is testable in-process (mirrors @landfall/dual-track).
import type { Config } from 'jest';

const config: Config = {
  displayName: 'vetting',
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
