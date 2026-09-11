// Jest config for @landfall/architecture-map — pure-TS matching/conflict/
// deletion algorithm and the read-time relevance adapter are plain functions
// over plain data, so they're testable in-process with no containers,
// mirroring libs/org-memory's own jest.config.ts.
import type { Config } from 'jest';

const config: Config = {
  displayName: 'architecture-map',
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.spec.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  moduleNameMapper: {
    '^@landfall/org-memory$': '<rootDir>/../org-memory/src/index.ts',
  },
  testTimeout: 10_000,
  forceExit: true,
};

export default config;
