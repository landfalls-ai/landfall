// Jest config for @landfall/context-frame — pure-TS frame/delta projection specs.
// No containers: assembling a ContextFrame and classifying a delta are both pure
// functions over an already-loaded timeline + presence list, so the whole
// feature's core is testable in-process (mirrors @landfall/edge-consolidation).
import type { Config } from 'jest';

const config: Config = {
  displayName: 'context-frame',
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
