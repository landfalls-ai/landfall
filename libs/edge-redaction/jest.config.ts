// Jest config for @landfall/edge-redaction — pure-TS detector specs. No
// containers and no fixtures on disk: the whole lib is a set of pure functions
// over strings, which is the point (it has to run identically inside a notarized
// desktop bundle and inside core-api).
import type { Config } from 'jest';

const config: Config = {
  displayName: 'edge-redaction',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  testTimeout: 20_000,
  forceExit: true,
};

export default config;
