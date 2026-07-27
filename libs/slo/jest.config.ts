// Jest config for @landfall/slo — pure-TS burn-rate calculator specs.
// The multi-window burn-rate math is a pure function of (definition, window
// samples), so the whole feature core is testable in-process (no containers).
import type { Config } from 'jest';

const config: Config = {
  displayName: 'slo',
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
