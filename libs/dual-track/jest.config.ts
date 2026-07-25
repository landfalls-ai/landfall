// Jest config for @landfall/dual-track — pure-TS projection/builder/widget specs.
// No containers: track projection, proposal builders, and the widget renderer are
// pure functions over a timeline event list, so the whole feature's core is
// testable in-process (mirrors @landfall/remediation).
import type { Config } from 'jest';

const config: Config = {
  displayName: 'dual-track',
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
